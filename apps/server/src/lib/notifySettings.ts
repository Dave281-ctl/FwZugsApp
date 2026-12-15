import { z } from 'zod';
import { addDays, timeIn, todayIn, zonedToUtc } from './dates.js';

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Zeit im Format HH:MM');
const channels = (push: boolean, mail: boolean) =>
  z.object({ push: z.boolean().default(push), mail: z.boolean().default(mail) }).prefault({});
const scope = z.enum(['all', 'mentions', 'off']);

/** Plan 9 and 10.2: what a person wants to be told, how and when. */
export const notifySchema = z.object({
  types: z
    .object({
      invite: channels(true, true),
      /** Changed or cancelled. */
      changed: channels(true, true),
      reminder: channels(true, false),
      todo: channels(true, false),
      message: z.object({ push: scope.default('all'), mail: scope.default('off') }).prefault({}),
    })
    .prefault({}),
  reminders: z
    .object({
      /** On the day before, at this time. */
      dayBefore: clock.nullable().default('19:00'),
      hoursBefore: z.number().int().min(1).max(72).nullable().default(null),
    })
    .prefault({}),
  quiet: z
    .object({
      enabled: z.boolean().default(true),
      from: clock.default('22:00'),
      until: clock.default('06:00'),
    })
    .prefault({}),
});
export type NotifySettings = z.infer<typeof notifySchema>;

export function readNotify(stored: unknown): NotifySettings {
  const parsed = notifySchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : notifySchema.parse({});
}

/** End of the quiet hours that are running right now, otherwise null (plan 9.3). */
export function quietUntil(quiet: NotifySettings['quiet'], now: Date, timeZone: string) {
  const { enabled, from, until } = quiet;
  if (!enabled || from === until) return null;
  const time = timeIn(timeZone, now);
  const today = todayIn(timeZone, now);
  if (from < until) {
    return time >= from && time < until ? zonedToUtc(today, until, timeZone) : null;
  }
  if (time >= from) return zonedToUtc(addDays(today, 1), until, timeZone);
  return time < until ? zonedToUtc(today, until, timeZone) : null;
}

interface Days {
  fromDay: string;
  toDay: string;
}

/** Last day of the current absence; absences that follow directly count as one. */
export function absentUntil(absences: Days[], today: string): string | null {
  const sorted = [...absences].sort((x, y) => x.fromDay.localeCompare(y.fromDay));
  let last: string | null = null;
  for (const { fromDay, toDay } of sorted) {
    // Before today, or not before the day after the previous one ended
    const connected = fromDay <= (last === null ? today : addDays(last, 1));
    if (connected && toDay >= (last ?? today)) last = toDay;
  }
  return last;
}
