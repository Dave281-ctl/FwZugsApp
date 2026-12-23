import { asc, eq, inArray, type SQL } from 'drizzle-orm';
import { can, type AuthUser, type Viewer } from '../auth/session.js';
import type { Ctx } from '../context.js';
import type { Db } from '../db/client.js';
import {
  eventCategories,
  eventParticipants,
  events,
  ranks,
  users,
  type ParticipantStatus,
} from '../db/schema.js';
import { daysBetween, todayIn } from './dates.js';
import { HttpError } from './http.js';

export type EventRow = typeof events.$inferSelect;
export type CategoryRow = typeof eventCategories.$inferSelect;
type UserRow = typeof users.$inferSelect;
type RankRow = typeof ranks.$inferSelect;
type Override = typeof eventParticipants.$inferSelect;

export interface Participant {
  user: UserRow;
  rank: RankRow | null;
  status: ParticipantStatus;
  eventKader: boolean;
  responsible: boolean;
}

export interface LoadedEvent {
  event: EventRow;
  category: CategoryRow;
  overrides: Map<string, Override>;
  /** In the order defined by the admin. */
  participants: Participant[];
}

export type Urgency = 'wichtig' | 'dringend' | null;

/** Plan 5.2: events without a date become more prominent towards «relevant bis». */
export function urgencyOf(event: Pick<EventRow, 'date' | 'relevantUntil'>, today: string): Urgency {
  if (event.date || !event.relevantUntil) return null;
  const days = daysBetween(today, event.relevantUntil);
  if (days <= 3) return 'dringend';
  return days <= 7 ? 'wichtig' : null;
}

export const lastDay = (e: Pick<EventRow, 'date' | 'endDate'>) => e.endDate ?? e.date;

/** Loads events together with everyone who takes part. One zug is small, so this is cheap. */
export async function loadEvents(
  db: Db,
  timeZone: string,
  where: SQL | undefined,
): Promise<LoadedEvent[]> {
  const rows = await db
    .select({ event: events, category: eventCategories })
    .from(events)
    .innerJoin(eventCategories, eq(eventCategories.id, events.categoryId))
    .where(where);
  if (rows.length === 0) return [];

  const [people, overrideRows] = await Promise.all([
    db
      .select({ user: users, rank: ranks })
      .from(users)
      .leftJoin(ranks, eq(ranks.id, users.rankId))
      .where(eq(users.isActive, true))
      .orderBy(asc(users.sortOrder), asc(users.lastName), asc(users.firstName)),
    db
      .select()
      .from(eventParticipants)
      .where(
        inArray(
          eventParticipants.eventId,
          rows.map((r) => r.event.id),
        ),
      ),
  ]);

  return rows.map(({ event, category }) => {
    const overrides = new Map(
      overrideRows.filter((o) => o.eventId === event.id).map((o) => [o.userId, o]),
    );
    const participants = people
      .filter(({ user }) => takesPart(event, user, overrides.get(user.id), timeZone))
      .map(({ user, rank }) => {
        const o = overrides.get(user.id);
        return {
          user,
          rank,
          status: o?.status ?? ('offen' as const),
          eventKader: (o?.eventKader ?? false) && user.group === 'mannschaft',
          responsible: o?.responsible ?? false,
        };
      });
    return { event, category, overrides, participants };
  });
}

function takesPart(
  event: EventRow,
  user: UserRow,
  override: Override | undefined,
  timeZone: string,
): boolean {
  if (override?.inclusion === 'in') return true;
  if (override?.inclusion === 'out') return false;
  const invited = user.group === 'kader' ? event.inviteKader : event.inviteMannschaft;
  // Someone who joined later was not part of events that were already over
  const day = lastDay(event);
  return invited && (day === null || day >= todayIn(timeZone, user.createdAt));
}

export function participantOf(e: LoadedEvent, userId: string): Participant | undefined {
  return e.participants.find((p) => p.user.id === userId);
}

/** Kader areas: permission, or Termin-Kader of this event (plan 3.1). */
export function seesKaderArea(viewer: Viewer, e: LoadedEvent): boolean {
  return can(viewer, 'events.kaderArea') || (participantOf(e, viewer.id)?.eventKader ?? false);
}

