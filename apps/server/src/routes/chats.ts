import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requirePermission, requireUser, type AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import {
  attachments,
  chatMembers,
  chatReads,
  chats,
  events,
  messages,
  users,
} from '../db/schema.js';
import {
  accessibleChats,
  fixedChat,
  personsIn,
  requireChat,
  requireChatModule,
  seesThread,
  type ChatAccess,
} from '../lib/chats.js';
import { isVisible, loadEvents, personRef } from '../lib/events.js';
import { filesOfChats, removeFiles } from '../lib/files.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import type { Live } from '../lib/live.js';
import { eventCardDto } from '../lib/messages.js';

const idParam = z.object({ id: z.uuid() });
const userIds = z.array(z.uuid()).min(1).max(200);

export interface ChatStats {
  last: {
    seq: number;
    author: string | null;
    own: boolean;
    text: string;
    kind: string;
    files: number;
    deleted: boolean;
    at: Date;
  } | null;
  unread: number;
  mentioned: boolean;
  count: number;
}

/** Last message and unread count for each of the chats, in a fixed number of queries. */
export async function chatStats(
  ctx: Ctx,
  viewer: AuthUser,
  ids: string[],
): Promise<Map<string, ChatStats>> {
  const { db } = ctx;
  if (ids.length === 0) return new Map();
  const member = and(eq(chatMembers.chatId, messages.chatId), eq(chatMembers.userId, viewer.id));
  const readable = inArray(messages.chatId, ids);
  const [last, counts] = await Promise.all([
    db
      .selectDistinctOn([messages.chatId], {
        chatId: messages.chatId,
        seq: messages.seq,
        authorId: messages.authorId,
        author: users.firstName,
        text: sql<string>`left(${messages.text}, 120)`,
        kind: messages.kind,
        deletedAt: messages.deletedAt,
        at: messages.createdAt,
        files: sql<number>`(select count(*)::int from ${attachments} where ${attachments.messageId} = ${messages.id})`,
      })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.authorId))
      .where(readable)
      .orderBy(messages.chatId, desc(messages.seq)),
    db
      .select({
        chatId: messages.chatId,
        count: sql<number>`count(*) filter (where ${messages.deletedAt} is null)::int`,
        unread: sql<number>`count(*) filter (where ${isUnread(viewer)})::int`,
        mentioned: sql<boolean>`coalesce(bool_or(${isUnread(viewer)} and ${messages.mentions} @> ${JSON.stringify([viewer.id])}::jsonb), false)`,
      })
      .from(messages)
      .leftJoin(chatMembers, member)
      .leftJoin(
        chatReads,
        and(eq(chatReads.chatId, messages.chatId), eq(chatReads.userId, viewer.id)),
      )
      .innerJoin(
        sql`(select created_at as me_since from users where id = ${viewer.id}) me`,
        sql`true`,
      )
      .where(readable)
      .groupBy(messages.chatId),
  ]);
  return new Map(
    ids.map((id) => {
      const l = last.find((x) => x.chatId === id);
      const c = counts.find((x) => x.chatId === id);
      return [
        id,
        {
          last: l
            ? {
                seq: l.seq,
                author: l.author,
                own: l.authorId === viewer.id,
                text: l.text,
                kind: l.kind,
                files: l.files,
                deleted: l.deletedAt !== null,
                at: l.at,
              }
            : null,
          unread: c?.unread ?? 0,
          mentioned: c?.mentioned ?? false,
          count: c?.count ?? 0,
        },
      ];
    }),
  );
}

/** Whoever joins (the Zug or a group) can read everything, but does not start with hundreds unread. */
const isUnread = (viewer: AuthUser) => sql`(
  ${messages.deletedAt} is null
  and ${messages.authorId} is distinct from ${viewer.id}
  and ${messages.seq} > coalesce(${chatReads.lastReadSeq}, 0)
  and (${chatReads.lastReadSeq} is not null or ${messages.createdAt} >= coalesce(${chatMembers.joinedAt}, me_since))
)`;

