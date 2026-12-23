import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AuthUser } from '../auth/session.js';
import { can } from '../auth/session.js';
import type { Db } from '../db/client.js';
import { pushSubscriptions, ranks, sessions, users, userSettings } from '../db/schema.js';
import { getSetting } from './settings.js';

type UserRow = typeof users.$inferSelect;
type RankRow = typeof ranks.$inferSelect;

export const BASE_FIELDS = [
  'firstName',
  'lastName',
  'phone',
  'drivingLicense',
  'specialization',
  'birthDate',
] as const;
export const ADMIN_FIELDS = ['rankId', 'email', 'group', 'isAdmin', 'isActive'] as const;
export type EditableField = (typeof BASE_FIELDS)[number] | (typeof ADMIN_FIELDS)[number];

/**
 * Plan 10.1: who may edit what.
 * - everyone: own data, except the rank (otherwise anyone could make themselves Kader)
 * - Kader (people.editMannschaft): data of the Mannschaft including the rank
 * - Admin: everything, including e-mail, group, admin right and deactivation
 */
export function editableFields(
  actor: AuthUser,
  target: Pick<UserRow, 'id' | 'group' | 'isAdmin' | 'hasLogin'>,
): Set<EditableField> {
  // A contact never logs in: admin right and deactivation make no sense
  if (!target.hasLogin) {
    if (actor.isAdmin) return new Set([...BASE_FIELDS, 'rankId', 'email', 'group']);
    if (can(actor, 'users.invite')) return new Set([...BASE_FIELDS, 'rankId', 'email']);
  }
  if (actor.isAdmin) return new Set([...BASE_FIELDS, ...ADMIN_FIELDS]);
  if (actor.id === target.id) return new Set(BASE_FIELDS);
  if (can(actor, 'people.editMannschaft') && target.group === 'mannschaft' && !target.isAdmin) {
    return new Set([...BASE_FIELDS, 'rankId']);
  }
  return new Set();
}

/** Only Kader and admins may hand out ranks that lead into the Kader. */
export function canAssignRank(actor: AuthUser, rank: Pick<RankRow, 'defaultGroup'>): boolean {
  return actor.isAdmin || actor.group === 'kader' || rank.defaultGroup === 'mannschaft';
}

export const seesBirthDate = (viewer: AuthUser, user: Pick<UserRow, 'id'>) =>
  viewer.id === user.id || can(viewer, 'people.birthdays');

export function personDto(user: UserRow, rank: RankRow | null, viewer?: AuthUser) {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    drivingLicense: user.drivingLicense,
    specialization: user.specialization,
    birthDate: viewer && seesBirthDate(viewer, user) ? user.birthDate : null,
    group: user.group,
    isAdmin: user.isAdmin,
    isActive: user.isActive,
    hasLogin: user.hasLogin,
    sortOrder: user.sortOrder,
    rank: rank ? { id: rank.id, name: rank.name, short: rank.short } : null,
    avatarUrl: user.avatar ? `/api/avatars/${user.avatar}` : null,
    profileComplete: Boolean(user.firstName && user.lastName && user.rankId),
    editable: viewer ? [...editableFields(viewer, user)] : [],
  };
}

export async function findPerson(db: Db, id: string) {
  const [row] = await db
    .select({ user: users, rank: ranks })
    .from(users)
    .leftJoin(ranks, eq(ranks.id, users.rankId))
    .where(eq(users.id, id));
  return row ?? null;
}

export async function listPeople(db: Db) {
  return db
    .select({ user: users, rank: ranks })
    .from(users)
    .leftJoin(ranks, eq(ranks.id, users.rankId))
    .orderBy(asc(users.sortOrder), asc(users.lastName), asc(users.firstName));
}

const HINT_EVERY_MS = 30 * 24 * 60 * 60 * 1000;

/** Plan 9.7: about once a month, people without push get a friendly reminder. */
async function pushState(db: Db, userId: string, hintAt: Date | null) {
  const [row] = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .limit(1);
  const hasPush = row !== undefined;
  return {
    hasPush,
    pushHint: !hasPush && (!hintAt || Date.now() - hintAt.getTime() > HINT_EVERY_MS),
  };
}

export async function meDto(db: Db, auth: AuthUser) {
  const person = await findPerson(db, auth.id);
  if (!person) return null;
  const [userSetting] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, auth.id));
  const defaults = await getSetting(db, 'userDefaults');
  return {
    ...personDto(person.user, person.rank, auth),
    permissions: [...auth.permissions],
    settings: {
      theme: userSetting?.theme ?? defaults.theme,
      list: { ...defaults.list, ...userSetting?.list },
    },
    onboarded: Boolean(userSetting?.onboardedAt),
    ...(await pushState(db, auth.id, userSetting?.pushHintAt ?? null)),
  };
}
