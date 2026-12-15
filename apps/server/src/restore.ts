// Puts a backup back (plan 14.3 and 14.4). Used by the updater and by hand:
//   docker compose stop app
//   docker compose run --rm app node dist/restore.js [file]
import { spawn } from 'node:child_process';
import { basename, join } from 'node:path';
import pg from 'pg';
import { loadConfig, type Config } from './config.js';
import {
  BACKUP_KINDS,
  createBackup,
  finished,
  isBackupName,
  listBackups,
  pgEnv,
} from './lib/backup.js';

async function main() {
  const config = loadConfig();
  const args = process.argv.slice(2);
  const automatic = args.includes('--automatic');
  const wanted = args.find((a) => !a.startsWith('--'));
  const backups = await listBackups(config);

  if (!wanted) {
    console.log('Vorhandene Backups:');
    for (const b of backups) console.log(`  ${b.file}  (${BACKUP_KINDS[b.kind]})`);
    console.log('\nWiederherstellen: node dist/restore.js <Datei>');
    return;
  }
  const file = basename(wanted);
  if (!isBackupName(file) || !backups.some((b) => b.file === file)) {
    throw new Error(`Das Backup «${file}» gibt es im Ordner der Backups nicht.`);
  }
  // After an update the connections of the app just removed may take a moment to disappear
  await requireStoppedApp(config, automatic ? 15 : 1);
  if (!automatic) {
    console.log(`Aktueller Stand gesichert als ${await createBackup(config, 'sicherung')}`);
  }
  await restore(config, join(config.BACKUP_DIR ?? '', file));
  console.log(`${file} ist wiederhergestellt.`);
}

async function requireStoppedApp(config: Config, attempts: number) {
  const client = new pg.Client({ connectionString: config.DATABASE_URL });
  await client.connect();
  try {
    for (let left = attempts; ; left--) {
      const { rows } = await client.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
         where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'`,
      );
      if ((rows[0]?.n ?? 0) === 0) return;
      if (left <= 1) {
        throw new Error('Die Datenbank wird noch benutzt. Bitte zuerst die App stoppen.');
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } finally {
    await client.end();
  }
}

/** All in one transaction: if something fails, the database stays as it was. */
async function restore(config: Config, path: string) {
  const env = pgEnv(config);
  const read = spawn('pg_restore', ['--no-owner', '--no-privileges', '--file=-', path], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const write = spawn(
    'psql',
    [
      '--no-psqlrc',
      '--quiet',
      '--set=ON_ERROR_STOP=1',
      '--command=begin',
      // Tables of a newer version must not stay behind
      '--command=drop schema if exists drizzle cascade',
      '--command=drop schema public cascade',
      // As Postgres creates it: otherwise later backups would contain the schema itself
      '--command=create schema public authorization pg_database_owner',
      '--command=grant usage on schema public to public',
      '--file=-',
    ],
    { env, stdio: ['pipe', 'ignore', 'pipe'] },
  );
  // If psql gives up, writing to it fails; its own message says why
  write.stdin?.on('error', () => {});

  // «commit» is only sent once pg_restore has read the whole backup. Without it, whatever
  // ends this early (damaged file, container stopped), psql rolls everything back.
  read.stdout?.pipe(write.stdin!, { end: false });
  const done = finished(write, 'psql');
  try {
    await finished(read, 'pg_restore');
    write.stdin?.end('\ncommit;\n');
  } catch (err) {
    write.stdin?.end();
    // If psql stopped first, its message is the useful one
    await done;
    throw err;
  }
  await done;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
