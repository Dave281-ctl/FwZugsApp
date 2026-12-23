import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  clearSessionCookie,
  createSession,
  requireUser,
  setSessionCookie,
} from '../auth/session.js';
import { audit, type Ctx } from '../context.js';
import { loginCodes, sessions, users } from '../db/schema.js';
import { generateCode, hashCode, safeEqual } from '../lib/crypto.js';
import { emailSchema, HttpError, parse } from '../lib/http.js';
import { loginCodeMail } from '../lib/mailer.js';
import { meDto } from '../lib/people.js';
import { getSetting } from '../lib/settings.js';

/** Plan 4.3 */
const CODE_VALID_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const CODES_PER_WINDOW = 3;
const WINDOW_MS = 15 * 60 * 1000;

/** Guessing gets slower and slower (plan 13): [wrong codes, within, then no new code]. */
const LOCKS: [number, number][] = [
  [10, 60 * 60 * 1000],
  [20, 24 * 60 * 60 * 1000],
];

const WRONG_CODE = 'Der Code ist falsch oder abgelaufen.';

export function registerAuthRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;

  app.post(
    '/api/auth/request-code',
    { config: { rateLimit: { max: 10, timeWindow: WINDOW_MS } } },
    async (req) => {
      const { email } = parse(z.object({ email: emailSchema }), req.body);

      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(sql`lower(${users.email})`, email),
            eq(users.isActive, true),
            eq(users.hasLogin, true),
          ),
        );

      if (user) {
        const [recent] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(loginCodes)
          .where(
            and(
              eq(loginCodes.email, email),
              gt(loginCodes.createdAt, new Date(Date.now() - WINDOW_MS)),
            ),
          );
        if ((recent?.count ?? 0) < CODES_PER_WINDOW && !(await isLocked(email))) {
          const code = generateCode();
          await db.insert(loginCodes).values({
            email,
            codeHash: hashCode(config.APP_SECRET, email, code),
            expiresAt: new Date(Date.now() + CODE_VALID_MS),
          });
          const { appName } = await getSetting(db, 'branding');
          // Not awaited: the response time must not reveal whether the address exists
          ctx.mailer
            .send({ to: email, ...loginCodeMail(appName, code) })
            .catch((err: unknown) =>
              req.log.error({ err }, 'Anmeldecode konnte nicht gesendet werden'),
            );
        }
      }
      // Same answer for known and unknown addresses (plan 4.3)
      return { ok: true };
    },
  );

  /** Counts wrong codes, not requests: nobody can lock out others by asking for codes. */
  async function isLocked(email: string): Promise<boolean> {
    for (const [max, time] of LOCKS) {
      const [row] = await db
        .select({
          wrong: sql<number>`coalesce(sum(least(${loginCodes.attempts}, ${MAX_ATTEMPTS})), 0)::int`,
        })
        .from(loginCodes)
        .where(
          and(
            eq(loginCodes.email, email),
            isNull(loginCodes.usedAt),
            gt(loginCodes.createdAt, new Date(Date.now() - time)),
          ),
        );
      if ((row?.wrong ?? 0) >= max) return true;
    }
    return false;
  }

  app.post(
    '/api/auth/verify',
    { config: { rateLimit: { max: 20, timeWindow: WINDOW_MS } } },
    async (req, reply) => {
      const body = parse(
        z.object({
          email: emailSchema,
          code: z
            .string()
            .trim()
            .regex(/^\d{6}$/, '6 Ziffern'),
          standalone: z.boolean().default(false),
        }),
        req.body,
      );

      const [entry] = await db
        .select()
        .from(loginCodes)
        .where(
          and(
            eq(loginCodes.email, body.email),
            isNull(loginCodes.usedAt),
            gt(loginCodes.expiresAt, sql`now()`),
          ),
        )
        .orderBy(desc(loginCodes.createdAt))
        .limit(1);

      const fail = async (reason: string) => {
        await audit(ctx, req, { action: 'login.failed', data: { email: body.email, reason } });
        throw new HttpError(400, WRONG_CODE);
      };

      if (!entry) return fail('kein gültiger Code');
      // Count the attempt first and atomically, so parallel requests cannot exceed the limit
      const [attempt] = await db
        .update(loginCodes)
        .set({ attempts: sql`${loginCodes.attempts} + 1` })
        .where(and(eq(loginCodes.id, entry.id), lt(loginCodes.attempts, MAX_ATTEMPTS)))
        .returning({ id: loginCodes.id });
      if (!attempt) return fail('Code gesperrt');

      if (!safeEqual(entry.codeHash, hashCode(config.APP_SECRET, body.email, body.code))) {
        return fail('falscher Code');
      }

      const [used] = await db
        .update(loginCodes)
        .set({ usedAt: new Date() })
        .where(and(eq(loginCodes.id, entry.id), isNull(loginCodes.usedAt)))
        .returning({ id: loginCodes.id });
      if (!used) return fail('Code schon verwendet');
      const [user] = await db
        .select()
        .from(users)
        .where(
          and(
            eq(sql`lower(${users.email})`, body.email),
            eq(users.isActive, true),
            eq(users.hasLogin, true),
          ),
        );
      if (!user) return fail('Benutzer inaktiv');

      const token = await createSession(
        db,
        config.APP_SECRET,
        user.id,
        req.headers['user-agent'],
        body.standalone,
      );
      setSessionCookie(reply, token, config.COOKIE_SECURE);
      await audit(ctx, req, { action: 'login', targetUserId: user.id });
      return { ok: true };
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.user) {
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.id, req.user.sessionId));
    }
    clearSessionCookie(reply, config.COOKIE_SECURE);
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    const user = requireUser(req);
    const me = await meDto(db, user);
    if (!me) throw new HttpError(401, 'Bitte melde dich an.');
    return me;
  });
}
