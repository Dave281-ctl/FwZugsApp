import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { can, requireUser, type AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { documentVersions, events, teamPdfs } from '../db/schema.js';
import { documentDir, planningMode, removeDocuments, storeDocument } from '../lib/documents.js';
import { canEditEvent, managesKaderArea, requireEvent, seesKaderArea } from '../lib/events.js';
import { contentDisposition, openFile } from '../lib/files.js';
import { HttpError, parse } from '../lib/http.js';
import { getSetting } from '../lib/settings.js';

const idParam = z.object({ id: z.uuid() });

/** Kader document with versions and the PDF for everyone (plan 5.3 and 7). */
export function registerDocumentRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const notFound = () => new HttpError(404, 'Nicht gefunden');

  async function upload(req: FastifyRequest) {
    const part = await req.file();
    if (!part) throw new HttpError(400, 'Keine Datei erhalten');
    return part;
  }

  async function send(
    reply: FastifyReply,
    row: { file: string; name: string; mime: string; size: number },
  ) {
    // The path is built from the stored name, never from the request
    const stream = await openFile(join(documentDir(config), row.file));
    const type = row.mime === 'application/pdf' ? 'inline' : 'attachment';
    return reply
      .type(row.mime)
      .header('Cache-Control', 'private, no-cache')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Length', row.size)
      .header('Content-Disposition', contentDisposition(type, row.name))
      .send(stream);
  }

  // --- Kader document ---

  /** Others than the Kader get the same answer as for something that does not exist. */
  async function requireKaderDocument(viewer: AuthUser, id: string) {
    const e = await requireEvent(ctx, viewer, id);
    if (!seesKaderArea(viewer, e) || (await planningMode(db)) !== 'document') throw notFound();
  }

  app.post('/api/events/:id/documents', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    await requireKaderDocument(viewer, id);
    if (!can(viewer, 'events.kaderArea')) {
      throw new HttpError(403, 'Nur das Kader kann das Dokument ersetzen.');
    }
    const stored = await storeDocument(config, await upload(req), ['docx', 'pdf']);
    try {
      const version = await db.transaction(async (tx) => {
        // Two uploads at the same time get different numbers
        await tx.select({ id: events.id }).from(events).where(eq(events.id, id)).for('update');
        const [last] = await tx
          .select({ max: sql<number>`coalesce(max(${documentVersions.version}), 0)::int` })
          .from(documentVersions)
          .where(eq(documentVersions.eventId, id));
        const next = (last?.max ?? 0) + 1;
        await tx
          .insert(documentVersions)
          .values({ ...stored, eventId: id, version: next, uploadedBy: viewer.id });
        return next;
      });
      return { version, searchable: stored.text !== null };
    } catch (err) {
      await removeDocuments(config, [stored.file]);
      throw err;
    }
  });

  app.get('/api/events/:id/documents/:version', async (req, reply) => {
    const viewer = requireUser(req);
    const { id, version } = parse(
      z.object({ id: z.uuid(), version: z.coerce.number().int().min(1).max(1_000_000) }),
      req.params,
    );
    await requireKaderDocument(viewer, id);
    const [row] = await db
      .select()
      .from(documentVersions)
      .where(and(eq(documentVersions.eventId, id), eq(documentVersions.version, version)));
    if (!row) throw notFound();
    return send(reply, row);
  });

  // --- PDF for everyone ---

  async function requireModule() {
    if (!(await getSetting(db, 'modules')).documents) throw notFound();
  }

  async function requireEditor(viewer: AuthUser, id: string) {
    await requireModule();
    const e = await requireEvent(ctx, viewer, id);
    if (e.event.personal) throw notFound();
    if (!managesKaderArea(viewer, e) && !canEditEvent(viewer, e.event)) {
      throw new HttpError(403, 'Du kannst diesen Termin nicht bearbeiten.');
    }
  }

  app.put('/api/events/:id/team-pdf', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    await requireEditor(viewer, id);
    const stored = await storeDocument(config, await upload(req), ['pdf']);
    const values = { ...stored, uploadedBy: viewer.id, createdAt: new Date() };
    let old: string | undefined;
    try {
      old = await db.transaction(async (tx) => {
        await tx.select({ id: events.id }).from(events).where(eq(events.id, id)).for('update');
        const [before] = await tx
          .select({ file: teamPdfs.file })
          .from(teamPdfs)
          .where(eq(teamPdfs.eventId, id));
        await tx
          .insert(teamPdfs)
          .values({ ...values, eventId: id })
          .onConflictDoUpdate({ target: teamPdfs.eventId, set: values });
        return before?.file;
      });
    } catch (err) {
      await removeDocuments(config, [stored.file]);
      throw err;
    }
    if (old) await removeDocuments(config, [old]);
    return { searchable: stored.text !== null };
  });

  app.get('/api/events/:id/team-pdf', async (req, reply) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    await requireModule();
    await requireEvent(ctx, viewer, id);
    const [row] = await db.select().from(teamPdfs).where(eq(teamPdfs.eventId, id));
    if (!row) throw notFound();
    return send(reply, row);
  });

  app.delete('/api/events/:id/team-pdf', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    await requireEditor(viewer, id);
    const gone = await db
      .delete(teamPdfs)
      .where(eq(teamPdfs.eventId, id))
      .returning({ file: teamPdfs.file });
    await removeDocuments(
      config,
      gone.map((g) => g.file),
    );
    return { ok: true };
  });
}
