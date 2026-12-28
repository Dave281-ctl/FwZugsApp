import { and, asc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { can, type Viewer } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { events, ranks, todos, users } from '../db/schema.js';
import {
  isVisible,
  loadEvents,
  participantOf,
  personRef,
  type EventRow,
  type LoadedEvent,
} from './events.js';
import { getSetting } from './settings.js';

export type TodoRow = typeof todos.$inferSelect;

export const todosOn = async (ctx: Ctx) => (await getSetting(ctx.db, 'modules')).todos;

/** Those who see the Kader areas; the Termin-Kader only at their event. */
const isKader = (viewer: Viewer, e: LoadedEvent | null) =>
  can(viewer, 'todos.manage') ||
  can(viewer, 'events.kaderArea') ||
  (e !== null && (participantOf(e, viewer.id)?.eventKader ?? false));

/**
 * The only place that decides who sees a ToDo (plan 20.3). Not even an admin sees private ones
 * of others. e: the event of the ToDo, also if this person does not see it.
 */
export function seesTodo(viewer: Viewer, todo: TodoRow, e: LoadedEvent | null): boolean {
  if (todo.createdBy === viewer.id) return true;
  if (todo.visibility === 'kader' && isKader(viewer, e)) return true;
  // Whoever no longer sees the event also loses the work for it
  return todo.assigneeId === viewer.id && (e === null || isVisible(viewer, e));
}

export const canEditTodo = (viewer: Viewer, todo: TodoRow) =>
  todo.createdBy === viewer.id || (todo.visibility === 'kader' && can(viewer, 'todos.manage'));

export const canCheckTodo = (viewer: Viewer, todo: TodoRow) =>
  canEditTodo(viewer, todo) || todo.assigneeId === viewer.id;

/** ToDos this person sees, the most urgent first, without a due date last. */
export async function loadTodos(ctx: Ctx, viewer: Viewer, where: SQL | undefined) {
  const creators = alias(users, 'creators');
  const creatorRanks = alias(ranks, 'creator_ranks');
  const rows = await ctx.db
    .select({
      todo: todos,
      user: users,
      rank: ranks,
      creator: creators,
      creatorRank: creatorRanks,
    })
    .from(todos)
    .leftJoin(users, eq(users.id, todos.assigneeId))
    .leftJoin(ranks, eq(ranks.id, users.rankId))
    .leftJoin(creators, eq(creators.id, todos.createdBy))
    .leftJoin(creatorRanks, eq(creatorRanks.id, creators.rankId))
    .where(where)
    .orderBy(asc(todos.dueDate), asc(todos.createdAt));
  const ids = [...new Set(rows.flatMap((r) => r.todo.eventId ?? []))];
  const loaded =
    ids.length > 0 ? await loadEvents(ctx.db, ctx.config.TZ, inArray(events.id, ids)) : [];
  return rows.flatMap((r) => {
    const e = loaded.find((x) => x.event.id === r.todo.eventId) ?? null;
    if (!seesTodo(viewer, r.todo, e)) return [];
    return [
      {
        todo: r.todo,
        assignee: r.user && personRef({ user: r.user, rank: r.rank }),
        creator: r.creator && personRef({ user: r.creator, rank: r.creatorRank }),
        /** Only if this person sees the event as well. */
        event: e && isVisible(viewer, e) ? e : null,
      },
    ];
  });
}

type LoadedTodo = Awaited<ReturnType<typeof loadTodos>>[number];

const eventKaderOf = (e: LoadedEvent) =>
  e.participants.filter((p) => p.eventKader).map((p) => personRef(p));

export const todoDto = (viewer: Viewer, { todo, assignee, creator, event }: LoadedTodo) => ({
  id: todo.id,
  text: todo.text,
  assignee,
  creator,
  dueDate: todo.dueDate,
  done: todo.doneAt !== null,
  visibility: todo.visibility,
  event: event && { id: event.event.id, title: event.event.title, date: event.event.date },
  /** Termin-Kader: they see it too, so the app has to say so. Only the Kader learns their names. */
  helpers:
    event && todo.visibility === 'kader' && isKader(viewer, event) ? eventKaderOf(event) : [],
  canEdit: canEditTodo(viewer, todo),
  canCheck: canCheckTodo(viewer, todo),
});

export async function todosOfEvent(ctx: Ctx, viewer: Viewer, eventId: string) {
  if (!(await todosOn(ctx))) return null;
  return (await loadTodos(ctx, viewer, eq(todos.eventId, eventId))).map((x) => todoDto(viewer, x));
}

/** Everything that may concern this person; loadTodos decides what they really see. */
export const possibleTodos = (viewer: Viewer) =>
  or(
    eq(todos.assigneeId, viewer.id),
    eq(todos.createdBy, viewer.id),
    eq(todos.visibility, 'kader'),
  );

/** Open ToDos of this person, the most urgent first. Without a due date last. */
export async function openTodosOf(
  ctx: Ctx,
  viewer: Viewer,
): Promise<{ todo: TodoRow; event: EventRow | null }[]> {
  if (!(await todosOn(ctx))) return [];
  const mine = and(eq(todos.assigneeId, viewer.id), isNull(todos.doneAt));
  return (await loadTodos(ctx, viewer, mine)).map(({ todo, event }) => ({
    todo,
    event: event?.event ?? null,
  }));
}

/** For the form: events of the present and the future, and who would see a ToDo there. */
export function linkableEvents(viewer: Viewer, list: LoadedEvent[], people: Viewer[]) {
  return list.map((e) => ({
    id: e.event.id,
    title: e.event.title,
    date: e.event.date,
    personal: e.event.personal,
    helpers: isKader(viewer, e) ? eventKaderOf(e) : [],
    visibleTo: people.filter((p) => isVisible(p, e)).map((p) => p.id),
  }));
}
