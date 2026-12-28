import { and, count, eq, gte, isNull, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, requireUser, type AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { events, todos } from '../db/schema.js';
import { loadPersons } from '../lib/chats.js';
import { addDays, isRealDate, todayIn } from '../lib/dates.js';
import { isVisible, loadEvents, personRef, requireEvent, sortForList } from '../lib/events.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import type { Notifier } from '../lib/notifier.js';
import {
  canCheckTodo,
  canEditTodo,
  linkableEvents,
  loadTodos,
  possibleTodos,
  todoDto,
  todosOn,
  type TodoRow,
} from '../lib/todos.js';

const idParam = z.object({ id: z.uuid() });
const MAX_OPEN = 500;
/** Done ones stay in the overview for a while. */
const DONE_DAYS = 14;
/** Past events a ToDo can still be linked to. */
const PAST_DAYS = 30;

const todoBody = z.object({
  text: requiredText(300),
  assigneeId: z.uuid().nullable().default(null),
  dueDate: z.string().refine(isRealDate, 'kein gültiges Datum').nullable().default(null),
  eventId: z.uuid().nullable().default(null),
  visibility: z.enum(['privat', 'kader']).default('privat'),
});

/** ToDos with or without an event (plan 8.1, 20.3). */
export function registerTodoRoutes(app: FastifyInstance, ctx: Ctx, notifier: Notifier) {
  const { db, config } = ctx;

  async function requireModule() {
    if (!(await todosOn(ctx))) throw new HttpError(404, 'Nicht gefunden');
  }

  /** ToDos somebody does not see answer like missing ones. */
  async function requireTodo(viewer: AuthUser, id: string) {
    await requireModule();
    const [found] = await loadTodos(ctx, viewer, eq(todos.id, id));
    if (!found) throw new HttpError(404, 'ToDo nicht gefunden');
    return found;
  }

  /** Checks a new or changed ToDo and returns what to store. */
  async function checked(viewer: AuthUser, body: z.infer<typeof todoBody>, before?: TodoRow) {
    if (
      body.visibility === 'kader' &&
      before?.visibility !== 'kader' &&
      !can(viewer, 'todos.manage')
    ) {
      throw new HttpError(403, 'ToDos fürs Kader kannst du nicht erstellen.');
    }
    if (before && before.visibility !== body.visibility && before.createdBy !== viewer.id) {
      throw new HttpError(403, 'Wer das ToDo sieht, kann nur ändern, wer es erstellt hat.');
    }
    // A private ToDo for nobody would be on nobody's list
    const assigneeId = body.assigneeId ?? (body.visibility === 'privat' ? viewer.id : null);
    if (
      assigneeId &&
      assigneeId !== viewer.id &&
      assigneeId !== before?.assigneeId &&
      !can(viewer, 'todos.assign')
    ) {
      throw new HttpError(403, 'Du kannst ToDos nur dir selbst zuweisen.');
    }
    const changed =
      assigneeId !== before?.assigneeId ||
      body.eventId !== before?.eventId ||
      body.visibility !== before?.visibility;
    const e = body.eventId && changed ? await requireEvent(ctx, viewer, body.eventId) : null;
    if (e?.event.personal && body.visibility === 'kader') {
      throw new HttpError(400, 'Zu einem persönlichen Termin passt nur ein privates ToDo.');
    }
    if (assigneeId && changed) {
      const person = (await loadPersons(db)).find((p) => p.id === assigneeId);
      if (!person) throw new HttpError(400, 'Unbekannte Person');
      if (e && !isVisible(person, e)) {
        throw new HttpError(400, 'Diese Person sieht den Termin nicht.');
      }
    }
    return { ...body, assigneeId };
  }

  app.get('/api/todos', async (req) => {
    const viewer = requireUser(req);
    await requireModule();
    const since = new Date(Date.now() - DONE_DAYS * 86_400_000);
    const recent = or(isNull(todos.doneAt), gte(todos.doneAt, since));
    const list = await loadTodos(ctx, viewer, and(possibleTodos(viewer), recent));
    return list.map((x) => todoDto(viewer, x));
  });

  /** Persons and events for the form. */
  app.get('/api/todos/options', async (req) => {
    const viewer = requireUser(req);
    await requireModule();
    const today = todayIn(config.TZ);
    const people = await loadPersons(db);
    const list = await loadEvents(
      db,
      config.TZ,
      or(
        sql`coalesce(${events.endDate}, ${events.date}) >= ${addDays(today, -PAST_DAYS)}`,
        and(isNull(events.date), gte(events.relevantUntil, today)),
      ),
    );
    const visible = sortForList(
      list.filter((e) => isVisible(viewer, e)),
      today,
    );
    const assignable = can(viewer, 'todos.assign')
      ? people
      : people.filter((p) => p.id === viewer.id);
    return {
      people: assignable.map(personRef),
      events: linkableEvents(viewer, visible, assignable),
    };
  });

  app.post('/api/todos', async (req) => {
    const viewer = requireUser(req);
    const body = parse(todoBody, req.body);
    await requireModule();
    const values = await checked(viewer, body);
    const [n] = await db
      .select({ n: count() })
      .from(todos)
      .where(and(eq(todos.createdBy, viewer.id), isNull(todos.doneAt)));
    if ((n?.n ?? 0) >= MAX_OPEN) throw new HttpError(400, 'Das sind zu viele offene ToDos.');
    const [row] = await db
      .insert(todos)
      .values({ ...values, createdBy: viewer.id })
      .returning();
    if (!row) throw new Error('ToDo nicht gespeichert');
    await notifier.todoAssigned(viewer.id, row);
    return { id: row.id };
  });

  app.put('/api/todos/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const body = parse(todoBody, req.body);
    const { todo } = await requireTodo(viewer, id);
    if (!canEditTodo(viewer, todo)) {
      throw new HttpError(403, 'Dieses ToDo kannst du nur abhaken.');
    }
    const values = await checked(viewer, body, todo);
    const [row] = await db
      .update(todos)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(todos.id, id))
      .returning();
    if (row && row.assigneeId !== todo.assigneeId) await notifier.todoAssigned(viewer.id, row);
    return { ok: true };
  });

  app.put('/api/todos/:id/done', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { done } = parse(z.object({ done: z.boolean() }), req.body);
    const { todo } = await requireTodo(viewer, id);
    if (!canCheckTodo(viewer, todo)) throw new HttpError(404, 'ToDo nicht gefunden');
    await db
      .update(todos)
      .set({
        doneAt: done ? new Date() : null,
        doneBy: done ? viewer.id : null,
        updatedAt: new Date(),
      })
      .where(eq(todos.id, id));
    return { ok: true };
  });

  app.delete('/api/todos/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { todo } = await requireTodo(viewer, id);
    if (!canEditTodo(viewer, todo)) {
      throw new HttpError(403, 'Dieses ToDo kannst du nur abhaken.');
    }
    await db.delete(todos).where(eq(todos.id, id));
    return { ok: true };
  });
}
