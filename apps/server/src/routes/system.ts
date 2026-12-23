import { readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAdmin } from '../auth/session.js';
import { audit, type Ctx } from '../context.js';
import { updateHistory } from '../db/schema.js';
import { BACKUP_KINDS, BackupError, createBackup, listBackups } from '../lib/backup.js';
import { safeEqual } from '../lib/crypto.js';
import { HttpError, parse } from '../lib/http.js';
import { mailAdmins } from '../lib/nightly.js';
import { fetchReleases, type Release } from '../lib/releases.js';
import { backupSchema, getSetting, setSetting } from '../lib/settings.js';
import { allowedUpdate, compareVersions, updateRule, version } from '../lib/updates.js';

/** The updater asks twice a minute. */
const SEEN_MS = 3 * 60_000;
/** GitHub: shortly after the start, then four times a day; a tap on the button at any time. */
const GITHUB_FIRST_MS = 30_000;
const GITHUB_EVERY_MS = 6 * 60 * 60_000;
const GITHUB_PAUSE_MS = 15_000;

/** Size of all files below a folder. */
async function folderSize(path: string): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  let size = 0;
  for (const e of entries) {
    const child = join(path, e.name);
    if (e.isDirectory()) size += await folderSize(child);
    else if (e.isFile()) size += (await stat(child).catch(() => null))?.size ?? 0;
  }
  return size;
}

