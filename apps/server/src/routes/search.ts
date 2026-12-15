import { and, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../auth/session.js';
import type { Ctx } from '../context.js';
import {
  attachments,
  documentVersions,
  events,
  messages,
  ranks,
  teamPdfs,
  todos,
  users,
} from '../db/schema.js';
import { accessibleChats } from '../lib/chats.js';
import { isVisible, loadEvents, personRef, seesKaderArea, sortByDate } from '../lib/events.js';
import { excerpt } from '../lib/excerpt.js';
import { parse } from '../lib/http.js';
import { eventCardDto } from '../lib/messages.js';
import { seesAllTodos } from '../lib/todos.js';
import { getSetting } from '../lib/settings.js';

const LIMIT = 50;

/** Every word must occur: as part of a word, or with typos from four letters on. */
function matches(value: AnyPgColumn | SQL, words: string[]): SQL | undefined {
  const norm = sql`public.fw_norm(${value})`;
  return and(
    ...words.map((word) => {
      const pattern = `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const contains = sql`${norm} like public.fw_norm(${pattern})`;
      return word.length < 4
        ? contains
        : or(contains, sql`${norm} operator(public.%>) public.fw_norm(${word})`);
    }),
  );
}

/** Columns that may be empty, searched together. */
const joined = (...columns: AnyPgColumn[]) =>
  sql`concat_ws(' ', ${sql.join(
    columns.map((c) => sql`${c}`),
    sql`, `,
  )})`;

/** Global search (plan 7). Every result passes the same access rules as the page itself. */
export function registerSearchRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;

  app.get('/api/search', async (req) => {
    const viewer = requireUser(req);
    const { q } = parse(z.object({ q: z.string().trim().max(100) }), req.query);
    const words = q.split(/\s+/).filter(Boolean).slice(0, 8);
    if (q.length < 2) {
      return { events: [], people: [], todos: [], documents: [], messages: [] };
    }

    const open = matches(joined(events.title, events.subtitle, events.location), words);
    const [eventHits, people, modules, planning] = await Promise.all([
      db
        .select({ id: events.id, open: sql<boolean>`coalesce(${open}, false)` })
        .from(events)
        .where(or(open, matches(events.kaderNotes, words))),
      db
        .select({ user: users, rank: ranks })
        .from(users)
        .leftJoin(ranks, eq(ranks.id, users.rankId))
        .where(
          and(
            eq(users.isActive, true),
            matches(
              joined(
                users.firstName,
                users.lastName,
                ranks.name,
                users.specialization,
                users.drivingLicense,
              ),
              words,
            ),
          ),
        )
        .orderBy(users.sortOrder)
        .limit(LIMIT),
      getSetting(db, 'modules'),
      getSetting(db, 'planning'),
    ]);

    const loaded =
      eventHits.length > 0
        ? await loadEvents(
            db,
            config.TZ,
            inArray(
              events.id,
              eventHits.map((h) => h.id),
            ),
          )
        : [];
    const visible = loaded.filter((e) => {
      if (!isVisible(viewer, e)) return false;
      // A hit in the Kader notes must not give them away to others
      return eventHits.find((h) => h.id === e.event.id)?.open || seesKaderArea(viewer, e);
    });

    return {
      events: sortByDate(visible).reverse().slice(0, LIMIT).map(eventCardDto),
      people: people.map(personRef),
      todos: modules.todos ? await searchTodos() : [],
      documents: modules.documents ? await searchDocuments() : [],
      messages: modules.chat ? await searchMessages() : [],
    };

    async function searchTodos() {
      const hits = await db
        .select()
        .from(todos)
        .where(matches(todos.text, words))
        .orderBy(desc(todos.createdAt));
      if (hits.length === 0) return [];
      const ids = [...new Set(hits.map((h) => h.eventId))];
      const found = await loadEvents(db, config.TZ, inArray(events.id, ids));
      return hits
        .flatMap((h) => {
          const e = found.find((x) => x.event.id === h.eventId);
          if (!e || !isVisible(viewer, e)) return [];
          if (h.assigneeId !== viewer.id && !seesAllTodos(viewer, e)) return [];
          return [
            {
              id: h.id,
              text: h.text,
              done: h.doneAt !== null,
              dueDate: h.dueDate,
              eventId: e.event.id,
              eventTitle: e.event.title,
            },
          ];
        })
        .slice(0, LIMIT);
    }

    /** Names and contents. Of the Kader document, the newest version with a hit (plan 7). */
    async function searchDocuments() {
      const teamHits = await db
        .select({ eventId: teamPdfs.eventId, name: teamPdfs.name, text: teamPdfs.text })
        .from(teamPdfs)
        .where(or(matches(teamPdfs.name, words), matches(teamPdfs.text, words)));
      const kaderHits =
        planning.mode === 'document'
          ? await db
              .selectDistinctOn([documentVersions.eventId], {
                eventId: documentVersions.eventId,
                version: documentVersions.version,
                name: documentVersions.name,
                text: documentVersions.text,
                latest: sql<number>`(select max(v.version) from document_versions v where v.event_id = ${documentVersions.eventId})`,
              })
              .from(documentVersions)
              .where(
                or(matches(documentVersions.name, words), matches(documentVersions.text, words)),
              )
              .orderBy(documentVersions.eventId, desc(documentVersions.version))
          : [];
      const ids = [...new Set([...teamHits, ...kaderHits].map((h) => h.eventId))];
      if (ids.length === 0) return [];
      const found = sortByDate(await loadEvents(db, config.TZ, inArray(events.id, ids))).reverse();
      return found
        .filter((e) => isVisible(viewer, e))
        .flatMap((e) => {
          const team = teamHits.find((h) => h.eventId === e.event.id);
          const kader = seesKaderArea(viewer, e)
            ? kaderHits.find((h) => h.eventId === e.event.id)
            : undefined;
          return [
            ...(kader
              ? [{ ...kader, kind: 'kader' as const, outdated: kader.version < kader.latest }]
              : []),
            ...(team ? [{ ...team, kind: 'team' as const, version: null, outdated: false }] : []),
          ].map((h) => ({
            eventId: e.event.id,
            eventTitle: e.event.title,
            eventDate: e.event.date,
            kind: h.kind,
            name: h.name,
            version: h.version,
            outdated: h.outdated,
            excerpt: excerpt(h.text ?? '', words),
          }));
        })
        .slice(0, LIMIT);
    }

    async function searchMessages() {
      const access = await accessibleChats(ctx, viewer);
      const rows = await db
        .select({
          id: messages.id,
          chatId: messages.chatId,
          text: messages.text,
          createdAt: messages.createdAt,
          firstName: users.firstName,
          lastName: users.lastName,
          file: sql<string | null>`(select min(${attachments.name}) from ${attachments}
            where ${attachments.messageId} = ${messages.id})`,
        })
        .from(messages)
        .leftJoin(users, eq(users.id, messages.authorId))
        .where(
          and(
            inArray(messages.chatId, [...access.keys()]),
            isNull(messages.deletedAt),
            or(
              matches(messages.text, words),
              sql`exists (select 1 from ${attachments} where ${attachments.messageId} = ${messages.id} and ${matches(attachments.name, words)})`,
            ),
          ),
        )
        .orderBy(desc(messages.seq))
        .limit(LIMIT);
      return rows.map((r) => {
        const a = access.get(r.chatId);
        return {
          id: r.id,
          chatId: r.chatId,
          chatType: a?.chat.type,
          chatName: a?.chat.name ?? a?.event?.event.title ?? null,
          author: [r.firstName, r.lastName].filter(Boolean).join(' ') || 'Unbekannt',
          text: r.text.slice(0, 500),
          file: r.file,
          createdAt: r.createdAt,
        };
      });
    }
  });
}
