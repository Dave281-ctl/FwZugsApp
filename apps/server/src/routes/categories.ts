import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requireUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { eventCategories, events } from '../db/schema.js';
import { categoryDto } from '../lib/events.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import { processCategoryIcon } from '../lib/images.js';
import { eventTimesSchema, getSetting, setSetting } from '../lib/settings.js';

const idParam = z.object({ id: z.uuid() });

export function registerCategoryRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const iconDir = join(config.UPLOAD_DIR, 'category-icons');

  const body = z.object({
    name: requiredText(40),
    official: z.boolean(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe im Format #RRGGBB'),
    icon: z.string().regex(/^[a-z-]{1,30}$/),
  });

  async function find(id: string) {
    const [row] = await db.select().from(eventCategories).where(eq(eventCategories.id, id));
    if (!row) throw new HttpError(404, 'Kategorie nicht gefunden');
    return row;
  }

  app.get('/api/event-categories', async (req) => {
    requireUser(req);
    const rows = await db
      .select()
      .from(eventCategories)
      .orderBy(asc(eventCategories.sortOrder), asc(eventCategories.name));
    return rows.map(categoryDto);
  });

  // --- Time presets for new events, sorted by start ---

  app.get('/api/event-times', async (req) => {
    requireUser(req);
    return (await getSetting(db, 'eventTimes')).list;
  });

  app.put('/api/admin/event-times', async (req) => {
    requireAdmin(req);
    const { list } = parse(eventTimesSchema, req.body);
    const sorted = list.toSorted((a, b) =>
      (a.start + (a.end ?? '')).localeCompare(b.start + (b.end ?? '')),
    );
    const unique = sorted.filter(
      (t, i) => i === 0 || t.start !== sorted[i - 1]!.start || t.end !== sorted[i - 1]!.end,
    );
    return (await setSetting(db, 'eventTimes', { list: unique })).list;
  });

  app.post('/api/admin/event-categories', async (req) => {
    requireAdmin(req);
    const values = parse(body, req.body);
    const [last] = await db
      .select({ max: sql<number>`coalesce(max(${eventCategories.sortOrder}), 0)::int` })
      .from(eventCategories);
    const [row] = await db
      .insert(eventCategories)
      .values({ ...values, sortOrder: (last?.max ?? 0) + 10 })
      .returning({ id: eventCategories.id });
    return { id: row?.id };
  });

  app.put('/api/admin/event-categories/order', async (req) => {
    requireAdmin(req);
    const { ids } = parse(z.object({ ids: z.array(z.uuid()).max(200) }), req.body);
    await db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx
          .update(eventCategories)
          .set({ sortOrder: (i + 1) * 10 })
          .where(eq(eventCategories.id, id));
      }
    });
    return { ok: true };
  });

  app.patch('/api/admin/event-categories/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const values = parse(body, req.body);
    await find(id);
    await db.update(eventCategories).set(values).where(eq(eventCategories.id, id));
    return { ok: true };
  });

  app.delete('/api/admin/event-categories/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const row = await find(id);
    const [used] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(events)
      .where(eq(events.categoryId, id));
    if ((used?.count ?? 0) > 0) {
      throw new HttpError(409, 'Die Kategorie wird noch von Terminen verwendet.');
    }
    await db.delete(eventCategories).where(eq(eventCategories.id, id));
    if (row.iconFile) await unlink(join(iconDir, row.iconFile)).catch(() => {});
    return { ok: true };
  });

  app.put('/api/admin/event-categories/:id/icon', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const row = await find(id);
    const file = await req.file({ limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    if (!file) throw new HttpError(400, 'Kein Bild erhalten');
    const png = await processCategoryIcon(await file.toBuffer());
    await mkdir(iconDir, { recursive: true });
    const name = `${randomUUID()}.png`;
    await writeFile(join(iconDir, name), png);
    await db.update(eventCategories).set({ iconFile: name }).where(eq(eventCategories.id, id));
    if (row.iconFile) await unlink(join(iconDir, row.iconFile)).catch(() => {});
    return { ok: true };
  });

  app.delete('/api/admin/event-categories/:id/icon', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const row = await find(id);
    await db.update(eventCategories).set({ iconFile: null }).where(eq(eventCategories.id, id));
    if (row.iconFile) await unlink(join(iconDir, row.iconFile)).catch(() => {});
    return { ok: true };
  });

  app.get('/api/category-icons/:id', async (req, reply) => {
    requireUser(req);
    const { id } = parse(idParam, req.params);
    const row = await find(id);
    if (!row.iconFile) throw new HttpError(404, 'Symbol nicht gefunden');
    const png = await readFile(join(iconDir, row.iconFile)).catch(() => null);
    if (!png) throw new HttpError(404, 'Symbol nicht gefunden');
    return reply
      .type('image/png')
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .send(png);
  });
}
