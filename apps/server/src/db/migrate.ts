import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Logger } from 'pino';
import type { Db } from './client.js';
import { errorCode, isNotReady } from './errors.js';

/**
 * Applies all pending migrations. Retries while the database is still starting
 * (e.g. right after the NAS boots).
 */
export async function runMigrations(
  db: Db,
  migrationsFolder: string,
  log: Logger,
  { attempts = 10, delayMs = 3000 } = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await migrate(db, { migrationsFolder });
      log.info('Datenbank-Migrationen sind aktuell');
      return;
    } catch (err) {
      if (!isNotReady(err) || attempt >= attempts) throw err;
      log.warn({ attempt, code: errorCode(err) }, 'Datenbank noch nicht bereit, neuer Versuch');
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
