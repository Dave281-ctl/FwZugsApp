import { and, asc, desc, eq, gt, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser, type AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import {
  attachments,
  chatReads,
  chats,
  events,
  messageReactions,
  messages,
  polls,
  pollVotes,
} from '../db/schema.js';
import { personsIn, requireChat, requireChatModule, type ChatAccess } from '../lib/chats.js';
import { isVisible, loadEvents } from '../lib/events.js';
import { removeFiles } from '../lib/files.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import type { Live } from '../lib/live.js';
import { messageById, messageDtos, type MessageRow } from '../lib/messages.js';

const PAGE = 40;
const MAX_TEXT = 8000;
const idParam = z.object({ id: z.uuid() });
const mentions = z.array(z.uuid()).max(100).default([]);

// Exactly one emoji, including flags, skin tones and families
const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');
const emoji = z
  .string()
  .max(40)
  .refine((v) => EMOJI.test(v), 'kein Emoji');

const newMessage = z
  .object({
    text: z.string().trim().max(MAX_TEXT).default(''),
    mentions,
    replyToId: z.uuid().nullable().default(null),
    attachmentIds: z.array(z.uuid()).max(30).default([]),
    eventId: z.uuid().nullable().default(null),
    poll: z
      .object({
        options: z.array(requiredText(100)).min(2).max(12),
        multiple: z.boolean().default(false),
      })
      .nullable()
      .default(null),
  })
  .superRefine((m, c) => {
    const issue = (message: string) => c.addIssue({ code: 'custom', path: ['text'], message });
    if (m.poll && !m.text) issue('die Frage fehlt');
    if (!m.text && m.attachmentIds.length === 0 && !m.eventId) issue('darf nicht leer sein');
    if (m.poll && new Set(m.poll.options).size !== m.poll.options.length) {
      issue('jede Antwort darf nur einmal vorkommen');
    }
  });

export function registerMessageRoutes(app: FastifyInstance, ctx: Ctx, live: Live) {
  const { db, config } = ctx;

  const readable = (a: ChatAccess) =>
    and(eq(messages.chatId, a.chat.id), a.since ? gte(messages.createdAt, a.since) : undefined);

  app.get('/api/chats/:id/messages', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const q = parse(
      z.object({
        before: z.coerce.number().int().optional(),
        after: z.coerce.number().int().optional(),
        around: z.coerce.number().int().optional(),
      }),
      req.query,
    );
    const a = await requireChat(ctx, viewer, id);
    const older = (seq: number | undefined, inclusive = false) =>
      db
        .select()
        .from(messages)
        .where(
          and(
            readable(a),
            seq === undefined
              ? undefined
              : inclusive
                ? lte(messages.seq, seq)
                : lt(messages.seq, seq),
          ),
        )
        .orderBy(desc(messages.seq))
        .limit(PAGE + 1);
    const newer = (seq: number) =>
      db
        .select()
        .from(messages)
        .where(and(readable(a), gt(messages.seq, seq)))
        .orderBy(asc(messages.seq))
        .limit(PAGE + 1);

    let before: MessageRow[] = [];
    let after: MessageRow[] = [];
    if (q.after !== undefined) after = await newer(q.after);
    else if (q.around !== undefined) {
      [before, after] = await Promise.all([older(q.around, true), newer(q.around)]);
    } else before = await older(q.before);

    const rows = [...before.slice(0, PAGE).reverse(), ...after.slice(0, PAGE)];
    return {
      messages: await messageDtos(ctx, viewer, rows, a.since),
      hasBefore: before.length > PAGE,
      hasAfter: after.length > PAGE,
    };
  });

  app.post('/api/chats/:id/messages', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const body = parse(newMessage, req.body);
    const a = await requireChat(ctx, viewer, id);
    const people = new Set((await personsIn(ctx, id)).map((p) => p.id));
    if (a.chat.type === 'direct' && people.size < 2) {
      throw new HttpError(400, 'Diese Person ist nicht mehr dabei.');
    }

    if (body.replyToId) {
      const [target] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(readable(a), eq(messages.id, body.replyToId)));
      if (!target) throw new HttpError(400, 'Die zitierte Nachricht gibt es nicht mehr.');
    }
    if (body.eventId) {
      const [e] = await loadEvents(db, config.TZ, eq(events.id, body.eventId));
      if (!e || !isVisible(viewer, e)) throw new HttpError(400, 'Termin nicht gefunden');
    }

    const row = await db.transaction(async (tx) => {
      // Locks the chat: messages get their order one after the other, so «after» misses none
      await tx.update(chats).set({ lastActivityAt: new Date() }).where(eq(chats.id, id));
      const [m] = await tx
        .insert(messages)
        .values({
          chatId: id,
          authorId: viewer.id,
          kind: body.poll ? 'poll' : body.eventId ? 'event' : 'text',
          text: body.text,
          mentions: body.mentions.filter((x) => people.has(x)),
          replyToId: body.replyToId,
          eventId: body.eventId,
          createdAt: sql`clock_timestamp()`,
        })
        .returning();
      if (!m) throw new Error('Nachricht nicht gespeichert');
      if (body.poll) await tx.insert(polls).values({ messageId: m.id, ...body.poll });
      for (const [i, attachmentId] of body.attachmentIds.entries()) {
        const used = await tx
          .update(attachments)
          .set({ messageId: m.id, sortOrder: i })
          .where(
            and(
              eq(attachments.id, attachmentId),
              eq(attachments.chatId, id),
              eq(attachments.uploadedBy, viewer.id),
              isNull(attachments.messageId),
            ),
          )
          .returning({ id: attachments.id });
        if (used.length === 0) throw new HttpError(400, 'Eine Datei wurde nicht gefunden.');
      }
      await tx
        .insert(chatReads)
        .values({ chatId: id, userId: viewer.id, lastReadSeq: m.seq })
        .onConflictDoUpdate({
          target: [chatReads.chatId, chatReads.userId],
          set: { lastReadSeq: m.seq, updatedAt: new Date() },
        });
      return m;
    });
    await live.toChat(id, { type: 'message', chatId: id, messageId: row.id });
    const [dto] = await messageDtos(ctx, viewer, [row], a.since);
    return dto;
  });

  /** The message, if the person may see it. */
  async function find(viewer: AuthUser, id: string) {
    await requireChatModule(ctx);
    const row = await messageById(ctx, id);
    if (!row) throw new HttpError(404, 'Nachricht nicht gefunden');
    const access = await requireChat(ctx, viewer, row.chatId);
    if (access.since && row.createdAt < access.since) {
      throw new HttpError(404, 'Nachricht nicht gefunden');
    }
    return { row, access };
  }

  async function alive(viewer: AuthUser, id: string) {
    const found = await find(viewer, id);
    if (found.row.deletedAt) throw new HttpError(400, 'Diese Nachricht wurde gelöscht.');
    return found;
  }

  const updated = (row: MessageRow) =>
    live.toChat(row.chatId, { type: 'update', chatId: row.chatId, messageId: row.id });

  app.get('/api/messages/:id', async (req) => {
    const viewer = requireUser(req);
    const { row, access } = await find(viewer, parse(idParam, req.params).id);
    const [dto] = await messageDtos(ctx, viewer, [row], access.since);
    return dto;
  });

  app.patch('/api/messages/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ text: z.string().trim().max(MAX_TEXT), mentions }), req.body);
    const { row } = await alive(viewer, id);
    if (row.authorId !== viewer.id) throw new HttpError(403, 'Das ist nicht deine Nachricht.');
    if (row.kind === 'poll') throw new HttpError(400, 'Umfragen lassen sich nicht bearbeiten.');
    if (!body.text) {
      const [file] = await db
        .select({ id: attachments.id })
        .from(attachments)
        .where(eq(attachments.messageId, id))
        .limit(1);
      if (!file && row.kind === 'text') throw new HttpError(400, 'Die Nachricht ist leer.');
    }
    const people = new Set((await personsIn(ctx, row.chatId)).map((p) => p.id));
    await db
      .update(messages)
      .set({
        text: body.text,
        mentions: body.mentions.filter((x) => people.has(x)),
        editedAt: new Date(),
      })
      .where(and(eq(messages.id, id), isNull(messages.deletedAt)));
    await updated(row);
    return { ok: true };
  });

  /** Own messages; admins also those of others, e.g. to remove something inappropriate. */
  app.delete('/api/messages/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { row } = await alive(viewer, id);
    if (row.authorId !== viewer.id && !viewer.isAdmin) {
      throw new HttpError(403, 'Das ist nicht deine Nachricht.');
    }
    const files = await db.transaction(async (tx) => {
      await tx
        .update(messages)
        .set({ text: '', mentions: [], eventId: null, replyToId: null, deletedAt: new Date() })
        .where(eq(messages.id, id));
      await tx.delete(messageReactions).where(eq(messageReactions.messageId, id));
      await tx.delete(polls).where(eq(polls.messageId, id));
      return tx
        .delete(attachments)
        .where(eq(attachments.messageId, id))
        .returning({ file: attachments.file });
    });
    await removeFiles(
      config,
      files.map((f) => f.file),
    );
    await updated(row);
    return { ok: true };
  });

  app.put('/api/messages/:id/reaction', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ emoji: emoji.nullable() }), req.body);
    const { row } = await alive(viewer, id);
    if (body.emoji === null) {
      await db
        .delete(messageReactions)
        .where(and(eq(messageReactions.messageId, id), eq(messageReactions.userId, viewer.id)));
    } else {
      await db
        .insert(messageReactions)
        .values({ messageId: id, userId: viewer.id, emoji: body.emoji })
        .onConflictDoUpdate({
          target: [messageReactions.messageId, messageReactions.userId],
          set: { emoji: body.emoji, createdAt: new Date() },
        });
    }
    await updated(row);
    return { ok: true };
  });

  app.put('/api/messages/:id/vote', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ options: z.array(z.number().int().min(0)).max(12) }), req.body);
    const { row } = await alive(viewer, id);
    const chosen = [...new Set(body.options)];
    await db.transaction(async (tx) => {
      // The lock keeps «close poll» and parallel votes of one person in order
      const [poll] = await tx.select().from(polls).where(eq(polls.messageId, id)).for('update');
      if (!poll) throw new HttpError(400, 'Das ist keine Umfrage.');
      if (poll.closedAt) throw new HttpError(400, 'Diese Umfrage ist beendet.');
      if (chosen.some((o) => o >= poll.options.length) || (!poll.multiple && chosen.length > 1)) {
        throw new HttpError(400, 'Ungültige Auswahl');
      }
      await tx
        .delete(pollVotes)
        .where(and(eq(pollVotes.messageId, id), eq(pollVotes.userId, viewer.id)));
      if (chosen.length > 0) {
        await tx
          .insert(pollVotes)
          .values(chosen.map((option) => ({ messageId: id, userId: viewer.id, option })));
      }
    });
    await updated(row);
    return { ok: true };
  });

  app.post('/api/messages/:id/close-poll', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { row } = await alive(viewer, id);
    if (row.authorId !== viewer.id) throw new HttpError(403, 'Das ist nicht deine Umfrage.');
    await db
      .update(polls)
      .set({ closedAt: new Date() })
      .where(and(eq(polls.messageId, id), isNull(polls.closedAt)));
    await updated(row);
    return { ok: true };
  });
}
