import type { FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { auditLog } from './db/schema.js';
import type { Mailer } from './lib/mailer.js';
import type { PushSender } from './lib/push.js';

/** Shared dependencies of all routes. */
export interface Ctx {
  db: Db;
  config: Config;
  mailer: Mailer;
  push: PushSender;
}

export function publicUrl(ctx: Ctx, req: FastifyRequest): string {
  return (ctx.config.PUBLIC_URL ?? `${req.protocol}://${req.host}`).replace(/\/$/, '');
}

export async function audit(
  ctx: Ctx,
  req: FastifyRequest,
  entry: { action: string; targetUserId?: string | null; data?: unknown },
) {
  await ctx.db.insert(auditLog).values({
    actorId: req.user?.id ?? null,
    action: entry.action,
    targetUserId: entry.targetUserId ?? null,
    data: entry.data ?? null,
    ip: req.ip,
  });
}
