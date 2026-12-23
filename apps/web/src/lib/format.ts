const dateTime = new Intl.DateTimeFormat('de-CH', { dateStyle: 'medium', timeStyle: 'short' });
const date = new Intl.DateTimeFormat('de-CH', { dateStyle: 'medium' });
export const formatDateTime = (v: string) => dateTime.format(new Date(v));
export const formatDate = (v: string) => date.format(new Date(v));

/** Calendar days are 'YYYY-MM-DD' strings; noon UTC avoids shifts by the time zone. */
const asDate = (day: string) => new Date(`${day}T12:00:00Z`);
const dayPlain = new Intl.DateTimeFormat('de-CH', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const dayYear = new Intl.DateTimeFormat('de-CH', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const monthLong = new Intl.DateTimeFormat('de-CH', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export const formatMonth = (day: string) => monthLong.format(asDate(day));

/** «Fr, 18. Dez.», with the year only if it is not the current one. */
export function formatDay(day: string, today = localToday()): string {
  const format = day.slice(0, 4) === today.slice(0, 4) ? dayPlain : dayYear;
  return format.format(asDate(day)).replace('.,', ',');
}

export function localToday(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function addDays(day: string, days: number): string {
  const d = asDate(day);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface When {
  date: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
}

export function formatWhen(e: When, today: string): string {
  if (!e.date) return 'noch kein Datum';
  const start = e.date === today ? 'Heute' : formatDay(e.date, today);
  if (e.endDate) {
    const from = e.startTime ? `${start}, ${e.startTime}` : start;
    const to = formatDay(e.endDate, today);
    return `${from} – ${e.endTime ? `${to}, ${e.endTime}` : to}`;
  }
  if (!e.startTime) return start;
  return `${start}, ${e.startTime}${e.endTime ? `–${e.endTime}` : ''}`;
}

/** «in 10 Tagen», «in 3 Wochen», «in 2 Monaten»; empty for today and the past. */
export function formatCountdown(day: string, today: string): string {
  const days = Math.round((asDate(day).getTime() - asDate(today).getTime()) / 86_400_000);
  if (days <= 0) return '';
  if (days === 1) return 'morgen';
  if (days < 14) return `in ${days} Tagen`;
  if (days < 60) return `in ${Math.round(days / 7)} Wochen`;
  if (days < 548) return `in ${Math.round(days / 30.44)} Monaten`;
  return `in ${Math.round(days / 365.25)} Jahren`;
}

/** «12.3.2027» for date values in custom fields. */
export const formatFieldDate = (day: string) =>
  asDate(day).toLocaleDateString('de-CH', { timeZone: 'UTC' });

const clock = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' });
export const formatTime = (iso: string) => clock.format(new Date(iso));

export function dayOf(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function formatRelativeDay(day: string): string {
  const today = localToday();
  if (day === today) return 'Heute';
  if (day === addDays(today, -1)) return 'Gestern';
  return formatDay(day, today);
}

/** Today the time, otherwise the day; for lists. */
export const formatWhenShort = (iso: string) =>
  dayOf(iso) === localToday() ? formatTime(iso) : formatRelativeDay(dayOf(iso));

/** «12.3.» */
export const formatDayShort = (day: string) =>
  `${Number(day.slice(8, 10))}.${Number(day.slice(5, 7))}.`;
