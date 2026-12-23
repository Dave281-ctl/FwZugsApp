import { and, eq } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Ctx } from '../context.js';
import { users } from '../db/schema.js';
import { createBackup, listBackups, removeOldBackups } from './backup.js';
import { timeIn, todayIn } from './dates.js';
import { removeOldContent } from './retention.js';
import { getSetting } from './settings.js';

const EVERY_MS = 60_000;
const RETRY_MS = 60 * 60_000;
export const NIGHTLY_TIME = '02:30';

export async function mailAdmins(ctx: Ctx, log: FastifyBaseLogger, title: string, lines: string[]) {
  const admins = await ctx.db
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.isAdmin, true), eq(users.isActive, true), eq(users.hasLogin, true)));
  const { appName } = await getSetting(ctx.db, 'branding');
  for (const { email } of admins) {
    if (!email) continue;
    await ctx.mailer
      .send({ to: email, subject: `${title} – ${appName}`, text: lines.join('\n') })
      .catch((err: unknown) => log.error({ err }, 'Mail an den Admin nicht verschickt'));
  }
}

/**
 * Every night: first the backup, then the cleanup (plan 7.2 and 14.4). If the NAS was off at
 * that time, it is made up for at the next start.
 */
export class Nightly {
  clock = () => new Date();
  private timer: NodeJS.Timeout | undefined;
  private working = false;
  private cleanedOn = '';
  private retryAt = 0;
  private mailedOn = '';

  constructor(
    private readonly ctx: Ctx,
    private readonly log: FastifyBaseLogger,
  ) {}

  start() {
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    void this.tick();
  }

  stop() {
    clearInterval(this.timer);
  }

  async tick() {
    if (this.working) return;
    this.working = true;
    try {
      await this.work();
    } catch (err) {
      this.log.error({ err }, 'Nächtliche Arbeiten misslungen');
    } finally {
      this.working = false;
    }
  }

  private async work() {
    const { config } = this.ctx;
    const now = this.clock();
    const today = todayIn(config.TZ, now);
    if (timeIn(config.TZ, now) < NIGHTLY_TIME) return;
    if (config.BACKUP_DIR && now.getTime() >= this.retryAt) await this.backup(today);
    if (this.cleanedOn !== today) {
      this.cleanedOn = today;
      const removed = await removeOldContent(this.ctx);
      this.log.info(removed, 'Aufgeräumt');
    }
  }

  private async backup(today: string) {
    const { config, db } = this.ctx;
    const done = (await listBackups(config)).some((b) => b.kind === 'taeglich' && b.day === today);
    if (done) return;
    try {
      await createBackup(config, 'taeglich');
      this.log.info('Tägliches Backup erstellt');
      const { keepDays } = await getSetting(db, 'backup');
      await removeOldBackups(config, keepDays ?? config.BACKUP_RETENTION_DAYS);
    } catch (err) {
      this.retryAt = this.clock().getTime() + RETRY_MS;
      this.log.error({ err }, 'Das tägliche Backup ist misslungen');
      if (this.mailedOn === today) return;
      this.mailedOn = today;
      await mailAdmins(this.ctx, this.log, 'Backup misslungen', [
        'Das tägliche Backup der Datenbank ist misslungen:',
        '',
        (err as Error).message,
        '',
        'Die App versucht es jede Stunde nochmals. Den Stand siehst du im Admin-Bereich unter «System».',
      ]);
    }
  }
}
