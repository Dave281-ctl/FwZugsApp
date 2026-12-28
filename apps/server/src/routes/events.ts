import { and, eq, gte, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, requirePermission, requireUser, type AuthUser } from '../auth/session.js';
import { audit, type Ctx } from '../context.js';
import { eventCategories, eventParticipants, events, todos, users } from '../db/schema.js';
import { addDays, isRealDate, nextBirthday, todayIn } from '../lib/dates.js';
import {
  canEditEvent,
  eventDto,
  isOver,
  isVisible,
  loadEvents,
  managesKaderArea,
  participantOf,
  personRef,
  requireEvent,
  seesKaderArea,
  seesKaderPeople,
  sortByDate,
  sortForList,
} from '../lib/events.js';
import {
  documentFilesOf,
  firstPlanningStatus,
  kaderPlanning,
  removeDocuments,
  teamPdfOf,
} from '../lib/documents.js';
import { countVisitors, hasAttendance } from '../lib/attendance.js';
import { openTodosOf, todosOfEvent } from '../lib/todos.js';
import { filesOfEvent, removeFiles } from '../lib/files.js';
import type { Notifier } from '../lib/notifier.js';
import { HttpError, optionalText, parse, requiredText } from '../lib/http.js';
import { getSetting } from '../lib/settings.js';

const idParam = z.object({ id: z.uuid() });
const day = z.string().refine(isRealDate, 'kein gültiges Datum');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Zeit im Format HH:MM');
const idList = z.array(z.uuid()).max(500).default([]);

const eventBody = z
  .object({
    categoryId: z.uuid(),
    title: requiredText(120),
    subtitle: optionalText(200).default(null),
    location: optionalText(200).default(null),
    date: day.nullable(),
    endDate: day.nullable().default(null),
    startTime: clock.nullable().default(null),
    endTime: clock.nullable().default(null),
    relevantFrom: day.nullable().default(null),
    relevantUntil: day.nullable().default(null),
    inviteKader: z.boolean(),
    inviteMannschaft: z.boolean(),
    /** Single persons in addition to, or left out of, the invited groups. */
    include: idList,
    exclude: idList,
    eventKader: idList,
    /** Optional: one or more persons responsible for the event (must be invited). */
    responsible: idList,
  })
  .superRefine((e, c) => {
    const issue = (path: string, message: string) =>
      c.addIssue({ code: 'custom', path: [path], message });
    if (e.date) {
      if (e.endDate && e.endDate < e.date) issue('endDate', 'liegt vor dem Beginn');
      if (e.endTime && !e.startTime) issue('startTime', 'fehlt');
    } else {
      if (!e.relevantFrom) issue('relevantFrom', 'fehlt');
      if (!e.relevantUntil) issue('relevantUntil', 'fehlt');
      if (e.relevantFrom && e.relevantUntil && e.relevantUntil < e.relevantFrom) {
        issue('relevantUntil', 'liegt vor «relevant ab»');
      }
    }
  });

/** Personal events (plan 20.4): short, and always with a date. */
const personalBody = z
  .object({
    title: requiredText(120),
    location: optionalText(200).default(null),
    date: day,
    startTime: clock.nullable().default(null),
    endTime: clock.nullable().default(null),
    inviteMannschaft: z.boolean().default(false),
    include: idList,
    exclude: idList,
  })
  .superRefine((e, c) => {
    if (e.endTime && !e.startTime) {
      c.addIssue({ code: 'custom', path: ['startTime'], message: 'fehlt' });
    }
  });

type EventBody = Omit<z.infer<typeof eventBody>, 'categoryId'> & { categoryId: string | null };

/** The creator always takes part, whoever else is invited. */
function fromPersonal(viewer: AuthUser, body: z.infer<typeof personalBody>): EventBody {
  return {
    ...body,
    categoryId: null,
    subtitle: null,
    endDate: null,
    relevantFrom: null,
    relevantUntil: null,
    inviteKader: false,
    include: [...new Set([...body.include, viewer.id])],
    exclude: body.exclude.filter((id) => id !== viewer.id),
    eventKader: [],
    responsible: [],
  };
}

