import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../db/client.js';
import { sessions, users, type Group } from '../db/schema.js';
import { hmac, randomToken } from '../lib/crypto.js';
import { deviceLabel } from '../lib/device.js';
import { HttpError } from '../lib/http.js';
import { loadPermissions, type Permission } from '../lib/permissions.js';

export const SESSION_COOKIE = 'fwzug_session';
/** Plan 4.4: sliding 90 days per device. */
export const SESSION_DAYS = 90;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
/** Extend the session at most once per hour to save writes. */
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

export interface AuthUser {
  id: string;
  email: string;
  group: Group;
  isAdmin: boolean;
  firstName: string | null;
  lastName: string | null;
  sessionId: string;
  permissions: ReadonlySet<Permission>;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export function sessionHash(secret: string, token: string) {
  return hmac(secret, `session:${token}`);
}

export async function createSession(
  db: Db,
  secret: string,
  userId: string,
  userAgent: string | undefined,
  standalone: boolean,
): Promise<string> {
  const token = randomToken();
  await db.insert(sessions).values({
    userId,
    tokenHash: sessionHash(secret, token),
    deviceLabel: deviceLabel(userAgent, standalone),
    userAgent: userAgent?.slice(0, 500) ?? null,
    expiresAt: new Date(Date.now() + SESSION_MS),
  });
  return token;
}

export async function resolveSession(db: Db, secret: string, token: string) {
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, sessionHash(secret, token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, sql`now()`),
        eq(users.isActive, true),
        eq(users.hasLogin, true),
      ),
    );
  if (!row) return null;

  if (Date.now() - row.session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    await db
      .update(sessions)
      .set({ lastUsedAt: new Date(), expiresAt: new Date(Date.now() + SESSION_MS) })
      .where(eq(sessions.id, row.session.id));
  }

  const permissions = await loadPermissions(db, row.user);
  const user: AuthUser = {
    id: row.user.id,
    email: row.user.email ?? '',
    group: row.user.group,
    isAdmin: row.user.isAdmin,
    firstName: row.user.firstName,
    lastName: row.user.lastName,
    sessionId: row.session.id,
    permissions: new Set(permissions),
  };
  return user;
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean) {
  reply.clearCookie(SESSION_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: '/' });
}

export function requireUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw new HttpError(401, 'Bitte melde dich an.');
  return req.user;
}

/** What the access rules need to know about a person. */
export type Viewer = Pick<AuthUser, 'id' | 'group' | 'isAdmin' | 'permissions'>;

export function can(user: Viewer, permission: Permission): boolean {
  return user.isAdmin || user.permissions.has(permission);
}

export function requirePermission(req: FastifyRequest, permission: Permission): AuthUser {
  const user = requireUser(req);
  if (!can(user, permission)) throw new HttpError(403, 'Dafür fehlt dir die Berechtigung.');
  return user;
}

export function requireAdmin(req: FastifyRequest): AuthUser {
  const user = requireUser(req);
  if (!user.isAdmin) throw new HttpError(403, 'Nur für Admins.');
  return user;
}
