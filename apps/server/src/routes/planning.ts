import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, requireAdmin, requireUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { events, planningStatuses } from '../db/schema.js';
import { loadPlanningStatuses, planningMode, planningStatusDto } from '../lib/documents.js';
import { managesKaderArea, requireEvent } from '../lib/events.js';
import { HttpError, parse, requiredText } from '../lib/http.js';

const idParam = z.object({ id: z.uuid() });

/** Planning status instead of the Kader document (plan 7.1). */
export function registerPlanningRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;

  app.get('/api/planning-statuses', async (req) => {
    const viewer = requireUser(req);
    if (!can(viewer, 'events.kaderArea')) throw new HttpError(404, 'Nicht gefunden');
    return (await loadPlanningStatuses(db)).map(planningStatusDto);
  });

  app.put('/api/events/:id/planning-status', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { statusId } = parse(z.object({ statusId: z.uuid() }), req.body);
    const e = await requireEvent(ctx, viewer, id);
    if (!managesKaderArea(viewer, e) || (await planningMode(db)) !== 'status') {
      throw new HttpError(404, 'Nicht gefunden');
    }
    if (e.event.planningStatusId === statusId) return { ok: true };
    const status = (await loadPlanningStatuses(db)).find((s) => s.id === statusId);
    if (!status?.active) throw new HttpError(400, 'Diesen Status gibt es nicht mehr.');
    await db
      .update(events)
      .set({
        planningStatusId: status.id,
        planningChangedBy: viewer.id,
        planningChangedAt: new Date(),
      })
      .where(eq(events.id, id));
    return { ok: true };
  });

  // --- Admin ---

  const body = z.object({
    name: requiredText(40),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe im Format #RRGGBB'),
    done: z.boolean(),
    active: z.boolean().default(true),
  });

  async function findOthers(id: string) {
    const all = await loadPlanningStatuses(db);
    if (!all.some((s) => s.id === id)) throw new HttpError(404, 'Status nicht gefunden');
    return all.filter((s) => s.id !== id);
  }

  const requireActive = (list: { active: boolean }[]) => {
    if (!list.some((s) => s.active)) {
      throw new HttpError(400, 'Mindestens ein Status muss wählbar bleiben.');
    }
  };

  app.post('/api/admin/planning-statuses', async (req) => {
    requireAdmin(req);
    const values = parse(body, req.body);
    const [last] = await db
      .select({ max: sql<number>`coalesce(max(${planningStatuses.sortOrder}), 0)::int` })
      .from(planningStatuses);
    const [row] = await db
      .insert(planningStatuses)
      .values({ ...values, sortOrder: (last?.max ?? 0) + 10 })
      .returning({ id: planningStatuses.id });
    return { id: row?.id };
  });

  app.put('/api/admin/planning-statuses/order', async (req) => {
    requireAdmin(req);
    const { ids } = parse(z.object({ ids: z.array(z.uuid()).max(200) }), req.body);
    await db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx
          .update(planningStatuses)
          .set({ sortOrder: (i + 1) * 10 })
          .where(eq(planningStatuses.id, id));
      }
    });
    return { ok: true };
  });

  app.patch('/api/admin/planning-statuses/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const values = parse(body, req.body);
    requireActive([...(await findOthers(id)), values]);
    await db.update(planningStatuses).set(values).where(eq(planningStatuses.id, id));
    return { ok: true };
  });

  app.delete('/api/admin/planning-statuses/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    requireActive(await findOthers(id));
    const [used] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(events)
      .where(eq(events.planningStatusId, id));
    if ((used?.count ?? 0) > 0) {
      throw new HttpError(
        409,
        'Der Status wird noch von Terminen verwendet. Du kannst ihn stattdessen ausschalten.',
      );
    }
    await db.delete(planningStatuses).where(eq(planningStatuses.id, id));
    return { ok: true };
  });
}
