import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requireUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import {
  absences,
  notificationDeliveries,
  notifications,
  pushSubscriptions,
  ranks,
  sessions,
  users,
  userSettings,
} from '../db/schema.js';
import { isRealDate, todayIn } from '../lib/dates.js';
import { personRef } from '../lib/events.js';
import { HttpError, parse } from '../lib/http.js';
import type { Notifier } from '../lib/notifier.js';
import { notifySchema, readNotify } from '../lib/notifySettings.js';
import { isPushEndpoint, vapidKeys } from '../lib/push.js';
import { getSetting } from '../lib/settings.js';

const idParam = z.object({ id: z.uuid() });
const day = z.string().refine(isRealDate, 'kein gültiges Datum');
const key = z.string().regex(/^[A-Za-z0-9_-]{16,200}={0,2}$/);

/** Push, mail, quiet hours, absences and onboarding (plan 9 and 12). */
export function registerNotificationRoutes(app: FastifyInstance, ctx: Ctx, notifier: Notifier) {
  const { db, config } = ctx;

  async function saveSettings(userId: string, set: Partial<typeof userSettings.$inferInsert>) {
    const { theme } = await getSetting(db, 'userDefaults');
    await db
      .insert(userSettings)
      .values({ userId, theme, ...set })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { ...set, updatedAt: new Date() },
      });
  }

  // --- Settings ---

  app.get('/api/me/notifications', async (req) => {
    const user = requireUser(req);
    const [row] = await db
      .select({ notify: userSettings.notify })
      .from(userSettings)
      .where(eq(userSettings.userId, user.id));
    return readNotify(row?.notify);
  });

  app.put('/api/me/notifications', async (req) => {
    const user = requireUser(req);
    const notify = parse(notifySchema, req.body);
    await saveSettings(user.id, { notify });
    return { ok: true };
  });

  app.get('/api/me/absences', async (req) => {
    const user = requireUser(req);
    return db
      .select({ id: absences.id, fromDay: absences.fromDay, toDay: absences.toDay })
      .from(absences)
      .where(and(eq(absences.userId, user.id), gte(absences.toDay, todayIn(config.TZ))))
      .orderBy(asc(absences.fromDay));
  });

  app.post('/api/me/absences', async (req) => {
    const user = requireUser(req);
    const body = parse(z.object({ fromDay: day, toDay: day }), req.body);
    if (body.toDay < body.fromDay) throw new HttpError(400, 'Das Ende liegt vor dem Beginn.');
    if (body.toDay < todayIn(config.TZ)) throw new HttpError(400, 'Diese Tage sind schon vorbei.');
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(absences)
      .where(and(eq(absences.userId, user.id), gte(absences.toDay, todayIn(config.TZ))));
    if ((count?.n ?? 0) >= 50) throw new HttpError(400, 'Das sind zu viele Einträge.');
    const [row] = await db
      .insert(absences)
      .values({ ...body, userId: user.id })
      .returning({ id: absences.id });
    return { id: row?.id };
  });

  app.delete('/api/me/absences/:id', async (req) => {
    const user = requireUser(req);
    const { id } = parse(idParam, req.params);
    await db.delete(absences).where(and(eq(absences.id, id), eq(absences.userId, user.id)));
    return { ok: true };
  });

  // --- Onboarding and the reminder to switch on push ---

  app.post('/api/me/onboarded', async (req) => {
    const user = requireUser(req);
    await saveSettings(user.id, { onboardedAt: new Date(), pushHintAt: new Date() });
    return { ok: true };
  });

  app.post('/api/me/push-hint', async (req) => {
    const user = requireUser(req);
    await saveSettings(user.id, { pushHintAt: new Date() });
    return { ok: true };
  });

  // --- Push on this device ---

  app.get('/api/push/key', async (req) => {
    requireUser(req);
    return { publicKey: (await vapidKeys(db)).publicKey };
  });

  app.put('/api/push/subscription', async (req) => {
    const user = requireUser(req);
    const body = parse(
      z.object({
        endpoint: z.string().max(1000).refine(isPushEndpoint, 'unbekannter Push-Dienst'),
        keys: z.object({ p256dh: key, auth: key }),
      }),
      req.body,
    );
    const values = {
      sessionId: user.sessionId,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
    };
    await db.transaction(async (tx) => {
      // One per device; after a new login the same browser belongs to the new session
      const old = await tx
        .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.sessionId, user.sessionId));
      const replaced = old.filter((o) => o.endpoint !== body.endpoint).map((o) => o.id);
      if (replaced.length > 0) {
        await tx.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, replaced));
      }
      await tx
        .insert(pushSubscriptions)
        .values(values)
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
    });
    return { ok: true };
  });

  app.delete('/api/push/subscription', async (req) => {
    const user = requireUser(req);
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.sessionId, user.sessionId));
    return { ok: true };
  });

  app.post(
    '/api/push/test',
    { config: { rateLimit: { max: 10, timeWindow: 60_000 } } },
    async (req) => ({ devices: await notifier.test(requireUser(req).id) }),
  );

  /** From the service worker. The random id of the delivery is the proof. */
  app.post(
    '/api/push/delivered',
    { config: { rateLimit: { max: 300, timeWindow: 60_000 } } },
    async (req) => {
      const { id } = parse(idParam, req.body);
      await db
        .update(notificationDeliveries)
        .set({ status: 'delivered', deliveredAt: new Date() })
        .where(
          and(
            eq(notificationDeliveries.id, id),
            inArray(notificationDeliveries.status, ['sending', 'sent']),
          ),
        );
      return { ok: true };
    },
  );

  // --- Monitoring (plan 9.6). Shows the kind of a notification, never its content. ---

  app.get('/api/admin/push', async (req) => {
    requireAdmin(req);
    const [people, devices, log] = await Promise.all([
      db
        .select({ user: users, rank: ranks })
        .from(users)
        .leftJoin(ranks, eq(ranks.id, users.rankId))
        .where(eq(users.isActive, true))
        .orderBy(asc(users.sortOrder), asc(users.lastName), asc(users.firstName)),
      db
        .select({
          userId: sessions.userId,
          label: sessions.deviceLabel,
          since: pushSubscriptions.createdAt,
        })
        .from(pushSubscriptions)
        .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
        .where(and(sql`${sessions.revokedAt} is null`, sql`${sessions.expiresAt} > now()`)),
      db
        .select({
          // Not the id: it is the secret with which devices confirm
          type: notifications.type,
          channel: notifications.channel,
          device: notificationDeliveries.device,
          status: notificationDeliveries.status,
          error: notificationDeliveries.error,
          at: notificationDeliveries.createdAt,
          deliveredAt: notificationDeliveries.deliveredAt,
          firstName: users.firstName,
          lastName: users.lastName,
        })
        .from(notificationDeliveries)
        .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
        .innerJoin(users, eq(users.id, notifications.userId))
        .orderBy(desc(notificationDeliveries.createdAt))
        .limit(200),
    ]);
    return {
      people: people.map((p) => ({
        ...personRef(p),
        devices: devices
          .filter((d) => d.userId === p.user.id)
          .map((d) => ({ label: d.label, since: d.since })),
      })),
      log,
    };
  });

  app.post('/api/admin/push/test/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    return { devices: await notifier.test(id) };
  });
}
