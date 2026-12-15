import { z } from 'zod';

/** Plan 14.3: what the updater may install on its own. */
export const updateRule = z.enum(['off', 'patch', 'minor', 'all']);
export type UpdateRule = z.infer<typeof updateRule>;

export const version = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/);

export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) {
    // «|| 0»: a development build has no number as its version
    const diff = (x[i] || 0) - (y[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The highest version the rule allows, without those that already failed. */
export function allowedUpdate(
  rule: UpdateRule,
  current: string,
  available: string[],
  failed: string[],
): string | null {
  if (rule === 'off') return null;
  const [major, minor] = current.split('.');
  const allowed = available.filter((v) => {
    if (compareVersions(v, current) <= 0 || failed.includes(v)) return false;
    const [a, b] = v.split('.');
    if (rule === 'all') return true;
    return a === major && (rule === 'minor' || b === minor);
  });
  return allowed.sort(compareVersions).at(-1) ?? null;
}
