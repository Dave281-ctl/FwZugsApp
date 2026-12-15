import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { and, desc, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { attachments, events, messages, users } from '../db/schema.js';
import { accessibleChats, requireChat, requireChatModule, type ChatAccess } from '../lib/chats.js';
import { isVisible, loadEvents } from '../lib/events.js';
import { chatDir, PREVIEWS, removeFiles, storeUpload } from '../lib/files.js';
import { HttpError, parse } from '../lib/http.js';
import { attachmentDto } from '../lib/messages.js';

const idParam = z.object({ id: z.uuid() });
const DAY_MS = 24 * 60 * 60 * 1000;

export function registerAttachmentRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;

  /** Step 1 of sending a file; the message then refers to the returned id. */
  app.post('/api/chats/:id/attachments', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    await requireChat(ctx, viewer, id);
    await removeAbandoned();
    const part = await req.file();
    if (!part) throw new HttpError(400, 'Keine Datei erhalten');
    const stored = await storeUpload(config, part);
    const [row] = await db
      .insert(attachments)
      .values({ ...stored, chatId: id, uploadedBy: viewer.id })
      .returning();
    if (!row) throw new Error('Datei nicht gespeichert');
    return attachmentDto(row);
  });

  /** Uploads that were never sent. */
  async function removeAbandoned() {
    const gone = await db
      .delete(attachments)
      .where(
        and(
          isNull(attachments.messageId),
          lt(attachments.createdAt, new Date(Date.now() - DAY_MS)),
        ),
      )
      .returning({ file: attachments.file });
    await removeFiles(
      config,
      gone.map((g) => g.file),
    );
  }

  app.get('/api/attachments/:id/:variant', async (req, reply) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id, variant } = parse(
      z.object({ id: z.uuid(), variant: z.enum(['thumb', 'preview', 'original']) }),
      req.params,
    );
    const notFound = () => new HttpError(404, 'Datei nicht gefunden');
    const [row] = await db
      .select({ a: attachments, sentAt: messages.createdAt })
      .from(attachments)
      .leftJoin(messages, eq(messages.id, attachments.messageId))
      .where(eq(attachments.id, id));
    if (!row) throw notFound();
    const { a, sentAt } = row;
    const access = await requireChat(ctx, viewer, a.chatId);
    if (sentAt === null && a.uploadedBy !== viewer.id) throw notFound();
    if (sentAt && access.since && sentAt < access.since) throw notFound();
    if (variant !== 'original' && !a.isImage) throw notFound();

    // The path is built from the stored name, never from the request
    const suffix = variant === 'original' ? '' : variant in PREVIEWS ? `.${variant}` : '';
    const stream = createReadStream(join(chatDir(config), a.file + suffix));
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve());
      stream.once('error', () => reject(notFound()));
    });
    reply
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff');
    if (variant !== 'original') return reply.type('image/webp').send(stream);
    return reply
      .type(a.mime)
      .header('Content-Length', a.size)
      .header(
        'Content-Disposition',
        `attachment; filename="datei"; filename*=UTF-8''${encodeURIComponent(a.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      )
      .send(stream);
  });

  async function media(chats: ChatAccess[]) {
    if (chats.length === 0) return [];
    const since = new Map(chats.map((c) => [c.chat.id, c.since]));
    const rows = await db
      .select({
        a: attachments,
        messageId: messages.id,
        sentAt: messages.createdAt,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(attachments)
      .innerJoin(messages, eq(messages.id, attachments.messageId))
      .leftJoin(users, eq(users.id, messages.authorId))
      .where(and(inArray(attachments.chatId, [...since.keys()]), isNotNull(attachments.messageId)))
      .orderBy(desc(messages.seq), attachments.sortOrder)
      .limit(1000);
    return rows
      .filter((r) => {
        const from = since.get(r.a.chatId);
        return !from || r.sentAt >= from;
      })
      .map((r) => ({
        ...attachmentDto(r.a),
        chatId: r.a.chatId,
        messageId: r.messageId,
        sentAt: r.sentAt,
        author: [r.firstName, r.lastName].filter(Boolean).join(' ') || null,
      }));
  }

  /** Gallery of a chat, including its threads. */
  app.get('/api/chats/:id/media', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    await requireChat(ctx, viewer, id);
    const all = [...(await accessibleChats(ctx, viewer)).values()];
    return media(all.filter((a) => a.chat.id === id || a.chat.parentChatId === id));
  });

  app.get('/api/events/:id/media', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const [e] = await loadEvents(db, config.TZ, eq(events.id, id));
    if (!e || !isVisible(viewer, e)) throw new HttpError(404, 'Termin nicht gefunden');
    const all = [...(await accessibleChats(ctx, viewer)).values()];
    return media(all.filter((a) => a.chat.eventId === id));
  });
}