export function registerEventRoutes(app: FastifyInstance, ctx: Ctx, notifier: Notifier) {
  const { db, config } = ctx;
  const today = () => todayIn(config.TZ);

  /** Birthdays of the next two weeks, for those who may see them (plan: Kader). */
  async function birthdays(today: string) {
    const { days } = await getSetting(db, 'birthdays');
    const until = addDays(today, days - 1);
    const rows = await db
      .select()
      .from(users)
      .where(and(eq(users.isActive, true), isNotNull(users.birthDate)));
    return rows
      .flatMap((u) => {
        const date = nextBirthday(u.birthDate!, today);
        if (date > until) return [];
        return [
          {
            id: u.id,
            firstName: u.firstName,
            lastName: u.lastName,
            avatarUrl: u.avatar ? `/api/avatars/${u.avatar}` : null,
            date,
            age: Number(date.slice(0, 4)) - Number(u.birthDate!.slice(0, 4)),
          },
        ];
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  app.get('/api/events/mine', async (req) => {
    const viewer = requireUser(req);
    const { past } = parse(z.object({ past: z.enum(['0', '1']).default('0') }), req.query);
    const t = today();
    const lastDaySql = sql`coalesce(${events.endDate}, ${events.date})`;
    const where =
      past === '1'
        ? and(isNotNull(events.date), sql`${lastDaySql} < ${t}`)
        : or(
            sql`${lastDaySql} >= ${t}`,
            and(isNull(events.date), lte(events.relevantFrom, t), gte(events.relevantUntil, t)),
          );
    const mine = (await loadEvents(db, config.TZ, where)).filter((e) =>
      participantOf(e, viewer.id),
    );
    const sorted = past === '1' ? sortByDate(mine).reverse().slice(0, 100) : sortForList(mine, t);
    return {
      today: t,
      birthdays: past === '1' || !can(viewer, 'people.birthdays') ? [] : await birthdays(t),
      events: sorted.map((e) => eventDto(viewer, e, t)),
      // Only with a due date (plan 8.1); overdue ones stay until they are done
      todos:
        past === '1'
          ? []
          : (await openTodosOf(ctx, viewer)).flatMap(({ todo, event }) =>
              todo.dueDate
                ? [
                    {
                      id: todo.id,
                      text: todo.text,
                      dueDate: todo.dueDate,
                      eventId: event?.id ?? null,
                      eventTitle: event?.title ?? null,
                    },
                  ]
                : [],
            ),
    };
  });

  app.get('/api/events', async (req) => {
    const viewer = requireUser(req);
    const { from, to } = parse(z.object({ from: day, to: day }), req.query);
    const t = today();
    const list = await loadEvents(
      db,
      config.TZ,
      or(
        and(lte(events.date, to), sql`coalesce(${events.endDate}, ${events.date}) >= ${from}`),
        and(isNull(events.date), gte(events.relevantUntil, t)),
      ),
    );
    const visible = list.filter((e) => isVisible(viewer, e));
    return {
      today: t,
      events: sortByDate(visible.filter((e) => e.event.date)).map((e) => eventDto(viewer, e, t)),
      undated: sortForList(
        visible.filter((e) => !e.event.date),
        t,
      ).map((e) => eventDto(viewer, e, t)),
    };
  });

  app.get('/api/events/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const e = await requireEvent(ctx, viewer, id);
    const kaderArea = seesKaderArea(viewer, e);
    const canEdit = canEditEvent(viewer, e.event);
    const manages = managesKaderArea(viewer, e);
    const kaderPeople = seesKaderPeople(viewer, e);
    const people = e.participants.filter((p) => kaderPeople || p.user.group === 'mannschaft');
    return {
      ...eventDto(viewer, e, today()),
      canEdit,
      teamPdf: await teamPdfOf(ctx, id),
      canEditTeamPdf: !e.event.personal && (canEdit || manages),
      todos: await todosOfEvent(ctx, viewer, id),
      attendance: await hasAttendance(ctx, viewer, e),
      visitors: e.event.personal ? null : await countVisitors(ctx, id),
      participants: people.map((p) => ({
        ...personRef(p),
        group: p.user.group,
        status: p.status,
        responsible: kaderPeople && p.responsible,
        canSet: !isOver(e.event, today()) && !e.event.personal && mayRespondFor(viewer, p.user),
        ...(kaderArea || canEdit ? { eventKader: p.eventKader } : {}),
      })),
      // The Mannschaft gets no hint that there is a Kader area
      ...(kaderArea
        ? {
            kaderArea: {
              notes: e.event.kaderNotes,
              canEdit: manages,
              ...(await kaderPlanning(ctx, e.event)),
            },
          }
        : {}),
      ...(canEdit
        ? {
            invite: {
              inviteKader: e.event.inviteKader,
              inviteMannschaft: e.event.inviteMannschaft,
              include: [...e.overrides.values()]
                .filter((o) => o.inclusion === 'in')
                .map((o) => o.userId),
              exclude: [...e.overrides.values()]
                .filter((o) => o.inclusion === 'out')
                .map((o) => o.userId),
              eventKader: e.participants.filter((p) => p.eventKader).map((p) => p.user.id),
              responsible: e.participants.filter((p) => p.responsible).map((p) => p.user.id),
            },
          }
        : {}),
    };
  });

  app.post('/api/events', async (req) => {
    const viewer = requirePermission(req, 'events.create');
    return create(viewer, parse(eventBody, req.body));
  });

  /** A basic right: everybody may create personal events and invite others. */
  app.post('/api/events/personal', async (req) => {
    const viewer = requireUser(req);
    return create(viewer, fromPersonal(viewer, parse(personalBody, req.body)));
  });

  async function create(viewer: AuthUser, body: EventBody) {
    await checkReferences(body);
    const personal = body.categoryId === null;
    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(events)
        .values({
          ...columns(body),
          createdBy: viewer.id,
          personal,
          planningStatusId: personal ? null : await firstPlanningStatus(tx),
        })
        .returning({ id: events.id });
      if (!row) throw new Error('Termin nicht gespeichert');
      const people = participantRows(row.id, body);
      if (people.length > 0) {
        await tx.insert(eventParticipants).values(
          // Whoever plans something for themselves comes
          people.map((p) => ({
            ...p,
            status: personal && p.userId === viewer.id ? ('dabei' as const) : ('offen' as const),
          })),
        );
      }
      return row.id;
    });
    await notifier.eventSaved(viewer.id, id, null);
    return { id };
  }

  app.put('/api/events/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const e = await requireEvent(ctx, viewer, id);
    if (!canEditEvent(viewer, e.event)) {
      throw new HttpError(403, 'Du kannst nur deine eigenen Termine bearbeiten.');
    }
    // It stays what it is: a personal event never turns into one of the Zug, nor the other way
    const body = e.event.personal
      ? fromPersonal(viewer, parse(personalBody, req.body))
      : parse(eventBody, req.body);
    await checkReferences(body);
    await db.transaction(async (tx) => {
      await tx
        .update(events)
        .set({ ...columns(body), updatedAt: new Date() })
        .where(eq(events.id, id));
      // Reset the invitation, but keep everybody's answer
      await tx
        .update(eventParticipants)
        .set({ inclusion: 'group', eventKader: false, responsible: false })
        .where(eq(eventParticipants.eventId, id));
      for (const row of participantRows(id, body)) {
        await tx
          .insert(eventParticipants)
          .values(row)
          .onConflictDoUpdate({
            target: [eventParticipants.eventId, eventParticipants.userId],
            set: {
              inclusion: row.inclusion,
              eventKader: row.eventKader,
              responsible: row.responsible,
            },
          });
      }
    });
    await notifier.eventSaved(viewer.id, id, e);
    return { ok: true };
  });

  app.delete('/api/events/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const e = await requireEvent(ctx, viewer, id);
    if (!canEditEvent(viewer, e.event)) {
      throw new HttpError(403, 'Du kannst nur deine eigenen Termine löschen.');
    }
    const files = await filesOfEvent(db, id);
    const documents = await documentFilesOf(db, id);
    // Open ToDos stay without the event (plan 20.3)
    await db.delete(todos).where(and(eq(todos.eventId, id), isNotNull(todos.doneAt)));
    await db.delete(events).where(eq(events.id, id));
    await notifier.eventDeleted(viewer.id, e);
    await removeFiles(config, files);
    await removeDocuments(config, documents);
    await audit(ctx, req, {
      action: 'event.delete',
      // Admins read this log
      data: e.event.personal ? { personal: true } : { title: e.event.title, date: e.event.date },
    });
    return { ok: true };
  });

  app.put('/api/events/:id/status', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { status } = parse(
      z.object({ status: z.enum(['offen', 'dabei', 'abgemeldet']) }),
      req.body,
    );
    const e = await requireEvent(ctx, viewer, id);
    if (!participantOf(e, viewer.id)) {
      throw new HttpError(403, 'Du bist zu diesem Termin nicht eingeladen.');
    }
    if (isOver(e.event, today())) throw new HttpError(400, 'Dieser Termin ist schon vorbei.');
    await db
      .insert(eventParticipants)
      .values({ eventId: id, userId: viewer.id, status })
      .onConflictDoUpdate({
        target: [eventParticipants.eventId, eventParticipants.userId],
        set: { status, updatedAt: new Date() },
      });
    return { ok: true };
  });

  /** Kader for the Mannschaft, the admin for everyone; the own answer goes the usual way. */
  function mayRespondFor(viewer: AuthUser, user: { id: string; group: string; isAdmin: boolean }) {
    if (viewer.id === user.id) return false;
    if (viewer.isAdmin) return true;
    return can(viewer, 'events.respondFor') && user.group === 'mannschaft' && !user.isAdmin;
  }

  app.put('/api/events/:id/participants/:userId/status', async (req) => {
    const viewer = requireUser(req);
    const { id, userId } = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const { status } = parse(
      z.object({ status: z.enum(['offen', 'dabei', 'abgemeldet']) }),
      req.body,
    );
    const e = await requireEvent(ctx, viewer, id);
    const p = participantOf(e, userId);
    if (!p) throw new HttpError(404, 'Diese Person ist zu diesem Termin nicht eingeladen.');
    if (e.event.personal || !mayRespondFor(viewer, p.user)) {
      throw new HttpError(403, 'Die Teilnahme dieser Person kannst du nicht setzen.');
    }
    if (isOver(e.event, today())) throw new HttpError(400, 'Dieser Termin ist schon vorbei.');
    await db
      .insert(eventParticipants)
      .values({ eventId: id, userId, status })
      .onConflictDoUpdate({
        target: [eventParticipants.eventId, eventParticipants.userId],
        set: { status, updatedAt: new Date() },
      });
    await audit(ctx, req, {
      action: 'event.respondFor',
      targetUserId: userId,
      data: { event: e.event.title, status },
    });
    return { ok: true };
  });

  app.put('/api/events/:id/kader-notes', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const e = await requireEvent(ctx, viewer, id);
    if (!managesKaderArea(viewer, e)) throw new HttpError(404, 'Nicht gefunden');
    const { text } = parse(z.object({ text: optionalText(10_000) }), req.body);
    await db.update(events).set({ kaderNotes: text }).where(eq(events.id, id));
    return { ok: true };
  });

  async function checkReferences(body: EventBody) {
    if (body.categoryId) {
      const [category] = await db
        .select({ id: eventCategories.id })
        .from(eventCategories)
        .where(eq(eventCategories.id, body.categoryId));
      if (!category) throw new HttpError(400, 'Unbekannte Kategorie');
    }
    const known = new Set((await db.select({ id: users.id }).from(users)).map((u) => u.id));
    const ids = [...body.include, ...body.exclude, ...body.eventKader, ...body.responsible];
    if (ids.some((id) => !known.has(id))) {
      throw new HttpError(400, 'Unbekannte Person');
    }
  }
}

