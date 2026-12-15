import { asc, eq, inArray } from 'drizzle-orm';
import type { AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import {
  attachments,
  events,
  messageReactions,
  messages,
  polls,
  pollVotes,
  ranks,
  users,
} from '../db/schema.js';
import { categoryDto, isVisible, loadEvents, personRef, type LoadedEvent } from './events.js';

export type MessageRow = typeof messages.$inferSelect;
type AttachmentRow = typeof attachments.$inferSelect;

export function attachmentDto(a: AttachmentRow) {
  return {
    id: a.id,
    isImage: a.isImage,
    name: a.name,
    mime: a.mime,
    size: a.size,
    width: a.width,
    height: a.height,
    lat: a.lat,
    lon: a.lon,
    takenAt: a.takenAt,
  };
}

export function eventCardDto(e: LoadedEvent) {
  return {
    id: e.event.id,
    title: e.event.title,
    date: e.event.date,
    endDate: e.event.endDate,
    startTime: e.event.startTime?.slice(0, 5) ?? null,
    endTime: e.event.endTime?.slice(0, 5) ?? null,
    location: e.event.location,
    category: categoryDto(e.category),
  };
}

/** Everything the app shows for these messages. `since`: see ChatAccess. */
export async function messageDtos(
  ctx: Ctx,
  viewer: AuthUser,
  rows: MessageRow[],
  since: Date | null,
) {
  if (rows.length === 0) return [];
  const { db, config } = ctx;
  const ids = rows.map((r) => r.id);
  const replyIds = rows.flatMap((r) => r.replyToId ?? []);
  const eventIds = [...new Set(rows.flatMap((r) => r.eventId ?? []))];

  const [people, quoted, reactions, files, pollRows, votes, linked] = await Promise.all([
    // Includes deactivated persons: their messages keep the name
    db.select({ user: users, rank: ranks }).from(users).leftJoin(ranks, eq(ranks.id, users.rankId)),
    replyIds.length > 0 ? db.select().from(messages).where(inArray(messages.id, replyIds)) : [],
    db
      .select()
      .from(messageReactions)
      .where(inArray(messageReactions.messageId, ids))
      .orderBy(asc(messageReactions.createdAt)),
    db
      .select()
      .from(attachments)
      .where(inArray(attachments.messageId, [...ids, ...replyIds]))
      .orderBy(asc(attachments.sortOrder)),
    db.select().from(polls).where(inArray(polls.messageId, ids)),
    db.select().from(pollVotes).where(inArray(pollVotes.messageId, ids)),
    eventIds.length > 0 ? loadEvents(db, config.TZ, inArray(events.id, eventIds)) : [],
  ]);

  const byId = new Map(people.map((p) => [p.user.id, personRef(p)]));
  const person = (id: string | null) => (id ? (byId.get(id) ?? null) : null);

  return rows.map((m) => {
    const base = {
      id: m.id,
      seq: m.seq,
      chatId: m.chatId,
      kind: m.kind,
      author: person(m.authorId),
      text: m.text,
      createdAt: m.createdAt,
      editedAt: m.editedAt,
      deleted: m.deletedAt !== null,
      canDelete: m.deletedAt === null && (m.authorId === viewer.id || viewer.isAdmin),
      mentions: m.mentions.flatMap((id) => person(id) ?? []),
      reactions: reactions
        .filter((r) => r.messageId === m.id)
        .flatMap((r) => {
          const p = person(r.userId);
          return p ? [{ emoji: r.emoji, person: p }] : [];
        }),
      attachments: files.filter((f) => f.messageId === m.id).map(attachmentDto),
    };

    const q = quoted.find((x) => x.id === m.replyToId);
    const hidden = q && since !== null && q.createdAt < since;
    const replyTo = q
      ? {
          id: q.id,
          seq: q.seq,
          author: hidden ? null : person(q.authorId),
          text: hidden ? '' : q.text.slice(0, 200),
          kind: q.kind,
          files: hidden ? 0 : files.filter((f) => f.messageId === q.id).length,
          deleted: q.deletedAt !== null,
          hidden: Boolean(hidden),
        }
      : null;

    const p = pollRows.find((x) => x.messageId === m.id);
    const poll = p
      ? {
          multiple: p.multiple,
          closed: p.closedAt !== null,
          options: p.options.map((text, i) => ({
            text,
            voters: votes
              .filter((v) => v.messageId === m.id && v.option === i)
              .flatMap((v) => person(v.userId) ?? []),
          })),
        }
      : null;

    // Cards of events the person must not see reveal nothing (plan 6.2)
    const e = linked.find((x) => x.event.id === m.eventId);
    const event = e && isVisible(viewer, e) ? eventCardDto(e) : null;

    return { ...base, replyTo, poll, event };
  });
}

export const messageById = (ctx: Ctx, id: string) =>
  ctx.db
    .select()
    .from(messages)
    .where(eq(messages.id, id))
    .then((r) => r[0]);
