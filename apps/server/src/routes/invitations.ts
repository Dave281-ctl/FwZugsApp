import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createSession, requirePermission, setSessionCookie } from '../auth/session.js';
import { audit, publicUrl, type Ctx } from '../context.js';
import { invitations, ranks, users, userSettings } from '../db/schema.js';
import { hmac, randomToken } from '../lib/crypto.js';
import { emailSchema, HttpError, optionalText, parse, requiredText } from '../lib/http.js';
import { invitationMail } from '../lib/mailer.js';
import { canAssignRank } from '../lib/people.js';
import { getSetting } from '../lib/settings.js';

/** Plan 4.2: link valid for 7 days, single use. */
const INVITE_VALID_MS = 7 * 24 * 60 * 60 * 1000;
const INVALID = 'Diese Einladung ist ungültig, abgelaufen oder schon verwendet.';

export function registerInvitationRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const tokenHash = (token: string) => hmac(config.APP_SECRET, `invite:${token}`);

  const pending = () => and(isNull(invitations.usedAt), gt(invitations.expiresAt, sql`now()`));

  /** A contact without login may be invited: accepting turns it into an account. */
  async function emailInUse(email: string) {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(sql`lower(${users.email})`, email), eq(users.hasLogin, true)));
    return Boolean(row);
  }

  /** Creates a new token for the invitation and sends the mail. */
  async function issue(
    invitationId: string,
    email: string,
    inviterName: string,
    base: string,
  ): Promise<{ link: string; mailSent: boolean }> {
    const token = randomToken();
    await db
      .update(invitations)
      .set({ tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + INVITE_VALID_MS) })
      .where(eq(invitations.id, invitationId));
    const link = `${base}/einladung/${token}`;
    const { appName } = await getSetting(db, 'branding');
    try {
      await ctx.mailer.send({ to: email, ...invitationMail(appName, inviterName, link) });
      return { link, mailSent: true };
    } catch {
      return { link, mailSent: false };
    }
  }

  app.get('/api/invitations', async (req) => {
    requirePermission(req, 'users.invite');
    const rows = await db
      .select({ invitation: invitations, rank: ranks })
      .from(invitations)
      .innerJoin(ranks, eq(ranks.id, invitations.rankId))
      .where(pending())
      .orderBy(desc(invitations.createdAt));
    return rows.map(({ invitation: i, rank }) => ({
      id: i.id,
      email: i.email,
      firstName: i.firstName,
      lastName: i.lastName,
      rank: { id: rank.id, name: rank.name, short: rank.short },
      expiresAt: i.expiresAt,
      createdAt: i.createdAt,
    }));
  });

  app.post('/api/invitations', async (req) => {
    const actor = requirePermission(req, 'users.invite');
    const body = parse(
      z.object({
        email: emailSchema,
        firstName: optionalText(60).optional(),
        lastName: optionalText(60).optional(),
        rankId: z.uuid(),
        /** Invites this contact without login: accepting turns it into the account. */
        contactId: z.uuid().optional(),
      }),
      req.body,
    );
    if (await emailInUse(body.email)) {
      throw new HttpError(409, 'Mit dieser E-Mail-Adresse gibt es schon ein Konto.');
    }
    if (body.contactId) {
      const [contact] = await db.select().from(users).where(eq(users.id, body.contactId));
      if (!contact || contact.hasLogin || !contact.isActive) {
        throw new HttpError(400, 'Diesen Kontakt ohne Login gibt es nicht.');
      }
      // The address belongs to the contact now, so the invitation finds it when accepted
      const [other] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(sql`lower(${users.email})`, body.email));
      if (other && other.id !== contact.id) {
        throw new HttpError(409, 'Diese E-Mail-Adresse gehört schon einer anderen Person.');
      }
      await db
        .update(users)
        .set({ email: body.email, updatedAt: new Date() })
        .where(eq(users.id, contact.id));
    }
    const [rank] = await db.select().from(ranks).where(eq(ranks.id, body.rankId));
    if (!rank) throw new HttpError(400, 'Unbekannter Dienstgrad');
    if (!canAssignRank(actor, rank))
      throw new HttpError(403, 'Einen Kader-Dienstgrad darf nur das Kader vergeben.');

    // A new invitation replaces an open one for the same address
    await db.delete(invitations).where(and(eq(invitations.email, body.email), pending()));
    const [created] = await db
      .insert(invitations)
      .values({
        email: body.email,
        firstName: body.firstName ?? null,
        lastName: body.lastName ?? null,
        rankId: body.rankId,
        tokenHash: tokenHash(randomToken()),
        invitedBy: actor.id,
        expiresAt: new Date(Date.now() + INVITE_VALID_MS),
      })
      .returning();
    if (!created) throw new Error('Einladung nicht gespeichert');

    const inviter = [actor.firstName, actor.lastName].filter(Boolean).join(' ') || 'Das Kader';
    const result = await issue(created.id, body.email, inviter, publicUrl(ctx, req));
    await audit(ctx, req, { action: 'invitation.create', data: { email: body.email } });
    // The link is returned so it can also be shared another way (e.g. if mail fails)
    return { id: created.id, ...result };
  });

  app.post('/api/invitations/:id/resend', async (req) => {
    const actor = requirePermission(req, 'users.invite');
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [row] = await db
      .select()
      .from(invitations)
      .where(and(eq(invitations.id, id), isNull(invitations.usedAt)));
    if (!row) throw new HttpError(404, 'Einladung nicht gefunden');
    const inviter = [actor.firstName, actor.lastName].filter(Boolean).join(' ') || 'Das Kader';
    return issue(row.id, row.email, inviter, publicUrl(ctx, req));
  });

  app.delete('/api/invitations/:id', async (req) => {
    requirePermission(req, 'users.invite');
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    await db.delete(invitations).where(and(eq(invitations.id, id), isNull(invitations.usedAt)));
    return { ok: true };
  });

  // --- Public part: the invited person opens the link ---

  app.get('/api/invite/:token', async (req) => {
    const { token } = parse(z.object({ token: z.string().min(10).max(100) }), req.params);
    const [row] = await db
      .select({ invitation: invitations, rank: ranks })
      .from(invitations)
      .innerJoin(ranks, eq(ranks.id, invitations.rankId))
      .where(and(eq(invitations.tokenHash, tokenHash(token)), pending()));
    if (!row) throw new HttpError(404, INVALID);
    return {
      email: row.invitation.email,
      firstName: row.invitation.firstName,
      lastName: row.invitation.lastName,
      rank: { name: row.rank.name, short: row.rank.short },
    };
  });

  app.post(
    '/api/invite/:token/accept',
    { config: { rateLimit: { max: 20, timeWindow: 15 * 60 * 1000 } } },
    async (req, reply) => {
      const { token } = parse(z.object({ token: z.string().min(10).max(100) }), req.params);
      const body = parse(
        z.object({
          firstName: requiredText(60),
          lastName: requiredText(60),
          phone: optionalText(30).optional(),
          standalone: z.boolean().default(false),
        }),
        req.body,
      );

      const userId = await db.transaction(async (tx) => {
        const [row] = await tx
          .select({ invitation: invitations, rank: ranks })
          .from(invitations)
          .innerJoin(ranks, eq(ranks.id, invitations.rankId))
          .where(and(eq(invitations.tokenHash, tokenHash(token)), pending()))
          .for('update', { of: invitations });
        if (!row) throw new HttpError(404, INVALID);
        const { invitation, rank } = row;

        const [existing] = await tx
          .select({ id: users.id, hasLogin: users.hasLogin, phone: users.phone })
          .from(users)
          .where(eq(sql`lower(${users.email})`, invitation.email));
        if (existing?.hasLogin)
          throw new HttpError(409, 'Mit dieser E-Mail-Adresse gibt es schon ein Konto.');
        const defaults = await getSetting(db, 'userDefaults');

        // Already entered as contact: the same person gets the login, history stays
        if (existing) {
          await tx
            .update(users)
            .set({
              hasLogin: true,
              isActive: true,
              firstName: body.firstName,
              lastName: body.lastName,
              phone: body.phone ?? existing.phone,
              rankId: rank.id,
              group: rank.defaultGroup,
              updatedAt: new Date(),
            })
            .where(eq(users.id, existing.id));
          await tx
            .insert(userSettings)
            .values({ userId: existing.id, theme: defaults.theme })
            .onConflictDoNothing();
          await tx
            .update(invitations)
            .set({ usedAt: new Date() })
            .where(eq(invitations.id, invitation.id));
          return existing.id;
        }

        const [order] = await tx
          .select({ max: sql<number>`coalesce(max(${users.sortOrder}), 0)::int` })
          .from(users);
        const [user] = await tx
          .insert(users)
          .values({
            email: invitation.email,
            firstName: body.firstName,
            lastName: body.lastName,
            phone: body.phone ?? null,
            rankId: rank.id,
            group: rank.defaultGroup,
            sortOrder: (order?.max ?? 0) + 1,
          })
          .returning({ id: users.id });
        if (!user) throw new Error('Benutzer nicht angelegt');

        await tx.insert(userSettings).values({ userId: user.id, theme: defaults.theme });
        await tx
          .update(invitations)
          .set({ usedAt: new Date() })
          .where(eq(invitations.id, invitation.id));
        return user.id;
      });

      const sessionToken = await createSession(
        db,
        config.APP_SECRET,
        userId,
        req.headers['user-agent'],
        body.standalone,
      );
      setSessionCookie(reply, sessionToken, config.COOKIE_SECURE);
      await audit(ctx, req, { action: 'invitation.accept', targetUserId: userId });
      return { ok: true };
    },
  );
}
