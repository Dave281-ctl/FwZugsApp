import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { can, type Viewer } from '../auth/session.js';
import type { Ctx } from '../context.js';
import { attendanceEntries, events } from '../db/schema.js';
import { addDays, todayIn } from './dates.js';
import { lastDay, type LoadedEvent } from './events.js';
import { getSetting } from './settings.js';

/** Plan 8.2: the list only helps during the exercise and is not kept. */
const KEEP_DAYS = 30;

const oldest = (ctx: Ctx) => addDays(todayIn(ctx.config.TZ), -KEEP_DAYS);

/** Only events with a date, until the list is deleted. */
export async function hasAttendance(ctx: Ctx, viewer: Viewer, e: LoadedEvent): Promise<boolean> {
  const day = lastDay(e.event);
  if (e.event.personal || !can(viewer, 'attendance.manage') || day === null || day < oldest(ctx))
    return false;
  return (await getSetting(ctx.db, 'modules')).attendance;
}

/** Only their number, for everyone who sees the event. Null: there is no attendance list. */
export async function countVisitors(ctx: Ctx, eventId: string): Promise<number | null> {
  if (!(await getSetting(ctx.db, 'modules')).attendance) return null;
  return ctx.db.$count(
    attendanceEntries,
    and(eq(attendanceEntries.eventId, eventId), isNotNull(attendanceEntries.visitor)),
  );
}

export async function removeOldAttendance(ctx: Ctx): Promise<void> {
  const { db } = ctx;
  const old = db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        isNotNull(events.date),
        sql`coalesce(${events.endDate}, ${events.date}) < ${oldest(ctx)}`,
      ),
    );
  await db.delete(attendanceEntries).where(inArray(attendanceEntries.eventId, old));
}
