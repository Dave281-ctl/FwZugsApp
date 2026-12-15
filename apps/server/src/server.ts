import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import pino from 'pino';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { describeStartError } from './db/errors.js';
import { ensureFixedChats } from './db/fixedChats.js';
import { ensureInitialAdmin } from './db/initialAdmin.js';
import { runMigrations } from './db/migrate.js';
import { startCleanup } from './lib/cleanup.js';
import { createMailer } from './lib/mailer.js';
import { createPushSender } from './lib/push.js';
import { APP_VERSION } from './version.js';

// src/server.ts (dev) and dist/server.js (build) both sit one level below the package root
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const config = loadConfig();
  const log = pino({ level: config.LOG_LEVEL });
  log.info({ version: APP_VERSION }, 'FwZugsApp startet');

  const { db, pool } = createDb(config.DATABASE_URL);
  await runMigrations(db, resolve(packageRoot, 'drizzle'), log);

  await ensureFixedChats(db);
  const admin = await ensureInitialAdmin(db, config.INITIAL_ADMIN_EMAIL);
  if (admin === 'created') {
    // No address in the log: personal data does not belong there
    log.info('Erst-Admin aus INITIAL_ADMIN_EMAIL angelegt');
  } else if (admin === 'not-configured') {
    log.warn('INITIAL_ADMIN_EMAIL ist nicht gesetzt');
  }

  const ctx = {
    db,
    config,
    mailer: createMailer(config, log),
    push: createPushSender(db, config),
  };
  const app = await buildApp({
    logger: log,
    version: APP_VERSION,
    ctx,
    checkDb: async () => {
      await db.execute(sql`select 1`);
    },
    staticDir: resolve(packageRoot, 'public'),
  });

  let stopCleanup = () => {};
  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    log.info({ signal }, 'FwZugsApp wird beendet');
    stopCleanup();
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.HOST, port: config.PORT });
  app.notifier.start();
  stopCleanup = startCleanup(ctx, app.log);
}

main().catch((err: unknown) => {
  console.error(describeStartError(err));
  process.exit(1);
});
