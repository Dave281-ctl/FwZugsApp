import { app, displayName } from './state.svelte';
import type { PersonRef, TodoVisibility } from './types';

type Named = Pick<PersonRef, 'id' | 'firstName' | 'lastName'>;

const joined = (list: string[]) =>
  list.length > 1 ? `${list.slice(0, -1).join(', ')} und ${list.at(-1)}` : (list[0] ?? '');

/**
 * In plain words who sees a ToDo, e.g. «dich und Anna Huber» (plan 20.3). The rule itself is on
 * the server (seesTodo); this is the only place that puts it into words.
 */
export function audience(todo: {
  visibility: TodoVisibility;
  creator: Named | null;
  assignee: Named | null;
  /** Termin-Kader of the linked event. */
  helpers: Named[];
}): string {
  const meIn = app.me?.group === 'kader';
  const persons = [
    todo.creator,
    todo.assignee,
    ...(todo.visibility === 'kader' ? todo.helpers : []),
  ]
    .filter((p) => p !== null)
    .filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i);
  const me = persons.some((p) => p.id === app.me?.id);
  const others = persons.filter((p) => p.id !== app.me?.id).map((p) => displayName(p));
  if (todo.visibility === 'kader') {
    // Creators belong to the Kader anyway
    const extra = [todo.assignee, ...todo.helpers]
      .filter((p) => p !== null && p.id !== app.me?.id)
      .map((p) => displayName(p!));
    return joined(['das ganze Kader', ...(me && !meIn ? ['dich'] : []), ...new Set(extra)]);
  }
  if (others.length === 0) return 'nur dich';
  return joined([...(me ? ['dich'] : []), ...others]);
}