/**
 * Kader sees all events. Others see events they take part in, created themselves,
 * or to which the whole Mannschaft is invited. Pure Kader events stay hidden.
 */
export function isVisible(viewer: Viewer, e: LoadedEvent): boolean {
  return (
    can(viewer, 'events.kaderArea') ||
    e.event.createdBy === viewer.id ||
    (viewer.group === 'mannschaft' ? e.event.inviteMannschaft : e.event.inviteKader) ||
    participantOf(e, viewer.id) !== undefined
  );
}

/** Invisible events answer like missing ones, so nobody learns that they exist. */
export async function requireEvent(ctx: Ctx, viewer: AuthUser, id: string): Promise<LoadedEvent> {
  const [e] = await loadEvents(ctx.db, ctx.config.TZ, eq(events.id, id));
  if (!e || !isVisible(viewer, e)) throw new HttpError(404, 'Termin nicht gefunden');
  return e;
}

/** Persons of the Mannschaft with the right to create events only edit their own ones. */
export function canEditEvent(viewer: AuthUser, event: Pick<EventRow, 'createdBy'>): boolean {
  if (!can(viewer, 'events.create')) return false;
  return viewer.isAdmin || viewer.group === 'kader' || event.createdBy === viewer.id;
}

export function categoryDto(c: CategoryRow) {
  return {
    id: c.id,
    name: c.name,
    official: c.official,
    color: c.color,
    icon: c.icon,
    iconUrl: c.iconFile ? `/api/category-icons/${c.id}?v=${c.iconFile.slice(0, 8)}` : null,
  };
}

const hhmm = (t: string | null) => t?.slice(0, 5) ?? null;

export function eventDto(viewer: AuthUser, e: LoadedEvent, today: string) {
  const { event } = e;
  const mine = participantOf(e, viewer.id);
  return {
    id: event.id,
    title: event.title,
    subtitle: event.subtitle,
    location: event.location,
    date: event.date,
    endDate: event.endDate,
    startTime: hhmm(event.startTime),
    endTime: hhmm(event.endTime),
    relevantFrom: event.relevantFrom,
    relevantUntil: event.relevantUntil,
    category: categoryDto(e.category),
    // «Wichtig»/«Dringend» asks the Kader to plan, so only they see it
    urgency: seesKaderArea(viewer, e) ? urgencyOf(event, today) : null,
    myStatus: mine?.status ?? null,
    canRespond: mine !== undefined && !isOver(event, today),
    kader: e.participants
      .filter((p) => p.user.group === 'kader')
      .map((p) => ({ ...personRef(p), away: p.status === 'abgemeldet' })),
    responsible: e.participants
      .filter((p) => p.responsible)
      .map((p) => ({ ...personRef(p), away: p.status === 'abgemeldet' })),
  };
}

export function isOver(event: Pick<EventRow, 'date' | 'endDate'>, today: string): boolean {
  const day = lastDay(event);
  return day !== null && day < today;
}

export function personRef(p: Pick<Participant, 'user' | 'rank'>) {
  return {
    id: p.user.id,
    firstName: p.user.firstName,
    lastName: p.user.lastName,
    avatarUrl: p.user.avatar ? `/api/avatars/${p.user.avatar}` : null,
    rankShort: p.rank?.short ?? null,
    hasLogin: p.user.hasLogin,
  };
}

const byDate = (a: EventRow, b: EventRow) =>
  (a.date ?? '').localeCompare(b.date ?? '') ||
  (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
  a.title.localeCompare(b.title, 'de');

/** Order of the event list (plan 5.2): today, without date (most urgent first), upcoming. */
export function sortForList(list: LoadedEvent[], today: string): LoadedEvent[] {
  const rank = ({ event: e }: LoadedEvent) => (e.date === null ? 1 : e.date <= today ? 0 : 2);
  return [...list].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.event.relevantUntil ?? '').localeCompare(b.event.relevantUntil ?? '') ||
      byDate(a.event, b.event),
  );
}

export const sortByDate = (list: LoadedEvent[]) =>
  [...list].sort((a, b) => byDate(a.event, b.event));
