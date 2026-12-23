import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../context.js';
import {
  attachments,
  chats,
  documentVersions,
  eventCategories,
  events,
  messages,
  updateHistory,
  users,
} from '../db/schema.js';
import { listBackups, removeOldBackups } from '../lib/backup.js';
import { addDays, todayIn, zonedToUtc } from '../lib/dates.js';
import { Nightly } from '../lib/nightly.js';
import { removeOldContent, twoYearsBefore } from '../lib/retention.js';
import { createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

const TZ = 'Europe/Zurich';
const TODAY = todayIn(TZ);
const TOKEN = 'u'.repeat(40);
const hasPgDump = !spawnSync('pg_dump', ['--version']).error;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe.skipIf(!TEST_DB_URL)('Betrieb', () => {
  let t: TestContext;
  let ctx: Ctx;
  let admin: string;
  let kader: string;

  beforeAll(async () => {
    t = await createTestContext();
    ctx = { db: t.db, config: t.config } as Ctx;
    ctx.mailer = { send: async (m) => void t.mails.push(m) };
  });
  beforeEach(async () => {
    await t.reset();
    await t.db.delete(updateHistory);
    t.config.BACKUP_DIR = mkdtempSync(join(tmpdir(), 'fwzug-backups-'));
    t.config.UPDATER_TOKEN = TOKEN;
    await t.createUser('chef@example.ch', { isAdmin: true, rank: 'Oblt' });
    await t.createUser('kpl@example.ch', { rank: 'Kpl' });
    admin = await t.login('chef@example.ch');
    kader = await t.login('kpl@example.ch');
    t.mails.length = 0;
  });
  afterAll(async () => {
    await t.app.close();
    await t.pool.end();
  });

  const updater = (
    method: 'GET' | 'POST',
    url: string,
    payload?: object,
    headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` },
  ) => t.app.inject({ method, url, payload, headers: { 'x-fwzug': '1', ...headers } });

  it('Updater-Schnittstelle nur mit Geheimnis und nicht von aussen', async () => {
    const url = '/api/updater/state';
    const code = async (headers: Record<string, string>) =>
      (await updater('GET', url, undefined, headers)).statusCode;
    const authorization = `Bearer ${TOKEN}`;
    expect(await code({ authorization })).toBe(200);
    expect(await code({})).toBe(404);
    expect(await code({ authorization: 'Bearer falsch' })).toBe(404);
    expect(await code({ authorization, 'x-forwarded-for': '203.0.113.5' })).toBe(404);
    expect(await code({ cookie: admin })).toBe(404);
    t.config.UPDATER_TOKEN = 'CHANGE_ME_openssl_rand_hex_32_xxxxx';
    expect(await code({ authorization: `Bearer ${t.config.UPDATER_TOKEN}` })).toBe(404);
    t.config.UPDATER_TOKEN = undefined;
    expect(await code({ authorization: 'Bearer ' })).toBe(404);
  });

  it('Regel, Auftrag und Ergebnis eines Updates', async () => {
    interface System {
      updates: { active: boolean; next: string | null; newest: string; history: object[] };
    }
    const system = async () => (await t.get('/api/admin/system', admin)).json<System>().updates;
    const versions = ['0.0.1', '0.0.8', '0.1.0'];
    // The test app calls itself «test», which compares like 0.0.0
    await updater('GET', '/api/updater/state');
    const report = () =>
      updater('POST', '/api/updater/available', { versions, error: null }).then((r) => r.json());
    await report();
    expect(await system()).toMatchObject({ active: true, newest: '0.1.0' });

    const install = (version: string, cookie = admin) =>
      t.post('/api/admin/updates/install', { version }, cookie);
    expect((await install('0.1.0', kader)).statusCode).toBe(403);
    expect((await install('9.9.9')).statusCode).toBe(400);
    expect((await install('0.1.0')).statusCode).toBe(200);
    expect((await install('0.1.0')).statusCode).toBe(409);
    const state = async () => (await updater('GET', '/api/updater/state')).json();
    expect((await state()).request).toEqual({ type: 'install', version: '0.1.0' });
    expect((await state()).request).toBeNull();

    await t.send('PUT', '/api/admin/settings/updates', { rule: 'all' }, admin);
    expect(await report()).toEqual({ install: '0.1.0' });
    const result = { from: '0.0.8', to: '0.1.0', ok: false, error: 'startet nicht' };
    await updater('POST', '/api/updater/result', result);
    expect(t.mails.map((m) => [m.to, m.subject])).toEqual([
      ['chef@example.ch', 'Update auf 0.1.0 misslungen – FwZugsApp'],
    ]);
    expect(await report()).toEqual({ install: '0.0.8' });
    expect((await system()).history).toMatchObject([{ to: '0.1.0', ok: false }]);

    await t.send('PUT', '/api/admin/settings/updates', { rule: 'off' }, admin);
    expect(await report()).toEqual({ install: null });
  });

  it('GitHub meldet neue Versionen auch ohne Updater, installieren nur mit ihm', async () => {
    interface Updates {
      active: boolean;
      newest: string | null;
      installable: boolean;
      notes: string | null;
    }
    const system = async () =>
      (await t.get('/api/admin/system', admin)).json<{ updates: Updates }>();
    const release = { tag_name: 'v0.2.0', html_url: 'https://github.com/x/releases/tag/v0.2.0' };
    const fetchMock = vi.fn(async () => Response.json([release]));
    vi.stubGlobal('fetch', fetchMock);
    t.config.UPDATE_CHECK = true;
    try {
      expect((await t.post('/api/admin/updates/check', {}, kader)).statusCode).toBe(403);
      expect((await t.post('/api/admin/updates/check', {}, admin)).statusCode).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect((await system()).updates).toMatchObject({
        newest: '0.2.0',
        installable: false,
        notes: release.html_url,
      });
      // A second tap right away does not ask GitHub again
      await t.post('/api/admin/updates/check', {}, admin);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await updater('GET', '/api/updater/state');
      await updater('POST', '/api/updater/available', { versions: ['0.2.0'], error: null });
      expect((await system()).updates).toMatchObject({ active: true, installable: true });
    } finally {
      t.config.UPDATE_CHECK = false;
      vi.unstubAllGlobals();
    }
  });

  it('nur der Admin sieht System, Speicher und Backups', async () => {
    for (const url of ['/api/admin/system', '/api/admin/storage']) {
      expect((await t.get(url, kader)).statusCode).toBe(403);
      expect((await t.get(url, admin)).statusCode).toBe(200);
    }
    expect((await t.post('/api/admin/backups', {}, kader)).statusCode).toBe(403);
  });

  it('alte Backups verschwinden, die letzten drei bleiben', async () => {
    const dir = t.config.BACKUP_DIR!;
    const name = (days: number) => `fwzug-${addDays(TODAY, -days)}-023000-taeglich.dump`;
    for (const d of [1, 29, 30, 31, 40]) writeFileSync(join(dir, name(d)), 'x');
    writeFileSync(join(dir, 'eigene-datei.txt'), 'x');
    await removeOldBackups(t.config, 30);
    expect(readdirSync(dir).sort()).toEqual(['eigene-datei.txt', name(30), name(29), name(1)]);
    await removeOldBackups(t.config, 1);
    expect(await listBackups(t.config)).toHaveLength(3);
  });

  it('meldet ein misslungenes Backup einmal am Tag', async () => {
    const file = join(t.config.BACKUP_DIR!, 'datei');
    writeFileSync(file, 'x');
    t.config.BACKUP_DIR = join(file, 'kein-ordner');
    const nightly = new Nightly(ctx, pino({ level: 'silent' }));
    let now = zonedToUtc(TODAY, '02:00', TZ);
    nightly.clock = () => now;
    await nightly.tick();
    expect(t.mails).toHaveLength(0);
    now = zonedToUtc(TODAY, '02:31', TZ);
    await nightly.tick();
    now = zonedToUtc(TODAY, '04:00', TZ);
    await nightly.tick();
    expect(t.mails.map((m) => m.subject)).toEqual(['Backup misslungen – FwZugsApp']);
  });

  it('löscht Inhalte nach 2 Jahren, Personen bleiben', async () => {
    const limit = twoYearsBefore(TODAY);
    const [category] = await t.db.select().from(eventCategories).limit(1);
    const [author] = await t.db.select().from(users).limit(1);
    const [zug] = await t.db.select().from(chats).where(eq(chats.type, 'zug'));
    const upload = (folder: string, name: string) => {
      mkdirSync(join(t.config.UPLOAD_DIR, folder), { recursive: true });
      writeFileSync(join(t.config.UPLOAD_DIR, folder, name), 'x');
    };
    const exists = (folder: string, name: string) =>
      existsSync(join(t.config.UPLOAD_DIR, folder, name));

    const event = async (title: string, extra: object) => {
      const [e] = await t.db
        .insert(events)
        .values({ categoryId: category!.id, title, inviteKader: true, ...extra })
        .returning();
      upload('documents', title);
      const file = { file: title, name: 'a.pdf', mime: 'application/pdf', size: 1 };
      await t.db.insert(documentVersions).values({ ...file, eventId: e!.id, version: 1 });
      return e!.id;
    };
    const undated = { relevantFrom: addDays(limit, -30) };
    await event('alt', { date: addDays(limit, -1) });
    await event('grenze', { date: limit });
    await event('mehrtägig', { date: addDays(limit, -3), endDate: limit });
    await event('ohne-alt', { ...undated, relevantUntil: addDays(limit, -1) });
    await event('ohne-neu', { ...undated, relevantUntil: limit });

    const message = async (text: string, day: string) => {
      const createdAt = new Date(`${day}T12:00:00Z`);
      const [m] = await t.db
        .insert(messages)
        .values({ chatId: zug!.id, authorId: author!.id, text, createdAt })
        .returning();
      upload('chat', text);
      const file = { file: text, name: 'a.jpg', mime: 'image/jpeg', size: 1, isImage: false };
      await t.db.insert(attachments).values({ ...file, chatId: zug!.id, messageId: m!.id });
    };
    await message('m-alt', addDays(limit, -1));
    await message('m-neu', limit);

    expect(await removeOldContent(ctx)).toEqual({ events: 2, messages: 1 });
    const titles = (await t.db.select({ title: events.title }).from(events)).map((e) => e.title);
    expect(titles.sort()).toEqual(['grenze', 'mehrtägig', 'ohne-neu']);
    expect(exists('documents', 'alt')).toBe(false);
    expect(exists('documents', 'grenze')).toBe(true);
    expect(exists('chat', 'm-alt')).toBe(false);
    expect(exists('chat', 'm-neu')).toBe(true);
    expect(await t.db.select().from(users)).toHaveLength(2);
    expect(await t.db.select().from(chats)).toHaveLength(2);
    expect(await removeOldContent(ctx)).toEqual({ events: 0, messages: 0 });
  });

  it('bremst das Erraten von Codes', async () => {
    const ask = () => t.post('/api/auth/request-code', { email: 'kpl@example.ch' });
    const wrong = () => t.post('/api/auth/verify', { email: 'kpl@example.ch', code: '000000' });
    for (let i = 0; i < 2; i++) {
      await ask();
      for (let n = 0; n < 6; n++) expect((await wrong()).statusCode).toBe(400);
      // As if each code had been requested some time apart
      await t.db.execute(
        sql`update login_codes set created_at = created_at - interval '20 minutes'`,
      );
    }
    await new Promise((r) => setTimeout(r, 20));
    const before = t.mails.length;
    expect((await ask()).json()).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(t.mails).toHaveLength(before);
    await t.db.execute(sql`update login_codes set created_at = created_at - interval '1 hour'`);
    await ask();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.mails).toHaveLength(before + 1);
  });

  it.skipIf(!hasPgDump)(
    'Backup und Wiederherstellung, auch mehrmals',
    async () => {
      // A database of its own: the schema is dropped, and nobody else may be connected
      const name = 'fwzug_restore_test';
      const url = createUrl(name);
      await t.db.execute(sql.raw(`drop database if exists ${name} with (force)`));
      await t.db.execute(sql.raw(`create database ${name}`));
      const { createDb } = await import('../db/client.js');
      const { runMigrations } = await import('../db/migrate.js');
      const { createBackup } = await import('../lib/backup.js');
      const silent = pino({ level: 'silent' });
      const connect = async <T>(work: (db: Ctx['db']) => Promise<T>) => {
        const { db, pool } = createDb(url);
        try {
          return await work(db);
        } finally {
          await pool.end();
        }
      };
      const config = { ...t.config, DATABASE_URL: url };
      const env = {
        ...process.env,
        DATABASE_URL: url,
        APP_SECRET: 't'.repeat(32),
        BACKUP_DIR: config.BACKUP_DIR,
      };
      execFileSync('node', ['build.mjs'], { cwd: root, stdio: 'ignore' });
      const restore = (...args: string[]) =>
        spawnSync('node', ['dist/restore.js', ...args], { cwd: root, env, encoding: 'utf8' });

      await connect(async (db) => {
        await runMigrations(db, join(root, 'drizzle'), silent, { attempts: 1 });
        await db.insert(users).values({ email: 'a@example.ch', group: 'kader' });
      });
      const file = await createBackup(config, 'manuell');

      for (let round = 0; round < 2; round++) {
        await connect(async (db) => {
          await db.delete(users);
          // What a newer version might have added
          await db.execute(sql`create table neu (id int)`);
          expect(restore(file).stderr).toContain('zuerst die App stoppen');
        });
        const result = restore(file);
        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
        await connect(async (db) => {
          expect((await db.select().from(users)).map((u) => u.email)).toEqual(['a@example.ch']);
          const left = await db.execute(sql`select to_regclass('public.neu') as t`);
          expect(left.rows[0]).toEqual({ t: null });
          // Migrations are known to be applied, extensions work
          await runMigrations(db, join(root, 'drizzle'), silent, { attempts: 1 });
          await db.execute(sql`select public.fw_norm('Übung')`);
        });
      }

      // A damaged backup changes nothing
      const broken = `fwzug-${TODAY}-000000-manuell.dump`;
      writeFileSync(join(config.BACKUP_DIR!, broken), 'PGDMP kaputt');
      expect(restore('--automatic', broken).status).toBe(1);
      expect(restore('../../etc/passwd').status).toBe(1);
      expect(await connect((db) => db.select().from(users))).toHaveLength(1);
      expect(restore().stdout).toContain(file);
      await t.db.execute(sql.raw(`drop database ${name} with (force)`));

      function createUrl(database: string) {
        const u = new URL(TEST_DB_URL!);
        u.pathname = `/${database}`;
        return u.href;
      }
    },
    120_000,
  );
});