export function registerChatRoutes(app: FastifyInstance, ctx: Ctx, live: Live) {
  const { db, config } = ctx;

  function titleOf(
    a: ChatAccess,
    viewer: AuthUser,
    other?: { firstName: string | null; lastName: string | null },
  ) {
    switch (a.chat.type) {
      case 'zug':
        return 'Zug-Chat';
      case 'kader':
        return 'Kader-Chat';
      case 'group':
        return a.chat.name ?? 'Gruppe';
      case 'thread':
        return a.event?.event.title ?? 'Termin';
      case 'direct':
        return [other?.firstName, other?.lastName].filter(Boolean).join(' ') || 'Unbekannt';
    }
  }

  /** The other person of each direct chat. */
  async function partners(viewer: AuthUser, ids: string[]) {
    if (ids.length === 0) return new Map<string, typeof users.$inferSelect>();
    const rows = await db
      .select({ chatId: chatMembers.chatId, user: users })
      .from(chatMembers)
      .innerJoin(users, eq(users.id, chatMembers.userId))
      .where(and(inArray(chatMembers.chatId, ids), sql`${chatMembers.userId} <> ${viewer.id}`));
    return new Map(rows.map((r) => [r.chatId, r.user]));
  }

  app.get('/api/chats', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const access = await accessibleChats(ctx, viewer);
    const all = [...access.values()];
    const [stats, others] = await Promise.all([
      chatStats(ctx, viewer, [...access.keys()]),
      partners(
        viewer,
        all.filter((a) => a.chat.type === 'direct').map((a) => a.chat.id),
      ),
    ]);
    const list = all
      // Threads live in their parent chat. The Termin-Kader has no access to the Kader chat
      // and would miss the thread otherwise.
      .filter((a) => a.chat.type !== 'thread' || !access.has(a.chat.parentChatId ?? ''))
      .map((a) => {
        const own = stats.get(a.chat.id);
        const threads = all
          .filter((t) => t.chat.parentChatId === a.chat.id)
          .map((t) => ({ title: titleOf(t, viewer), stats: stats.get(t.chat.id) }));
        const newest = threads
          .filter((t) => t.stats?.last)
          .sort((x, y) => (y.stats?.last?.seq ?? 0) - (x.stats?.last?.seq ?? 0))[0];
        const fromThread =
          newest?.stats?.last && newest.stats.last.seq > (own?.last?.seq ?? 0) ? newest : null;
        const other = others.get(a.chat.id);
        const last = fromThread?.stats?.last ?? own?.last ?? null;
        return {
          id: a.chat.id,
          type: a.chat.type,
          title: titleOf(a, viewer, other),
          person: other ? personRef({ user: other, rank: null }) : null,
          date: a.event?.event.date ?? null,
          last: last ? { ...last, thread: fromThread?.title ?? null } : null,
          activityAt: last?.at ?? a.chat.createdAt,
          unread: (own?.unread ?? 0) + threads.reduce((n, t) => n + (t.stats?.unread ?? 0), 0),
          mentioned: own?.mentioned || threads.some((t) => t.stats?.mentioned) || false,
        };
      });
    // An empty direct chat was only opened, never used
    return list
      .filter((c) => c.type !== 'direct' || c.last !== null)
      .sort((a, b) => b.activityAt.getTime() - a.activityAt.getTime());
  });

  app.post('/api/chats', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const body = parse(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('direct'), userId: z.uuid() }),
        z.object({ type: z.literal('group'), name: requiredText(60), userIds }),
      ]),
      req.body,
    );
    if (body.type === 'direct') {
      if (body.userId === viewer.id) throw new HttpError(400, 'Das bist du selbst.');
      await requireActive([body.userId]);
      const [other] = await db
        .select({ hasLogin: users.hasLogin })
        .from(users)
        .where(eq(users.id, body.userId));
      if (!other?.hasLogin) {
        throw new HttpError(400, 'Diese Person hat kein Login und kann hier nicht chatten.');
      }
      const directKey = [viewer.id, body.userId].sort().join(':');
      return db.transaction(async (tx) => {
        const [created] = await tx
          .insert(chats)
          .values({ type: 'direct', directKey })
          .onConflictDoNothing()
          .returning({ id: chats.id });
        if (created) {
          await tx.insert(chatMembers).values([
            { chatId: created.id, userId: viewer.id },
            { chatId: created.id, userId: body.userId },
          ]);
          return { id: created.id };
        }
        const [existing] = await tx
          .select({ id: chats.id })
          .from(chats)
          .where(eq(chats.directKey, directKey));
        if (!existing) throw new Error('Einzelchat nicht gefunden');
        return { id: existing.id };
      });
    }

    requirePermission(req, 'chats.create');
    const members = [...new Set([viewer.id, ...body.userIds])];
    await requireActive(members);
    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(chats)
        .values({ type: 'group', name: body.name, ownerId: viewer.id })
        .returning({ id: chats.id });
      if (!row) throw new Error('Gruppe nicht gespeichert');
      await tx.insert(chatMembers).values(members.map((userId) => ({ chatId: row.id, userId })));
      return row.id;
    });
    live.toUsers(members, { type: 'chats' });
    return { id };
  });

  async function requireActive(ids: string[]) {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, ids), eq(users.isActive, true)));
    if (rows.length !== new Set(ids).size) throw new HttpError(400, 'Unbekannte Person');
  }

  app.get('/api/chats/:id', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const a = await requireChat(ctx, viewer, id);
    const [people, reads, others, all] = await Promise.all([
      personsIn(ctx, id),
      db.select().from(chatReads).where(eq(chatReads.chatId, id)),
      partners(viewer, a.chat.type === 'direct' ? [id] : []),
      accessibleChats(ctx, viewer),
    ]);
    const threads = [...all.values()].filter((t) => t.chat.parentChatId === id);
    const stats = await chatStats(ctx, viewer, [id, ...threads.map((t) => t.chat.id)]);
    const other = others.get(id);
    return {
      id,
      type: a.chat.type,
      title: titleOf(a, viewer, other),
      person: other ? personRef({ user: other, rank: null }) : null,
      unread: stats.get(id)?.unread ?? 0,
      readSeq: reads.find((r) => r.userId === viewer.id)?.lastReadSeq ?? 0,
      // Writing to someone who has left leads nowhere
      canWrite: a.chat.type !== 'direct' || Boolean(other?.isActive),
      canManage: a.chat.type === 'group',
      isOwner: a.chat.ownerId === viewer.id,
      members: people.map((p) => ({
        ...personRef(p),
        readSeq: reads.find((r) => r.userId === p.id)?.lastReadSeq ?? 0,
      })),
      thread: a.event
        ? {
            event: eventCardDto(a.event),
            parentType: a.parentType,
            // Null for the Termin-Kader, who does not see the Kader chat
            parentId: all.has(a.chat.parentChatId ?? '') ? a.chat.parentChatId : null,
          }
        : null,
      threads: threads
        .map((t) => ({
          id: t.chat.id,
          event: t.event ? eventCardDto(t.event) : null,
          stats: stats.get(t.chat.id),
        }))
        .filter((t) => t.event && t.stats?.last)
        .map((t) => ({
          id: t.id,
          event: t.event,
          count: t.stats?.count ?? 0,
          unread: t.stats?.unread ?? 0,
          last: t.stats?.last ?? null,
        })),
    };
  });

  async function requireGroup(viewer: AuthUser, id: string) {
    const a = await requireChat(ctx, viewer, id);
    if (a.chat.type !== 'group') throw new HttpError(400, 'Das geht nur bei Gruppen.');
    return a.chat;
  }

  async function memberIds(chatId: string) {
    const rows = await db
      .select({ id: chatMembers.userId })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(chatMembers.joinedAt);
    return rows.map((r) => r.id);
  }

  app.patch('/api/chats/:id', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const { name } = parse(z.object({ name: requiredText(60) }), req.body);
    await requireGroup(viewer, id);
    await db.update(chats).set({ name }).where(eq(chats.id, id));
    live.toUsers(await memberIds(id), { type: 'chats' });
    return { ok: true };
  });

  app.post('/api/chats/:id/members', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ userIds }), req.body);
    await requireGroup(viewer, id);
    await requireActive([...new Set(body.userIds)]);
    await db
      .insert(chatMembers)
      .values([...new Set(body.userIds)].map((userId) => ({ chatId: id, userId })))
      .onConflictDoNothing();
    live.toUsers(await memberIds(id), { type: 'chats' });
    return { ok: true };
  });

  /** Leave (oneself) or remove someone (only the person who owns the group). */
  app.delete('/api/chats/:id/members/:userId', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id, userId } = parse(z.object({ id: z.uuid(), userId: z.uuid() }), req.params);
    const chat = await requireGroup(viewer, id);
    if (userId !== viewer.id && chat.ownerId !== viewer.id) {
      throw new HttpError(403, 'Nur wer die Gruppe erstellt hat, kann Personen entfernen.');
    }
    const before = await memberIds(id);
    const rest = before.filter((m) => m !== userId);
    const files = rest.length === 0 ? await filesOfChats(db, [id]) : [];
    await db.transaction(async (tx) => {
      await tx
        .delete(chatMembers)
        .where(and(eq(chatMembers.chatId, id), eq(chatMembers.userId, userId)));
      await tx.delete(chatReads).where(and(eq(chatReads.chatId, id), eq(chatReads.userId, userId)));
      // Nobody left: nobody can ever open this group again
      if (rest.length === 0) await tx.delete(chats).where(eq(chats.id, id));
      else if (chat.ownerId === userId) {
        await tx
          .update(chats)
          .set({ ownerId: rest[0] ?? null })
          .where(eq(chats.id, id));
      }
    });
    await removeFiles(config, files);
    live.toUsers(before, { type: 'chats' });
    return { ok: true };
  });

  app.put('/api/chats/:id/read', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const body = parse(z.object({ seq: z.number().int().min(0) }), req.body);
    await requireChat(ctx, viewer, id);
    // Never beyond the newest message, otherwise future ones would count as read
    const [max] = await db
      .select({ seq: sql<string | null>`max(${messages.seq})` })
      .from(messages)
      .where(eq(messages.chatId, id));
    const seq = Math.min(body.seq, Number(max?.seq ?? 0));
    const [changed] = await db
      .insert(chatReads)
      .values({ chatId: id, userId: viewer.id, lastReadSeq: seq })
      .onConflictDoUpdate({
        target: [chatReads.chatId, chatReads.userId],
        set: { lastReadSeq: seq, updatedAt: new Date() },
        setWhere: sql`${chatReads.lastReadSeq} < ${seq}`,
      })
      .returning({ seq: chatReads.lastReadSeq });
    if (changed) await live.toChat(id, { type: 'read', chatId: id, userId: viewer.id, seq });
    return { ok: true };
  });

  // --- Threads of events (plan 6.2) ---

  app.get('/api/events/:id/threads', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const [e] = await loadEvents(db, config.TZ, eq(events.id, id));
    if (!e || !isVisible(viewer, e)) throw new HttpError(404, 'Termin nicht gefunden');
    const access = await accessibleChats(ctx, viewer);
    const existing = [...access.values()].filter((a) => a.chat.eventId === id);
    const stats = await chatStats(
      ctx,
      viewer,
      existing.map((a) => a.chat.id),
    );
    return (['kader', 'zug'] as const)
      .filter((kind) => seesThread(viewer, kind, e))
      .map((kind) => {
        const chat = existing.find((a) => a.parentType === kind)?.chat;
        const s = chat ? stats.get(chat.id) : undefined;
        return { kind, id: chat?.id ?? null, count: s?.count ?? 0, unread: s?.unread ?? 0 };
      });
  });

  app.post('/api/events/:id/threads', async (req) => {
    const viewer = requireUser(req);
    await requireChatModule(ctx);
    const { id } = parse(idParam, req.params);
    const { kind } = parse(z.object({ kind: z.enum(['kader', 'zug']) }), req.body);
    const [e] = await loadEvents(db, config.TZ, eq(events.id, id));
    if (!e || !seesThread(viewer, kind, e)) throw new HttpError(404, 'Termin nicht gefunden');
    const parent = await fixedChat(db, kind);
    await db
      .insert(chats)
      .values({ type: 'thread', parentChatId: parent.id, eventId: id })
      .onConflictDoNothing();
    const [row] = await db
      .select({ id: chats.id })
      .from(chats)
      .where(and(eq(chats.parentChatId, parent.id), eq(chats.eventId, id)));
    return { id: row?.id };
  });

  /** Plan 6.5: the admin only learns how many private chats there are. */
  app.get('/api/admin/chat-stats', async (req) => {
    requireAdmin(req);
    const [row] = await db
      .select({
        groups: sql<number>`count(*) filter (where ${chats.type} = 'group')::int`,
        direct: sql<number>`count(*) filter (where ${chats.type} = 'direct')::int`,
      })
      .from(chats);
    return row;
  });
}
