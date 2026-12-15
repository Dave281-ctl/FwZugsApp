import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../auth/session.js';
import { publicUrl, type Ctx } from '../context.js';
import { events, users, userSettings } from '../db/schema.js';
import { hmac, safeEqual } from '../lib/crypto.js';
import { addDays, todayIn } from '../lib/dates.js';
import { loadEvents, participantOf, sortByDate } from '../lib/events.js';
import { HttpError, parse } from '../lib/http.js';
import { buildCalendar } from '../lib/ical.js';
import { openTodosOf } from '../lib/todos.js';
import { loadPersons } from '../lib/chats.js';
import { getSetting } from '../lib/settings.js';

/**
 * Plan 5.4: personal, secret subscription link. The secret is derived from
 * APP_SECRET and a version number; a new version makes the old link invalid.
 */
export function registerIcalRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const secretOf = (userId: string, version: number) =>
    hmac(config.APP_SECRET, `ical:${userId}:${version}`);

  async function state(req: FastifyRequest, userId: string) {
    const [s] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
    const enabled = s?.icalEnabled ?? false;
    return {
      enabled,
      url: enabled
        ? `${publicUrl(ctx, req)}/ical/${userId}/${secretOf(userId, s?.icalVersion ?? 0)}.ics`
        : null,
      events: s?.icalEvents ?? 'unofficial',
      todos: s?.icalTodos ?? true,
    };
  }

  app.get('/api/me/ical', async (req) => state(req, requireUser(req).id));

  app.put('/api/me/ical', async (req) => {
    const user = requireUser(req);
    const body = parse(
      z.object({ events: z.enum(['none', 'unofficial', 'all']), todos: z.boolean() }),
      req.body,
    );
    const set = { icalEvents: body.events, icalTodos: body.todos, updatedAt: new Date() };
    await db
      .insert(userSettings)
      .values({ userId: user.id, theme: await defaultTheme(), ...set })
      .onConflictDoUpdate({ target: userSettings.userId, set });
    return state(req, user.id);
  });

  /** Creates the link, or a new one that replaces the old. */
  app.post('/api/me/ical/link', async (req) => {
    const user = requireUser(req);
    await db
      .insert(userSettings)
      .values({ userId: user.id, theme: await defaultTheme(), icalEnabled: true, icalVersion: 1 })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { icalEnabled: true, icalVersion: sql`${userSettings.icalVersion} + 1` },
      });
    return state(req, user.id);
  });

  app.delete('/api/me/ical/link', async (req) => {
    const user = requireUser(req);
    await db
      .update(userSettings)
      .set({ icalEnabled: false })
      .where(eq(userSettings.userId, user.id));
    return state(req, user.id);
  });

  const defaultTheme = async () => (await getSetting(db, 'userDefaults')).theme;

  // --- Read by calendar apps, without login ---

  app.get(
    '/ical/:userId/:file',
    { config: { rateLimit: { max: 60, timeWindow: 15 * 60 * 1000 } } },
    async (req, reply) => {
      const notFound = () => new HttpError(404, 'Kalender nicht gefunden');
      const params = z
        .object({ userId: z.uuid(), file: z.string().regex(/^[0-9a-f]{64}\.ics$/) })
        .safeParse(req.params);
      if (!params.success) throw notFound();
      const { userId, file } = params.data;

      const [row] = await db
        .select({ settings: userSettings })
        .from(userSettings)
        .innerJoin(users, eq(users.id, userSettings.userId))
        .where(and(eq(userSettings.userId, userId), eq(users.isActive, true)));
      const s = row?.settings;
      if (!s?.icalEnabled || !safeEqual(file.slice(0, 64), secretOf(userId, s.icalVersion))) {
        throw notFound();
      }

      const since = addDays(todayIn(config.TZ), -90);
      const list =
        s.icalEvents === 'none'
          ? []
          : (
              await loadEvents(
                db,
                config.TZ,
                and(
                  isNotNull(events.date),
                  sql`coalesce(${events.endDate}, ${events.date}) >= ${since}`,
                ),
              )
            ).filter((e) => {
              const me = participantOf(e, userId);
              if (!me || me.status === 'abgemeldet') return false;
              return s.icalEvents === 'all' || !e.category.official;
            });

      const me = s.icalTodos ? (await loadPersons(db)).find((p) => p.id === userId) : undefined;
      const todos = me ? await openTodosOf(ctx, me) : [];

      const { appName } = await getSetting(db, 'branding');
      return reply
        .type('text/calendar; charset=utf-8')
        .header('Cache-Control', 'private, no-cache')
        .send(
          buildCalendar(
            appName,
            sortByDate(list),
            { timeZone: config.TZ, baseUrl: publicUrl(ctx, req) },
            todos,
          ),
        );
    },
  );
}
