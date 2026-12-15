import { and, asc, count, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, requireUser, type AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { attendanceEntries, ranks, users } from '../db/schema.js';
import { hasAttendance } from '../lib/attendance.js';
import { loadPersons } from '../lib/chats.js';
import { isVisible, participantOf, personRef, requireEvent } from '../lib/events.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import type { Live } from '../lib/live.js';

const idParam = z.object({ id: z.uuid() });
const round = z.enum(['start', 'end']);
const MAX_VISITORS = 100;

/** Attendance list (plan 8.2). Several people can tick at the same time. */
export function registerAttendanceRoutes(app: FastifyInstance, ctx: Ctx, live: Live) {
  const { db } = ctx;

  async function requireList(viewer: AuthUser, id: string) {
    const e = await requireEvent(ctx, viewer, id);
    if (!(await hasAttendance(ctx, viewer, e))) throw new HttpError(404, 'Nicht gefunden');
    return e;
  }

  async function changed(e: Awaited<ReturnType<typeof requireEvent>>) {
    const viewers = (await loadPersons(db)).filter(
      (p) => can(p, 'attendance.manage') && isVisible(p, e),
    );
    live.toUsers(
      viewers.map((p) => p.id),
      { type: 'attendance', eventId: e.event.id },
    );
  }

  app.get('/api/events/:id/attendance', async (req) => {
    const { id } = parse(idParam, req.params);
    const e = await requireList(requireUser(req), id);
    const entries = await db
      .select({ entry: attendanceEntries, user: users, rank: ranks })
      .from(attendanceEntries)
      .leftJoin(users, eq(users.id, attendanceEntries.userId))
      .leftJoin(ranks, eq(ranks.id, users.rankId))
      .where(eq(attendanceEntries.eventId, id))
      .orderBy(asc(attendanceEntries.createdAt));
    // Whoever was ticked stays on the list, even if no longer invited
    const extra = entries.flatMap(({ user, rank }) =>
      user && !participantOf(e, user.id) ? [{ user, rank, status: 'offen' as const }] : [],
    );
    return {
      title: e.event.title,
      people: [...e.participants, ...extra].map((p) => {
        const entry = entries.find((x) => x.entry.userId === p.user.id)?.entry;
        return {
          ...personRef(p),
          group: p.user.group,
          declined: p.status === 'abgemeldet',
          start: entry?.atStart ?? false,
          end: entry?.atEnd ?? false,
        };
      }),
      visitors: entries
        .filter(({ entry }) => entry.visitor !== null)
        .map(({ entry }) => ({
          id: entry.id,
          name: entry.visitor,
          start: entry.atStart,
          end: entry.atEnd,
        })),
    };
  });

  const mark = z.object({ round, present: z.boolean() });
  const columns = (b: z.infer<typeof mark>) =>
    b.round === 'start' ? { atStart: b.present } : { atEnd: b.present };

  app.put('/api/events/:id/attendance/people/:userId', async (req) => {
    const { id, userId } = parse(idParam.extend({ userId: z.uuid() }), req.params);
    const set = columns(parse(mark, req.body));
    const e = await requireList(requireUser(req), id);
    if (participantOf(e, userId)) {
      // Only this round: somebody else may be ticking the other one
      await db
        .insert(attendanceEntries)
        .values({ eventId: id, userId, ...set })
        .onConflictDoUpdate({
          target: [attendanceEntries.eventId, attendanceEntries.userId],
          set,
        });
    } else {
      const rows = await db
        .update(attendanceEntries)
        .set(set)
        .where(and(eq(attendanceEntries.eventId, id), eq(attendanceEntries.userId, userId)))
        .returning({ id: attendanceEntries.id });
      if (rows.length === 0) throw new HttpError(404, 'Person nicht auf der Liste');
    }
    await changed(e);
    return { ok: true };
  });

  app.post('/api/events/:id/attendance/visitors', async (req) => {
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ name: requiredText(80), round }), req.body);
    const e = await requireList(requireUser(req), id);
    const [n] = await db
      .select({ n: count() })
      .from(attendanceEntries)
      .where(and(eq(attendanceEntries.eventId, id), isNull(attendanceEntries.userId)));
    if ((n?.n ?? 0) >= MAX_VISITORS) throw new HttpError(400, 'Das sind zu viele Besucher.');
    await db.insert(attendanceEntries).values({
      eventId: id,
      visitor: body.name,
      ...columns({ round: body.round, present: true }),
    });
    await changed(e);
    return { ok: true };
  });

  const visitorParams = idParam.extend({ visitorId: z.uuid() });
  const isVisitor = (p: z.infer<typeof visitorParams>) =>
    and(
      eq(attendanceEntries.id, p.visitorId),
      eq(attendanceEntries.eventId, p.id),
      isNull(attendanceEntries.userId),
    );

  app.put('/api/events/:id/attendance/visitors/:visitorId', async (req) => {
    const params = parse(visitorParams, req.params);
    const set = columns(parse(mark, req.body));
    const e = await requireList(requireUser(req), params.id);
    await db.update(attendanceEntries).set(set).where(isVisitor(params));
    await changed(e);
    return { ok: true };
  });

  app.delete('/api/events/:id/attendance/visitors/:visitorId', async (req) => {
    const params = parse(visitorParams, req.params);
    const e = await requireList(requireUser(req), params.id);
    await db.delete(attendanceEntries).where(isVisitor(params));
    await changed(e);
    return { ok: true };
  });
}