/** Version, updates, backups and storage (plan 10.3, 14.3, 14.4). */
export function registerSystemRoutes(app: FastifyInstance, ctx: Ctx, current: string) {
  const { db, config } = ctx;
  const updater = {
    seenAt: 0,
    checkedAt: null as Date | null,
    error: null as string | null,
    available: [] as string[],
    request: null as { type: 'check' } | { type: 'install'; version: string } | null,
    /** Started, and not yet reported back. */
    installing: null as string | null,
  };

  /** What GitHub knows. Installing stays with the updater: only it can replace the container. */
  const github = {
    checkedAt: null as Date | null,
    error: null as string | null,
    releases: [] as Release[],
  };

  async function checkGithub() {
    if (!config.UPDATE_CHECK) return;
    if (github.checkedAt && Date.now() - github.checkedAt.getTime() < GITHUB_PAUSE_MS) return;
    try {
      github.releases = await fetchReleases();
      github.error = null;
    } catch (err) {
      github.error = err instanceof Error ? err.message : String(err);
      app.log.warn({ err }, 'Neue Versionen auf GitHub nicht abgefragt');
    }
    github.checkedAt = new Date();
  }

  if (config.UPDATE_CHECK) {
    let timer = setTimeout(function next() {
      void checkGithub();
      timer = setTimeout(next, GITHUB_EVERY_MS).unref();
    }, GITHUB_FIRST_MS).unref();
    app.addHook('onClose', async () => clearTimeout(timer));
  }

  const failedVersions = async () =>
    (
      await db
        .selectDistinct({ version: updateHistory.toVersion })
        .from(updateHistory)
        .where(eq(updateHistory.ok, false))
    ).map((r) => r.version);

  async function backup(kind: 'manuell' | 'update') {
    try {
      return await createBackup(config, kind);
    } catch (err) {
      if (!(err instanceof BackupError)) throw err;
      app.log.error({ err }, 'Backup misslungen');
      throw new HttpError(500, `Das Backup ist misslungen. ${err.message}`);
    }
  }

  // --- Admin area ---

  app.get('/api/admin/system', async (req) => {
    requireAdmin(req);
    const [{ rule }, { keepDays }, backups, history, failed] = await Promise.all([
      getSetting(db, 'updates'),
      getSetting(db, 'backup'),
      listBackups(config),
      db.select().from(updateHistory).orderBy(desc(updateHistory.createdAt)).limit(20),
      failedVersions(),
    ]);
    const active = Date.now() - updater.seenAt < SEEN_MS;
    const release = github.releases.filter((r) => compareVersions(r.version, current) > 0).at(-1);
    const newest =
      [updater.available.at(-1), release?.version]
        .filter((v): v is string => Boolean(v))
        .sort(compareVersions)
        .at(-1) ?? null;
    const checks = [updater.checkedAt, github.checkedAt].filter((d): d is Date => d !== null);
    return {
      version: current,
      updates: {
        rule,
        active,
        configured: token() !== null,
        checkedAt: checks.sort((a, b) => a.getTime() - b.getTime()).at(-1) ?? null,
        // Without a running updater its last error is stale
        error: active ? updater.error : github.error,
        installing: updater.installing,
        newest,
        /** The updater can install it (on GitHub first, the image follows a few minutes later). */
        installable: active && newest !== null && updater.available.includes(newest),
        notes: release && release.version === newest ? release.url : null,
        next: allowedUpdate(rule, current, updater.available, failed),
        history: history.map((h) => ({
          id: h.id,
          from: h.fromVersion,
          to: h.toVersion,
          ok: h.ok,
          error: h.error,
          at: h.createdAt,
        })),
      },
      backups: {
        enabled: Boolean(config.BACKUP_DIR),
        keepDays: keepDays ?? config.BACKUP_RETENTION_DAYS,
        list: backups.map((b) => ({
          file: b.file,
          kind: BACKUP_KINDS[b.kind],
          size: b.size,
          at: b.createdAt,
        })),
      },
    };
  });

  /** Separate, because counting many files takes a while. */
  app.get('/api/admin/storage', async (req) => {
    requireAdmin(req);
    const [database, chat, documents, uploads, backups, disk] = await Promise.all([
      db.execute<{ size: string }>(sql`select pg_database_size(current_database()) as size`),
      folderSize(join(config.UPLOAD_DIR, 'chat')),
      folderSize(join(config.UPLOAD_DIR, 'documents')),
      folderSize(config.UPLOAD_DIR),
      config.BACKUP_DIR ? folderSize(config.BACKUP_DIR) : 0,
      statfs(config.UPLOAD_DIR).catch(() => null),
    ]);
    return {
      database: Number(database.rows[0]?.size ?? 0),
      chat,
      documents,
      other: uploads - chat - documents,
      backups,
      free: disk ? disk.bavail * disk.bsize : null,
    };
  });

  app.post('/api/admin/backups', async (req) => {
    requireAdmin(req);
    await backup('manuell');
    await audit(ctx, req, { action: 'backup.create' });
    return { ok: true };
  });

  app.put('/api/admin/settings/backup', async (req) => {
    requireAdmin(req);
    await setSetting(db, 'backup', parse(backupSchema, req.body));
    return { ok: true };
  });

  app.put('/api/admin/settings/updates', async (req) => {
    requireAdmin(req);
    const { rule } = parse(z.object({ rule: updateRule }), req.body);
    await setSetting(db, 'updates', { rule });
    await audit(ctx, req, { action: 'updates.rule', data: { rule } });
    return { ok: true };
  });

  function requireUpdater() {
    if (Date.now() - updater.seenAt >= SEEN_MS) {
      throw new HttpError(409, 'Der Updater läuft nicht.');
    }
  }

  /** GitHub at once; the running updater looks for the images in the next half minute. */
  app.post('/api/admin/updates/check', async (req) => {
    requireAdmin(req);
    if (Date.now() - updater.seenAt < SEEN_MS) updater.request ??= { type: 'check' };
    await checkGithub();
    return { ok: true };
  });

  app.post('/api/admin/updates/install', async (req) => {
    requireAdmin(req);
    requireUpdater();
    const body = parse(z.object({ version }), req.body);
    const known = updater.available.find((v) => v === body.version);
    if (!known) throw new HttpError(400, 'Diese Version gibt es nicht.');
    if (updater.installing) throw new HttpError(409, 'Es läuft schon ein Update.');
    updater.request = { type: 'install', version: known };
    updater.installing = known;
    await audit(ctx, req, { action: 'updates.install', data: { version: known } });
    return { ok: true };
  });

  // --- For the updater only. It sits in the same Docker network and has a shared secret. ---

  function token(): string | null {
    const value = config.UPDATER_TOKEN;
    return value && value.length >= 32 && !value.startsWith('CHANGE_ME') ? value : null;
  }

  function requireToken(req: FastifyRequest) {
    const expected = token();
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    // Whatever comes through the reverse proxy is not the updater
    const outside = req.headers['x-forwarded-for'] !== undefined;
    if (!expected || outside || !safeEqual(given, expected)) {
      throw new HttpError(404, 'Nicht gefunden');
    }
  }

  app.get('/api/updater/state', async (req) => {
    requireToken(req);
    updater.seenAt = Date.now();
    const { request } = updater;
    // It only asks when it has nothing to do: the last order is finished or got lost
    if (!request) updater.installing = null;
    updater.request = null;
    return { version: current, request };
  });

  /** The updater reports what exists; the rule decides what it may install at night. */
  app.post('/api/updater/available', async (req) => {
    requireToken(req);
    const body = parse(
      z.object({ versions: z.array(version).max(2000), error: z.string().max(300).nullable() }),
      req.body,
    );
    updater.checkedAt = new Date();
    updater.error = body.error;
    if (!body.error) {
      updater.available = body.versions
        .filter((v) => compareVersions(v, current) > 0)
        .sort(compareVersions);
    }
    const { rule } = await getSetting(db, 'updates');
    return { install: allowedUpdate(rule, current, updater.available, await failedVersions()) };
  });

  app.post('/api/updater/backup', async (req) => {
    requireToken(req);
    return { file: await backup('update') };
  });

  app.post('/api/updater/result', async (req) => {
    requireToken(req);
    const body = parse(
      z.object({
        from: version,
        to: version,
        ok: z.boolean(),
        error: z.string().max(500).nullable(),
      }),
      req.body,
    );
    updater.installing = null;
    await db.insert(updateHistory).values({
      fromVersion: body.from,
      toVersion: body.to,
      ok: body.ok,
      error: body.error,
    });
    if (!body.ok) {
      await mailAdmins(ctx, app.log, `Update auf ${body.to} misslungen`, [
        `Das Update von ${body.from} auf ${body.to} ist misslungen.`,
        '',
        body.error ?? '',
        '',
        'Diese Version wird nachts nicht nochmals versucht. Eine neuere Version wird wieder normal installiert.',
      ]);
    }
    return { ok: true };
  });
}