function columns(b: EventBody) {
  const dated = b.date !== null;
  return {
    categoryId: b.categoryId,
    title: b.title,
    subtitle: b.subtitle,
    location: b.location,
    date: b.date,
    endDate: dated && b.endDate !== b.date ? b.endDate : null,
    startTime: dated ? b.startTime : null,
    endTime: dated ? b.endTime : null,
    relevantFrom: dated ? null : b.relevantFrom,
    relevantUntil: dated ? null : b.relevantUntil,
    inviteKader: b.inviteKader,
    inviteMannschaft: b.inviteMannschaft,
  };
}

function participantRows(eventId: string, b: EventBody) {
  const excluded = new Set(b.exclude);
  const included = new Set(b.include.filter((id) => !excluded.has(id)));
  const kader = new Set(b.eventKader);
  // Who is left out cannot be responsible
  const responsible = new Set(b.responsible.filter((id) => !excluded.has(id)));
  return [...new Set([...excluded, ...included, ...kader, ...responsible])].map((userId) => ({
    eventId,
    userId,
    inclusion: excluded.has(userId)
      ? ('out' as const)
      : included.has(userId)
        ? ('in' as const)
        : ('group' as const),
    eventKader: kader.has(userId),
    responsible: responsible.has(userId),
  }));
}
