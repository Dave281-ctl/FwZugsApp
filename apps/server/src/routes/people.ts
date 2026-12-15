import { createReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser, type AuthUser } from '../auth/session.js';
import { audit, type Ctx } from '../context.js';
import { ranks, sessions, users } from '../db/schema.js';
import { emailSchema, HttpError, optionalText, parse, requiredText } from '../lib/http.js';
import { processAvatar } from '../lib/images.js';
import { canAssignRank, editableFields, findPerson, listPeople, personDto } from '../lib/people.js';

const AVATAR_NAME = /^[0-9a-f-]{36}\.webp$/;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const updateSchema = z
  .object({
    firstName: requiredText(60),
    lastName: requiredText(60),
    phone: optionalText(30).refine((v) => v === null || /^[+0-9 ()/-]+$/.test(v), {
      message: 'nur Ziffern, Leerzeichen und + ( ) / -',
    }),
    drivingLicense: optionalText(200),
    specialization: optionalText(200),
    rankId: z.uuid(),
    email: emailSchema,
    group: z.enum(['kader', 'mannschaft']),
    isAdmin: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .strict();

export function registerPeopleRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const avatarDir = join(config.UPLOAD_DIR, 'avatars');

  app.get('/api/people', async (req) => {
    const viewer = requireUser(req);
    const { all } = parse(z.object({ all: z.enum(['0', '1']).default('0') }), req.query);
    const rows = await listPeople(db);
    return rows
      .filter((r) => r.user.isActive || (all === '1' && viewer.isAdmin))
      .map((r) => personDto(r.user, r.rank, viewer));
  });

  app.get('/api/people/:id', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const person = await findPerson(db, id);
    if (!person || (!person.user.isActive && !viewer.isAdmin)) {
      throw new HttpError(404, 'Person nicht gefunden');
    }
    return personDto(person.user, person.rank, viewer);
  });

  app.patch('/api/people/:id', async (req) => {
    const actor = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const input = parse(updateSchema, req.body);
    const person = await loadEditable(actor, id, Object.keys(input));
    const target = person.user;

    const changes: Partial<typeof users.$inferInsert> = { ...input };

    if (input.rankId !== undefined && input.rankId !== target.rankId) {
      const [rank] = await db.select().from(ranks).where(eq(ranks.id, input.rankId));
      if (!rank) throw new HttpError(400, 'Unbekannter Dienstgrad');
      if (!canAssignRank(actor, rank))
        throw new HttpError(403, 'Einen Kader-Dienstgrad darf nur das Kader vergeben.');
      // Plan 3.1: a new rank sets its default group; an explicit group (admin) wins
      if (input.group === undefined) changes.group = rank.defaultGroup;
    }

    if (input.email !== undefined && input.email !== target.email) {
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(sql`lower(${users.email})`, input.email), ne(users.id, id)));
      if (taken) throw new HttpError(409, 'Diese E-Mail-Adresse wird schon verwendet.');
    }

    if (input.isAdmin === false || input.isActive === false) {
      if (id === actor.id && input.isActive === false) {
        throw new HttpError(400, 'Du kannst dich nicht selbst deaktivieren.');
      }
      if (target.isAdmin) await ensureAnotherAdmin(id);
    }

    const diff = Object.fromEntries(
      Object.entries(changes)
        .filter(([k, v]) => target[k as keyof typeof target] !== v)
        .map(([k, v]) => [k, [target[k as keyof typeof target], v]]),
    );
    if (Object.keys(diff).length === 0) return personDto(target, person.rank, actor);

    await db
      .update(users)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(users.id, id));

    if (input.isActive === false) {
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, id), sql`${sessions.revokedAt} is null`));
    }
    if (id !== actor.id) {
      await audit(ctx, req, { action: 'person.update', targetUserId: id, data: diff });
    }

    const updated = await findPerson(db, id);
    if (!updated) throw new HttpError(404, 'Person nicht gefunden');
    return personDto(updated.user, updated.rank, actor);
  });

  app.put('/api/people/:id/avatar', async (req) => {
    const actor = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const person = await loadEditable(actor, id, ['firstName']);
    const file = await req.file({ limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });
    if (!file) throw new HttpError(400, 'Kein Bild erhalten');
    const input = await file.toBuffer();
    const output = await processAvatar(input);

    await mkdir(avatarDir, { recursive: true });
    const name = `${randomUUID()}.webp`;
    await writeFile(join(avatarDir, name), output);
    await db.update(users).set({ avatar: name, updatedAt: new Date() }).where(eq(users.id, id));
    await removeAvatarFile(person.user.avatar);
    return { avatarUrl: `/api/avatars/${name}` };
  });

  app.delete('/api/people/:id/avatar', async (req) => {
    const actor = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const person = await loadEditable(actor, id, ['firstName']);
    await db.update(users).set({ avatar: null, updatedAt: new Date() }).where(eq(users.id, id));
    await removeAvatarFile(person.user.avatar);
    return { avatarUrl: null };
  });

  app.get('/api/avatars/:name', async (req, reply) => {
    requireUser(req);
    const { name } = parse(z.object({ name: z.string().regex(AVATAR_NAME) }), req.params);
    // The path is built from the stored name, never from the request
    const [owner] = await db
      .select({ avatar: users.avatar })
      .from(users)
      .where(eq(users.avatar, name));
    if (!owner?.avatar) throw new HttpError(404, 'Bild nicht gefunden');
    const stream = createReadStream(join(avatarDir, owner.avatar));
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve());
      stream.once('error', () => reject(new HttpError(404, 'Bild nicht gefunden')));
    });
    // A new picture always gets a new name, so the old one can be cached forever
    return reply
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .type('image/webp')
      .send(stream);
  });

  async function loadEditable(actor: AuthUser, id: string, fields: string[]) {
    const person = await findPerson(db, id);
    if (!person) throw new HttpError(404, 'Person nicht gefunden');
    const allowed = editableFields(actor, person.user);
    const denied = fields.filter((f) => !allowed.has(f as never));
    if (allowed.size === 0 || denied.length > 0) {
      throw new HttpError(403, 'Dafür fehlt dir die Berechtigung.');
    }
    return person;
  }

  async function ensureAnotherAdmin(exceptId: string) {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.isAdmin, true), eq(users.isActive, true), ne(users.id, exceptId)));
    if ((row?.count ?? 0) === 0) {
      throw new HttpError(400, 'Es braucht mindestens einen aktiven Admin.');
    }
  }

  async function removeAvatarFile(name: string | null) {
    if (name && AVATAR_NAME.test(name)) {
      await unlink(join(avatarDir, name)).catch(() => {});
    }
  }
}
