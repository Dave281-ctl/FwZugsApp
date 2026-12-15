import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { clearSessionCookie, requireUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { pushSubscriptions, sessions, userSettings } from '../db/schema.js';
import { HttpError, parse } from '../lib/http.js';
import { getSetting, listSettingsSchema } from '../lib/settings.js';

/** Sessions with active push. */
export async function pushSessions(db: Ctx['db']): Promise<Set<string>> {
  const rows = await db.select({ id: pushSubscriptions.sessionId }).from(pushSubscriptions);
  return new Set(rows.map((r) => r.id));
}

export function deviceDto(
  row: typeof sessions.$inferSelect,
  push: Set<string>,
  currentSessionId?: string,
) {
  return {
    id: row.id,
    label: row.deviceLabel,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    revoked: row.revokedAt !== null,
    current: row.id === currentSessionId,
    push: row.revokedAt === null && push.has(row.id),
  };
}

export function registerMeRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;

  app.put('/api/me/settings', async (req) => {
    const user = requireUser(req);
    const body = parse(
      z.object({
        theme: z.enum(['dark', 'light', 'system']).optional(),
        list: listSettingsSchema.optional(),
      }),
      req.body,
    );
    const defaults = await getSetting(db, 'userDefaults');
    await db
      .insert(userSettings)
      .values({ userId: user.id, theme: body.theme ?? defaults.theme, list: body.list })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { ...body, updatedAt: sql`now()` },
      });
    return { ok: true };
  });

  app.get('/api/me/devices', async (req) => {
    const user = requireUser(req);
    const rows = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, user.id))
      .orderBy(desc(sessions.lastUsedAt));
    const push = await pushSessions(db);
    return rows.map((r) => deviceDto(r, push, user.sessionId));
  });

  /** Plan 4.5: users log out their own devices. */
  app.post('/api/me/devices/:id/logout', async (req, reply) => {
    const user = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [row] = await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, id), eq(sessions.userId, user.id)))
      .returning({ id: sessions.id });
    if (!row) throw new HttpError(404, 'Gerät nicht gefunden');
    if (id === user.sessionId) clearSessionCookie(reply, config.COOKIE_SECURE);
    return { ok: true };
  });
}
