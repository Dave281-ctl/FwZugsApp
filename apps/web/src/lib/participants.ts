import type { EventDetail, Group } from './types';

type People = EventDetail['participants'];

/** Everyone who has not declined; at unofficial events only the yes answers. */
export const coming = (event: EventDetail, people: People) =>
  people.filter((p) => (event.category.official ? p.status !== 'abgemeldet' : p.status === 'dabei'))
    .length;

/** Groups without anybody are left out: the Mannschaft does not get the Kader at all. */
export const groupsOf = (event: EventDetail) =>
  (
    [
      ['kader', 'Kader'],
      ['mannschaft', 'Mannschaft'],
    ] as [Group, string][]
  )
    .map(([group, title]) => ({
      title,
      people: event.participants.filter((p) => p.group === group),
    }))
    .filter((g) => g.people.length > 0);

/** One line, e.g. «Total 13 · Kader 4 · Mannschaft 9». */
export function summary(event: EventDetail): string {
  if (event.personal) {
    return `${coming(event, event.participants)} von ${event.participants.length} dabei`;
  }
  const parts = groupsOf(event).map((g) => ({ title: g.title, n: coming(event, g.people) }));
  if (event.visitors) parts.push({ title: 'Gäste', n: event.visitors });
  const total = parts.reduce((sum, p) => sum + p.n, 0);
  return [...(parts.length > 1 ? [{ title: 'Total', n: total }] : []), ...parts]
    .map((p) => `${p.title} ${p.n}`)
    .join(' · ');
}
