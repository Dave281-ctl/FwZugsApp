import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from './client.js';
import { ensureInitialAdmin } from './initialAdmin.js';
import { runMigrations } from './migrate.js';
import { users } from './schema.js';

// Integration test: needs a real Postgres, e.g. from compose.dev.yml:
// TEST_DATABASE_URL=postgres://fwzug:fwzug@127.0.0.1:5432/fwzug_test
const url = process.env.TEST_DATABASE_URL;
const migrations = resolve(dirname(fileURLToPath(import.meta.url)), '../../drizzle');

describe.skipIf(!url)('Erst-Admin (Datenbank)', () => {
  const { db, pool } = createDb(url ?? '');

  beforeAll(async () => {
    await runMigrations(db, migrations, pino({ level: 'silent' }), { attempts: 1 });
  });
  beforeEach(async () => {
    await db.delete(users);
  });
  afterAll(async () => {
    await pool.end();
  });

  it('legt den Erst-Admin an, solange die DB leer ist', async () => {
    expect(await ensureInitialAdmin(db, 'Chef@Example.ch')).toBe('created');
    const rows = await db.select().from(users);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: 'chef@example.ch', isAdmin: true });
  });

  it('ignoriert die Adresse, sobald es Benutzer gibt', async () => {
    await ensureInitialAdmin(db, 'chef@example.ch');
    expect(await ensureInitialAdmin(db, 'jemand@example.ch')).toBe('exists');
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('legt auch bei gleichzeitigem Start nur einen Admin an', async () => {
    const results = await Promise.all([
      ensureInitialAdmin(db, 'chef@example.ch'),
      ensureInitialAdmin(db, 'chef@example.ch'),
      ensureInitialAdmin(db, 'chef@example.ch'),
    ]);
    expect(results.filter((r) => r === 'created')).toHaveLength(1);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('macht nichts ohne konfigurierte Adresse', async () => {
    expect(await ensureInitialAdmin(db, undefined)).toBe('not-configured');
    expect(await db.select().from(users)).toHaveLength(0);
  });
});
