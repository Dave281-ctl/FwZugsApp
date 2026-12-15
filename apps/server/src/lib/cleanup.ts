import type { FastifyBaseLogger } from 'fastify';
import type { Ctx } from '../context.js';
import { removeOldAttendance } from './attendance.js';

const EVERY_MS = 6 * 60 * 60 * 1000;

/** Deletes what the plan does not keep. Returns the function that stops it. */
export function startCleanup(ctx: Ctx, log: FastifyBaseLogger): () => void {
  const run = () =>
    void removeOldAttendance(ctx).catch((err: unknown) =>
      log.error({ err }, 'Aufräumen misslungen'),
    );
  const timer = setInterval(run, EVERY_MS);
  run();
  return () => clearInterval(timer);
}
