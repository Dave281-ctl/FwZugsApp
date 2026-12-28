import { dirname, resolve } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import pino from 'pino';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDb } from '../db/client.js';
import { ensureFixedChats } from '../db/fixedChats.js';
import { runMigrations } from '../db/migrate.js';
import { groupPermissions, ranks, users, type Group } from '../db/schema.js';
import type { MailMessage } from '../lib/mailer.js';
import type { PushError, PushPayload, PushSender } from '../lib/push.js';

export type SentPush = PushPayload & { endpoint: string };

// Integration tests need a real Postgres, e.g. from compose.dev.yml:
// TEST_DATABASE_URL=postgres://fwzug:fwzug@127.0.0.1:5432/fwzug_test
export const TEST_DB_URL = process.env.TEST_DATABASE_URL;

const migrations = resolve(dirname(fileURLToPath(import.meta.url)), '../../drizzle');

const DEFAULT_MATRIX: { group: Group; permission: string }[] = [
  ...[
    'events.create',
    'events.kaderArea',
    'todos.manage',
    'todos.assign',
    'attendance.manage',
    'chat.kader',
    'chats.create',
    'users.invite',
    'people.editMannschaft',
    'people.kaderNotes',
    'people.birthdays',
    'events.respondFor',
  ].map((permission) => ({ group: 'kader' as const, permission })),
  { group: 'mannschaft', permission: 'chats.create' },
];

export async function createTestContext({ rateLimit = false } = {}) {
  const { db, pool } = createDb(TEST_DB_URL ?? '');
  await runMigrations(db, migrations, pino({ level: 'silent' }), { attempts: 1 });
  const config = loadConfig({
    DATABASE_URL: TEST_DB_URL,
    APP_SECRET: 't'.repeat(32),
    NODE_ENV: 'test',
    UPDATE_CHECK: 'false',
    UPLOAD_DIR: mkdtempSync(resolve(tmpdir(), 'fwzug-uploads-')),
  });
  const mails: MailMessage[] = [];
  const pushes: SentPush[] = [];
  /** Replace to simulate a failing push service. */
  const pushResult: { error: PushError | null } = { error: null };
  const pushSender: PushSender = {
    async send(target, payload) {
      if (pushResult.error) throw pushResult.error;
      pushes.push({ endpoint: target.endpoint, ...(JSON.parse(payload) as PushPayload) });
    },
  };
  const app = await buildApp({
    logger: pino({ level: 'silent' }),
    version: 'test',
    ctx: { db, config, mailer: { send: async (m) => void mails.push(m) }, push: pushSender },
    checkDb: async () => {},
    disableRateLimit: !rateLimit,
  });

  async function reset() {
    mails.length = 0;
    pushes.length = 0;
    pushResult.error = null;
    await db.execute(
      sql`truncate users, sessions, login_codes, invitations, user_permissions, user_settings, settings, audit_log, user_custom_fields, events, chats cascade`,
    );
    await ensureFixedChats(db);
    await db.delete(groupPermissions);
    await db.insert(groupPermissions).values(DEFAULT_MATRIX);
    // Ranks created by tests are removed, the default ones stay
    await db.execute(
      sql`delete from ranks where created_at > now() - interval '1 hour' and name like 'Test%'`,
    );
  }

  async function rank(short: string) {
    const [row] = await db.select().from(ranks).where(eq(ranks.short, short));
    if (!row) throw new Error(`Dienstgrad ${short} fehlt`);
    return row;
  }

  async function createUser(
    email: string,
    opts: { rank?: string; isAdmin?: boolean; firstName?: string } = {},
  ) {
    const r = await rank(opts.rank ?? 'Sdt');
    const [user] = await db
      .insert(users)
      .values({
        email,
        firstName: opts.firstName ?? email.split('@')[0],
        lastName: 'Test',
        rankId: r.id,
        group: r.defaultGroup,
        isAdmin: opts.isAdmin ?? false,
      })
      .returning();
    if (!user) throw new Error('Benutzer nicht angelegt');
    return { ...user, email };
  }

  /** Runs the code login and returns the session cookie header. */
  async function login(email: string): Promise<string> {
    const before = mails.length;
    await post('/api/auth/request-code', { email });
    await new Promise((r) => setTimeout(r, 10)); // mail is sent without await
    const mail = mails.slice(before).find((m) => m.to === email);
    const code = mail?.subject.match(/^(\d{6})/)?.[1];
    if (!code) throw new Error(`Kein Code für ${email}`);
    const res = await post('/api/auth/verify', { email, code });
    if (res.statusCode !== 200) throw new Error(`Login fehlgeschlagen: ${res.body}`);
    return cookieOf(res);
  }

  function post(url: string, payload: unknown, cookie?: string) {
    return send('POST', url, payload, cookie);
  }

  function send(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload: unknown,
    cookie?: string,
  ) {
    return app.inject({
      method,
      url,
      payload: payload as object,
      headers: { 'x-fwzug': '1', ...(cookie ? { cookie } : {}) },
    });
  }

  function get(url: string, cookie?: string) {
    return app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
  }

  async function allRanks() {
    return db.select().from(ranks).orderBy(asc(ranks.sortOrder));
  }

  return {
    app,
    db,
    pool,
    config,
    mails,
    pushes,
    pushResult,
    reset,
    rank,
    allRanks,
    createUser,
    login,
    post,
    send,
    get,
  };
}

export function cookieOf(res: LightMyRequestResponse): string {
  const raw = res.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (!first) throw new Error('Kein Cookie gesetzt');
  return first.split(';')[0] ?? '';
}

export type TestContext = Awaited<ReturnType<typeof createTestContext>>;
export type { FastifyInstance };
