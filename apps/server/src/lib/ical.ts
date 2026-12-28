import { addDays, zonedToUtc } from './dates.js';
import type { CategoryRow, EventRow } from './events.js';

const escape = (text: string) =>
  text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lines may have at most 75 bytes (RFC 5545); never split inside a character. */
function fold(line: string): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 73) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
const compact = (day: string) => day.replaceAll('-', '');

interface CalendarTodo {
  todo: { id: string; text: string; dueDate: string | null; updatedAt: Date };
  event: { id: string; title: string } | null;
}

export function buildCalendar(
  name: string,
  list: { event: EventRow; category: CategoryRow }[],
  { timeZone, baseUrl }: { timeZone: string; baseUrl: string },
  todos: CalendarTodo[] = [],
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FwZugsApp//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escape(name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT4H',
    'X-PUBLISHED-TTL:PT4H',
  ];
  for (const { event: e, category } of list) {
    if (!e.date) continue;
    lines.push('BEGIN:VEVENT', `UID:${e.id}@fwzugsapp`, `DTSTAMP:${stamp(e.updatedAt)}`);
    if (e.startTime) {
      const start = zonedToUtc(e.date, e.startTime, timeZone);
      let end = e.endTime
        ? zonedToUtc(e.endDate ?? e.date, e.endTime, timeZone)
        : new Date(start.getTime() + 2 * 3_600_000);
      // An end before the start means: after midnight
      if (end <= start && e.endTime) end = zonedToUtc(addDays(e.date, 1), e.endTime, timeZone);
      lines.push(`DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`);
    } else {
      lines.push(
        `DTSTART;VALUE=DATE:${compact(e.date)}`,
        `DTEND;VALUE=DATE:${compact(addDays(e.endDate ?? e.date, 1))}`,
      );
    }
    lines.push(`SUMMARY:${escape(e.title)}`, `CATEGORIES:${escape(category.name)}`);
    if (e.location) lines.push(`LOCATION:${escape(e.location)}`);
    const link = `${baseUrl}/termine/${e.id}`;
    lines.push(`DESCRIPTION:${escape([e.subtitle, link].filter(Boolean).join('\n'))}`);
    lines.push(`URL:${link}`, 'END:VEVENT');
  }
  // As whole days: many calendar apps do not show VTODO (plan 5.4)
  for (const { todo, event } of todos) {
    if (!todo.dueDate) continue;
    const link = event ? `${baseUrl}/termine/${event.id}` : `${baseUrl}/todos/${todo.id}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:todo-${todo.id}@fwzugsapp`,
      `DTSTAMP:${stamp(todo.updatedAt)}`,
      `DTSTART;VALUE=DATE:${compact(todo.dueDate)}`,
      `DTEND;VALUE=DATE:${compact(addDays(todo.dueDate, 1))}`,
      `SUMMARY:${escape(`ToDo: ${todo.text}`)}`,
      'TRANSP:TRANSPARENT',
      `DESCRIPTION:${escape(event ? `${event.title}\n${link}` : link)}`,
      `URL:${link}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
