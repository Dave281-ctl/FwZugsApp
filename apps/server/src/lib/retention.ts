import { and, eq, inArray, isNotNull, isNull, like, lt, or, sql } from 'drizzle-orm';
import type { Ctx } from '../context.js';
import {
  attachments,
  auditLog,
  events,
  invitations,
  loginCodes,
  messages,
  notifications,
  sessions,
  todos,
} from '../db/schema.js';
import { removeOldAttendance } from './attendance.js';
import { todayIn } from './dates.js';
import { documentFilesOf, removeDocuments } from './documents.js';
import { filesOfEvent, removeFiles } from './files.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 500;

/** The same day two years ago; from 29 February on it is 1 March. */
export function twoYearsBefore(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 2);
  return d.toISOString().slice(0, 10);
}

/** Uploads that were never sent. */
export async function removeAbandonedUploads({ db, config }: Ctx) {
  const gone = await db
    .delete(attachments)
    .where(
      and(isNull(attachments.messageId), lt(attachments.createdAt, new Date(Date.now() - DAY_MS))),
    )
    .returning({ file: attachments.file });
  await removeFiles(
    config,
    gone.map((g) => g.file),
  );
}

/**
 * Deletes everything the plan does not keep (7.2, 8.2). Persons with their profile and notes,
 * settings and the chats themselves stay. First the rows, then the files: if something
 * interrupts us, no message points to a missing file.
 */
export async function removeOldContent(ctx: Ctx): Promise<{ events: number; messages: number }> {
  const { db, config } = ctx;
  const limit = twoYearsBefore(todayIn(config.TZ));
  const limitTime = new Date(`${limit}T00:00:00Z`);
  const removed = { events: 0, messages: 0 };

  const oldEvents = await db
    .select({ id: events.id })
    .from(events)
    .where(
      or(
        and(isNotNull(events.date), lt(sql`coalesce(${events.endDate}, ${events.date})`, limit)),
        and(isNull(events.date), lt(events.relevantUntil, limit)),
      ),
    );
  for (const { id } of oldEvents) {
    const files = await filesOfEvent(db, id);
    const documents = await documentFilesOf(db, id);
    await db.delete(todos).where(eq(todos.eventId, id));
    await db.delete(events).where(eq(events.id, id));
    await removeFiles(config, files);
    await removeDocuments(config, documents);
    removed.events += 1;
  }

  for (;;) {
    const old = await db
      .select({ id: messages.id })
      .from(messages)
      .where(lt(messages.createdAt, limitTime))
      .limit(BATCH);
    if (old.length === 0) break;
    const ids = old.map((m) => m.id);
    const files = await db
      .select({ file: attachments.file })
      .from(attachments)
      .where(inArray(attachments.messageId, ids));
    await db.delete(messages).where(inArray(messages.id, ids));
    await removeFiles(
      config,
      files.map((f) => f.file),
    );
    removed.messages += ids.length;
  }

  // ToDos without an event: from the day they were done, open ones from the last change or due date
  await db
    .delete(todos)
    .where(
      and(
        isNull(todos.eventId),
        lt(sql`coalesce(${todos.doneAt}, ${todos.updatedAt})`, limitTime),
        or(isNotNull(todos.doneAt), isNull(todos.dueDate), lt(todos.dueDate, limit)),
      ),
    );

  await db.delete(notifications).where(lt(notifications.createdAt, limitTime));
  await removeOldAttendance(ctx);
  await removeAbandonedUploads(ctx);

  // Technical leftovers; addresses (IP) only as long as they help against attacks
  const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
  await db.delete(loginCodes).where(lt(loginCodes.expiresAt, ago(2)));
  await db.delete(invitations).where(lt(invitations.expiresAt, ago(30)));
  await db.delete(sessions).where(lt(sessions.expiresAt, ago(90)));
  await db
    .delete(auditLog)
    .where(and(like(auditLog.action, 'login%'), lt(auditLog.createdAt, ago(90))));
  await db
    .update(auditLog)
    .set({ ip: null })
    .where(lt(auditLog.createdAt, ago(90)));
  await db
    .delete(auditLog)
    .where(and(like(auditLog.action, 'event.%'), lt(auditLog.createdAt, limitTime)));
  return removed;
}
