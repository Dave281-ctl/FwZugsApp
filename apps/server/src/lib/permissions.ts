import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { groupPermissions, userPermissions, type Group } from '../db/schema.js';

/**
 * Plan 3.2: permissions the admin can assign per group and per person.
 * Admins always have all of them. Basic rights (own events, calendar,
 * creating own ToDos) are not listed: every logged-in person has them.
 */
export const PERMISSIONS = {
  'events.create': 'Termine erstellen und bearbeiten',
  'events.kaderArea': 'Kader-Bereiche in Terminen sehen',
  'todos.manage': 'Kader-ToDos sehen, erstellen und bearbeiten',
  'todos.assign': 'ToDos anderen Personen zuweisen',
  'attendance.manage': 'Präsenzliste führen',
  'events.respondFor': 'Teilnahme der Mannschaft setzen (dabei / abgemeldet)',
  'chat.kader': 'Kader-Chat',
  'chats.create': 'Eigene Gruppenchats erstellen',
  'users.invite': 'Benutzer einladen',
  'people.editMannschaft': 'Personendaten der Mannschaft bearbeiten',
  'people.kaderNotes': 'Kader-Bemerkungen zu Personen',
  'people.birthdays': 'Geburtstage sehen (auch in der Terminliste)',
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.hasOwn(PERMISSIONS, value);
}

export async function loadPermissions(
  db: Db,
  user: { id: string; group: Group; isAdmin: boolean },
): Promise<Permission[]> {
  if (user.isAdmin) return [...PERMISSION_KEYS];
  const [fromGroup, fromUser] = await Promise.all([
    db
      .select({ p: groupPermissions.permission })
      .from(groupPermissions)
      .where(eq(groupPermissions.group, user.group)),
    db
      .select({ p: userPermissions.permission })
      .from(userPermissions)
      .where(eq(userPermissions.userId, user.id)),
  ]);
  const all = new Set([...fromGroup, ...fromUser].map((r) => r.p).filter(isPermission));
  return PERMISSION_KEYS.filter((k) => all.has(k));
}
