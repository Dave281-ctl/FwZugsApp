import { spawn } from 'node:child_process';
import { chmod, mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../config.js';
import { addDays, timeIn, todayIn } from './dates.js';

/**
 * Backups of the database (plan 14.4). The folder is the only list: files that were copied
 * there or removed by hand are treated correctly without any bookkeeping.
 */
export const BACKUP_KINDS = {
  taeglich: 'täglich',
  manuell: 'von Hand',
  update: 'vor einem Update',
  sicherung: 'vor einer Wiederherstellung',
} as const;
export type BackupKind = keyof typeof BACKUP_KINDS;

export interface Backup {
  file: string;
  day: string;
  kind: BackupKind;
  size: number;
  createdAt: Date;
}

const NAME = /^fwzug-(\d{4}-\d{2}-\d{2})-\d{6}-(taeglich|manuell|update|sicherung)\.dump$/;
/** However old they are: the last ones stay, e.g. when the NAS was off for weeks. */
const KEEP_AT_LEAST = 3;

export class BackupError extends Error {}

export const isBackupName = (file: string) => NAME.test(file);

function backupDir(config: Config): string {
  if (!config.BACKUP_DIR) throw new BackupError('BACKUP_DIR ist nicht gesetzt.');
  return config.BACKUP_DIR;
}

/** Newest first. */
export async function listBackups(config: Config): Promise<Backup[]> {
  if (!config.BACKUP_DIR) return [];
  const dir = config.BACKUP_DIR;
  const files = await readdir(dir).catch(() => [] as string[]);
  const list: Backup[] = [];
  for (const file of files) {
    const match = NAME.exec(file);
    const info = match && (await stat(join(dir, file)).catch(() => null));
    if (!match || !info) continue;
    list.push({
      file,
      day: match[1] as string,
      kind: match[2] as BackupKind,
      size: info.size,
      createdAt: info.mtime,
    });
  }
  return list.sort((a, b) => b.file.localeCompare(a.file));
}

/** The password goes through the environment: arguments are visible in the process list. */
export function pgEnv(config: Config): NodeJS.ProcessEnv {
  const url = new URL(config.DATABASE_URL);
  return {
    PATH: process.env.PATH,
    PGHOST: decodeURIComponent(url.hostname),
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGCONNECT_TIMEOUT: '10',
  };
}

/** Resolves when the program has ended well, otherwise rejects with what it said. */
export function finished(child: ReturnType<typeof spawn>, name: string): Promise<void> {
  let said = '';
  child.stderr?.on('data', (data: Buffer) => (said = (said + data.toString()).slice(-2000)));
  return new Promise((resolve, reject) => {
    child.once('error', (err: NodeJS.ErrnoException) =>
      reject(new BackupError(err.code === 'ENOENT' ? `${name} ist nicht installiert.` : name)),
    );
    child.once('close', (code) =>
      code === 0
        ? resolve()
        : reject(new BackupError(`${name} meldet: ${said.trim() || `Fehler ${code}`}`)),
    );
  });
}

let running: Promise<unknown> = Promise.resolve();

/** One after the other, also if an update and the daily backup meet. */
export function createBackup(config: Config, kind: BackupKind): Promise<string> {
  const work = running.then(() => dump(config, kind));
  running = work.catch(() => {});
  return work;
}

async function dump(config: Config, kind: BackupKind): Promise<string> {
  const dir = backupDir(config);
  const now = new Date();
  const seconds = String(now.getUTCSeconds()).padStart(2, '0');
  const time = `${timeIn(config.TZ, now).replace(':', '')}${seconds}`;
  const file = `fwzug-${todayIn(config.TZ, now)}-${time}-${kind}.dump`;
  const partial = join(dir, `${file}.part`);
  await mkdir(dir, { recursive: true });
  try {
    const args = ['--format=custom', '--no-owner', '--no-privileges', `--file=${partial}`];
    const child = spawn('pg_dump', args, {
      env: pgEnv(config),
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    await finished(child, 'pg_dump');
    // Contains everything, including private chats
    await chmod(partial, 0o600);
    await rename(partial, join(dir, file));
  } catch (err) {
    await unlink(partial).catch(() => {});
    if (err instanceof BackupError) throw err;
    const { code } = err as NodeJS.ErrnoException;
    throw new BackupError(`Der Ordner für die Backups ist nicht beschreibbar (${code}).`);
  }
  return file;
}

export async function removeOldBackups(config: Config, keepDays: number): Promise<void> {
  if (!config.BACKUP_DIR) return;
  const oldest = addDays(todayIn(config.TZ), -keepDays);
  for (const b of (await listBackups(config)).slice(KEEP_AT_LEAST)) {
    if (b.day < oldest) await unlink(join(config.BACKUP_DIR, b.file)).catch(() => {});
  }
}
