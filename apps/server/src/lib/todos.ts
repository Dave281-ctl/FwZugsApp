import { and, asc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { can, type Viewer } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { events, ranks, todos, users } from '../db/schema.js';
import { loadPersons, type Person } from './chats.js';
import { isVisible, loadEvents, personRef, seesKaderArea, type LoadedEvent } from './events.js';
import { getSetting } from './settings.js';

export type TodoRow = typeof todos.$inferSelect;

export const todosOn = async (ctx: Ctx) => (await getSetting(ctx.db, 'modules')).todos;

/** The Kader sees all ToDos of an event, everybody else only their own (plan 5.3). */
export const seesAllTodos = (viewer: Viewer, e: LoadedEvent) =>
  can(viewer, 'todos.manage') || seesKaderArea(viewer, e);

/** Only those who see the event: a ToDo must not reveal a hidden one. */
export async function assignablePersons(ctx: Ctx, e: LoadedEvent): Promise<Person[]> {
  return (await loadPersons(ctx.db)).filter((p) => isVisible(p, e));
}

export async function loadTodos(ctx: Ctx, where: SQL | undefined) {
  const rows = await ctx.db
    .select({ todo: todos, user: users, rank: ranks })
    .from(todos)
    .leftJoin(users, eq(users.id, todos.assigneeId))
    .leftJoin(ranks, eq(ranks.id, users.rankId))
    .where(where)
    .orderBy(asc(todos.createdAt));
  return rows.map(({ todo, user, rank }) => ({ todo, person: user && personRef({ user, rank }) }));
}

type LoadedTodo = Awaited<ReturnType<typeof loadTodos>>[number];

export const todoDto = (viewer: Viewer, { todo, person }: LoadedTodo) => ({
  id: todo.id,
  text: todo.text,
  assignee: person,
  dueDate: todo.dueDate,
  done: todo.doneAt !== null,
  canCheck: can(viewer, 'todos.manage') || todo.assigneeId === viewer.id,
});

export async function todosOfEvent(ctx: Ctx, viewer: Viewer, e: LoadedEvent) {
  if (!(await todosOn(ctx))) return null;
  const all = seesAllTodos(viewer, e);
  const list = await loadTodos(
    ctx,
    and(eq(todos.eventId, e.event.id), all ? undefined : eq(todos.assigneeId, viewer.id)),
  );
  return { canManage: can(viewer, 'todos.manage'), list: list.map((x) => todoDto(viewer, x)) };
}

/** Open ToDos of this person, the most urgent first. Without a due date last. */
export async function openTodosOf(ctx: Ctx, viewer: Viewer) {
  if (!(await todosOn(ctx))) return [];
  const { db, config } = ctx;
  const rows = await db
    .select()
    .from(todos)
    .where(and(eq(todos.assigneeId, viewer.id), isNull(todos.doneAt)))
    .orderBy(asc(todos.dueDate), asc(todos.createdAt));
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((r) => r.eventId))];
  const loaded = await loadEvents(db, config.TZ, inArray(events.id, ids));
  return rows.flatMap((todo) => {
    const e = loaded.find((x) => x.event.id === todo.eventId);
    return e && isVisible(viewer, e) ? [{ todo, event: e.event }] : [];
  });
}
