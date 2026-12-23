/** Calendar days are handled as 'YYYY-MM-DD' strings in the time zone of the app. */

export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** 'HH:MM' on the clock of a time zone. */
export function timeIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
}

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The next birthday from today on (today included); 29 February is on the 28th otherwise. */
export function nextBirthday(birthDate: string, today: string): string {
  const at = (year: number) => {
    const day = `${year}${birthDate.slice(4)}`;
    return isRealDate(day) ? day : `${year}-02-28`;
  };
  const year = Number(today.slice(0, 4));
  const thisYear = at(year);
  return thisYear >= today ? thisYear : at(year + 1);
}

export function isRealDate(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** Offset of a time zone from UTC at the given instant, in ms. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const local = Date.UTC(
    parts.year ?? 0,
    (parts.month ?? 1) - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return local - instant;
}

/** Local date and time ('HH:MM') in a time zone to an instant, aware of summer time. */
export function zonedToUtc(day: string, time: string, timeZone: string): Date {
  const wall = Date.parse(`${day}T${time.slice(0, 5)}:00Z`);
  const first = wall - offsetAt(wall, timeZone);
  // Second pass: the offset right at the instant counts (days of the clock change)
  return new Date(wall - offsetAt(first, timeZone));
}
