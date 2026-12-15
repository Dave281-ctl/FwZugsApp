import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { can, type AuthUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import type { Db } from '../db/client.js';
import {
  chatMembers,
  chats,
  events,
  groupPermissions,
  ranks,
  userPermissions,
  users,
} from '../db/schema.js';
import { isVisible, loadEvents, participantOf, type LoadedEvent } from './events.js';
import { HttpError } from './http.js';
import { isPermission, PERMISSION_KEYS, type Permission } from './permissions.js';
import { getSetting } from './settings.js';

export type ChatRow = typeof chats.$inferSelect;
type UserRow = typeof users.$inferSelect;
type RankRow = typeof ranks.$inferSelect;

/** What the access rules need to know about a person. */
export type Viewer = Pick<AuthUser, 'id' | 'group' | 'isAdmin' | 'permissions'>;

export interface ChatAccess {
  chat: ChatRow;
  /** Groups: only messages from this moment on (joined later). */
  since: Date | null;
  /** Threads only. */
  event: LoadedEvent | null;
  parentType: 'zug' | 'kader' | null;
}

/** A disabled module disappears completely (plan 10.3). */
export async function requireChatModule(ctx: Ctx) {
  const { chat } = await getSetting(ctx.db, 'modules');
  if (!chat) throw new HttpError(404, 'Nicht gefunden');
}

/**
 * Zug threads: everyone who sees the event, so a thread never reveals a hidden event.
 * Kader threads: whoever sees the Kader chat, plus the Termin-Kader of the event (plan 3.1).
 */
export function seesThread(viewer: Viewer, parentType: 'zug' | 'kader', e: LoadedEvent): boolean {
  if (!isVisible(viewer as AuthUser, e)) return false;
  if (parentType === 'zug') return true;
  return (
    can(viewer as AuthUser, 'chat.kader') || (participantOf(e, viewer.id)?.eventKader ?? false)
  );
}

/** All chats the person may open. Nothing else decides about access to chats. */
export async function accessibleChats(
  ctx: Ctx,
  viewer: Viewer,
  only?: string,
): Promise<Map<string, ChatAccess>> {
  const { db, config } = ctx;
  const [all, mine] = await Promise.all([
    db.select().from(chats),
    db.select().from(chatMembers).where(eq(chatMembers.userId, viewer.id)),
  ]);
  const typeOf = new Map(all.map((c) => [c.id, c.type]));
  const candidates = only ? all.filter((c) => c.id === only) : all;
  const eventIds = candidates.flatMap((c) => c.eventId ?? []);
  const loaded =
    eventIds.length > 0 ? await loadEvents(db, config.TZ, inArray(events.id, eventIds)) : [];

  const result = new Map<string, ChatAccess>();
  for (const chat of candidates) {
    const base = { chat, since: null, event: null, parentType: null };
    switch (chat.type) {
      case 'zug':
        result.set(chat.id, base);
        break;
      case 'kader':
        if (can(viewer as AuthUser, 'chat.kader')) result.set(chat.id, base);
        break;
      case 'group':
      case 'direct': {
        const member = mine.find((m) => m.chatId === chat.id);
        if (member) result.set(chat.id, { ...base, since: member.joinedAt });
        break;
      }
      case 'thread': {
        const event = loaded.find((e) => e.event.id === chat.eventId);
        const parentType = typeOf.get(chat.parentChatId ?? '') === 'kader' ? 'kader' : 'zug';
        if (event && seesThread(viewer, parentType, event)) {
          result.set(chat.id, { ...base, event, parentType });
        }
        break;
      }
    }
  }
  return result;
}

/** Chats without access answer like missing ones, so nobody learns that they exist. */
export async function requireChat(ctx: Ctx, viewer: Viewer, id: string): Promise<ChatAccess> {
  const access = (await accessibleChats(ctx, viewer, id)).get(id);
  if (!access) throw new HttpError(404, 'Chat nicht gefunden');
  return access;
}

export interface Person extends Viewer {
  user: UserRow;
  rank: RankRow | null;
}

/** All active persons with their permissions, in the order defined by the admin. */
export async function loadPersons(db: Db): Promise<Person[]> {
  const [rows, fromGroup, fromUser] = await Promise.all([
    db
      .select({ user: users, rank: ranks })
      .from(users)
      .leftJoin(ranks, eq(ranks.id, users.rankId))
      .where(eq(users.isActive, true))
      .orderBy(asc(users.sortOrder), asc(users.lastName), asc(users.firstName)),
    db.select().from(groupPermissions),
    db.select().from(userPermissions),
  ]);
  return rows.map(({ user, rank }) => {
    const permissions = new Set<Permission>(
      user.isAdmin
        ? PERMISSION_KEYS
        : [
            ...fromGroup.filter((g) => g.group === user.group),
            ...fromUser.filter((u) => u.userId === user.id),
          ]
            .map((r) => r.permission)
            .filter(isPermission),
    );
    return { id: user.id, group: user.group, isAdmin: user.isAdmin, permissions, user, rank };
  });
}

/** Everyone who can read the chat. */
export async function personsIn(ctx: Ctx, chatId: string): Promise<Person[]> {
  const { db, config } = ctx;
  const [chat] = await db.select().from(chats).where(eq(chats.id, chatId));
  if (!chat) return [];
  const persons = await loadPersons(db);
  switch (chat.type) {
    case 'zug':
      return persons;
    case 'kader':
      return persons.filter((p) => can(p as unknown as AuthUser, 'chat.kader'));
    case 'group':
    case 'direct': {
      const members = await db
        .select({ id: chatMembers.userId })
        .from(chatMembers)
        .where(eq(chatMembers.chatId, chatId));
      return persons.filter((p) => members.some((m) => m.id === p.id));
    }
    case 'thread': {
      const [parent] = await db
        .select({ type: chats.type })
        .from(chats)
        .where(eq(chats.id, chat.parentChatId ?? ''));
      const [event] = await loadEvents(db, config.TZ, eq(events.id, chat.eventId ?? ''));
      if (!parent || !event) return [];
      const parentType = parent.type === 'kader' ? 'kader' : 'zug';
      return persons.filter((p) => seesThread(p, parentType, event));
    }
  }
}

export function threadsOf(db: Db, eventId: string) {
  return db
    .select()
    .from(chats)
    .where(and(eq(chats.eventId, eventId), isNotNull(chats.parentChatId)));
}

export async function fixedChat(db: Db, type: 'zug' | 'kader'): Promise<ChatRow> {
  const [row] = await db.select().from(chats).where(eq(chats.type, type));
  if (!row) throw new Error(`Chat «${type}» fehlt`);
  return row;
}
