import { count, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, requirePermission, requireUser, type AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { todos } from '../db/schema.js';
import { isRealDate } from '../lib/dates.js';
import { personRef, requireEvent } from '../lib/events.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import type { Notifier } from '../lib/notifier.js';
import { assignablePersons, todosOn } from '../lib/todos.js';

const idParam = z.object({ id: z.uuid() });
const MAX_PER_EVENT = 200;

const todoBody = z.object({
  text: requiredText(300),
  assigneeId: z.uuid().nullable().default(null),
  dueDate: z.string().refine(isRealDate, 'kein gültiges Datum').nullable().default(null),
});

/** ToDos of events (plan 8.1). They are read together with the event. */
export function registerTodoRoutes(app: FastifyInstance, ctx: Ctx, notifier: Notifier) {
  const { db } = ctx;

  async function requireModule() {
    if (!(await todosOn(ctx))) throw new HttpError(404, 'Nicht gefunden');
  }

  async function requireTodo(viewer: AuthUser, id: string) {
    await requireModule();
    const [todo] = await db.select().from(todos).where(eq(todos.id, id));
    if (!todo) throw new HttpError(404, 'ToDo nicht gefunden');
    return { todo, event: await requireEvent(ctx, viewer, todo.eventId) };
  }

  async function checkAssignee(e: Parameters<typeof assignablePersons>[1], id: string | null) {
    if (id && !(await assignablePersons(ctx, e)).some((p) => p.id === id)) {
      throw new HttpError(400, 'Diese Person sieht den Termin nicht.');
    }
  }

  app.get('/api/events/:id/assignable', async (req) => {
    const viewer = requirePermission(req, 'todos.manage');
    const { id } = parse(idParam, req.params);
    await requireModule();
    return (await assignablePersons(ctx, await requireEvent(ctx, viewer, id))).map(personRef);
  });

  app.post('/api/events/:id/todos', async (req) => {
    const viewer = requirePermission(req, 'todos.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(todoBody, req.body);
    await requireModule();
    const e = await requireEvent(ctx, viewer, id);
    await checkAssignee(e, body.assigneeId);
    const [n] = await db.select({ n: count() }).from(todos).where(eq(todos.eventId, id));
    if ((n?.n ?? 0) >= MAX_PER_EVENT) throw new HttpError(400, 'Das sind zu viele ToDos.');
    const [row] = await db
      .insert(todos)
      .values({ ...body, eventId: id, createdBy: viewer.id })
      .returning();
    if (!row) throw new Error('ToDo nicht gespeichert');
    await notifier.todoAssigned(viewer.id, row);
    return { id: row.id };
  });

  app.put('/api/todos/:id', async (req) => {
    const viewer = requirePermission(req, 'todos.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(todoBody, req.body);
    const { todo, event } = await requireTodo(viewer, id);
    if (body.assigneeId !== todo.assigneeId) await checkAssignee(event, body.assigneeId);
    const [row] = await db
      .update(todos)
      .set({ ...body, updatedAt: new Date() })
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
    if (!can(viewer, 'todos.manage') && todo.assigneeId !== viewer.id) {
      throw new HttpError(404, 'ToDo nicht gefunden');
    }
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
    const viewer = requirePermission(req, 'todos.manage');
    const { id } = parse(idParam, req.params);
    await requireTodo(viewer, id);
    await db.delete(todos).where(eq(todos.id, id));
    return { ok: true };
  });
}
