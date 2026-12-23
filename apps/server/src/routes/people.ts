import { createReadStream } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requirePermission, requireUser, type AuthUser } from '../auth/session.js';
import { audit, type Ctx } from '../context.js';
import { ranks, sessions, users } from '../db/schema.js';
import { emailSchema, HttpError, optionalText, parse, requiredText } from '../lib/http.js';
import { isRealDate } from '../lib/dates.js';
import { avatarSource, cropAvatar, type Crop } from '../lib/images.js';
import { mergePeople } from '../lib/merge.js';
import { contactMail } from '../lib/mailer.js';
import { getSetting } from '../lib/settings.js';
import { canAssignRank, editableFields, findPerson, listPeople, personDto } from '../lib/people.js';

const AVATAR_NAME = /^[0-9a-f-]{36}\.webp$/;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const birthDateSchema = z
  .string()
  .refine((v) => isRealDate(v) && v >= '1900-01-01' && v <= new Date().toISOString().slice(0, 10), {
    message: 'kein gültiges Geburtsdatum',
  })
  .nullable();

const phoneSchema = optionalText(30).refine((v) => v === null || /^[+0-9 ()/-]+$/.test(v), {
  message: 'nur Ziffern, Leerzeichen und + ( ) / -',
});

/** A person without login, entered by the Kader so lists and attendance are complete. */
const contactSchema = z.object({
  firstName: requiredText(60),
  lastName: requiredText(60),
  rankId: z.uuid(),
  phone: phoneSchema.optional(),
  drivingLicense: optionalText(200).optional(),
  specialization: optionalText(200).optional(),
  birthDate: birthDateSchema.optional(),
  email: emailSchema.nullable().optional(),
});

const updateSchema = z
  .object({
    firstName: requiredText(60),
    lastName: requiredText(60),
    phone: phoneSchema,
    drivingLicense: optionalText(200),
    specialization: optionalText(200),
    birthDate: birthDateSchema,
    rankId: z.uuid(),
    // Only contacts may be without
    email: emailSchema.nullable(),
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

    if (input.email === null && target.hasLogin) {
      throw new HttpError(400, 'Für das Login braucht es eine E-Mail-Adresse.');
    }
    if (input.email && input.email !== target.email) await ensureFreeEmail(input.email, id);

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

  app.post('/api/people', async (req) => {
    const actor = requirePermission(req, 'users.invite');
    const body = parse(contactSchema, req.body);
    if (body.email) await ensureFreeEmail(body.email);
    const [rank] = await db.select().from(ranks).where(eq(ranks.id, body.rankId));
    if (!rank) throw new HttpError(400, 'Unbekannter Dienstgrad');
    if (!canAssignRank(actor, rank))
      throw new HttpError(403, 'Einen Kader-Dienstgrad darf nur das Kader vergeben.');
    const [order] = await db
      .select({ max: sql<number>`coalesce(max(${users.sortOrder}), 0)::int` })
      .from(users);
    const [created] = await db
      .insert(users)
      .values({
        ...body,
        email: body.email ?? null,
        phone: body.phone ?? null,
        drivingLicense: body.drivingLicense ?? null,
        specialization: body.specialization ?? null,
        birthDate: body.birthDate ?? null,
        group: rank.defaultGroup,
        hasLogin: false,
        sortOrder: (order?.max ?? 0) + 1,
      })
      .returning();
    if (!created) throw new Error('Kontakt nicht gespeichert');
    await audit(ctx, req, { action: 'contact.create', targetUserId: created.id });
    return personDto(created, rank, actor);
  });

  /** Only contacts: a person with login is deactivated instead, so their data stays. */
  app.delete('/api/people/:id', async (req) => {
    requirePermission(req, 'users.invite');
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const person = await findPerson(db, id);
    if (!person) throw new HttpError(404, 'Person nicht gefunden');
    if (person.user.hasLogin) {
      throw new HttpError(400, 'Personen mit Login werden deaktiviert, nicht gelöscht.');
    }
    await db.delete(users).where(eq(users.id, id));
    await removeAvatarFile(person.user.avatar);
    await removeAvatarFile(person.user.avatarSource);
    await audit(ctx, req, {
      action: 'contact.delete',
      data: { name: [person.user.firstName, person.user.lastName].join(' ') },
    });
    return { ok: true };
  });

  /** One message by mail to a contact, e.g. instead of a chat message (no login, no push). */
  app.post(
    '/api/people/:id/mail',
    { config: { rateLimit: { max: 20, timeWindow: 60 * 60 * 1000 } } },
    async (req) => {
      const actor = requireUser(req);
      const { id } = parse(z.object({ id: z.uuid() }), req.params);
      const { text } = parse(z.object({ text: requiredText(4000) }), req.body);
      const person = await findPerson(db, id);
      if (!person?.user.isActive) throw new HttpError(404, 'Person nicht gefunden');
      if (person.user.hasLogin) throw new HttpError(400, 'Diese Person hat ein Login.');
      if (!person.user.email)
        throw new HttpError(400, 'Für diese Person ist keine E-Mail erfasst.');
      const { appName } = await getSetting(db, 'branding');
      const sender = [actor.firstName, actor.lastName].filter(Boolean).join(' ') || appName;
      try {
        await ctx.mailer.send({
          to: person.user.email,
          ...contactMail(appName, sender, text, actor.email || null),
        });
      } catch {
        throw new HttpError(502, 'Die Mail konnte nicht verschickt werden.');
      }
      await audit(ctx, req, { action: 'contact.mail', targetUserId: id });
      return { ok: true };
    },
  );

  /** Admin: a contact and the account of the same person become one (the account stays). */
  app.post('/api/admin/people/:id/merge', async (req) => {
    const actor = requireAdmin(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const { into } = parse(z.object({ into: z.uuid() }), req.body);
    const [source, target] = await Promise.all([findPerson(db, id), findPerson(db, into)]);
    if (!source || !target) throw new HttpError(404, 'Person nicht gefunden');
    if (source.user.hasLogin)
      throw new HttpError(400, 'Nur ein Kontakt ohne Login geht in einem Konto auf.');
    if (!target.user.hasLogin || id === into) {
      throw new HttpError(400, 'Zusammenführen geht nur mit einem Konto mit Login.');
    }
    for (const file of await mergePeople(db, id, into)) await removeAvatarFile(file);
    await audit(ctx, req, {
      action: 'contact.merge',
      targetUserId: into,
      data: { contact: [source.user.firstName, source.user.lastName].join(' ') },
    });
    const merged = await findPerson(db, into);
    if (!merged) throw new HttpError(404, 'Person nicht gefunden');
    return personDto(merged.user, merged.rank, actor);
  });

  const cropSchema = z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    size: z.number().gt(0).max(1),
  });

  /** Writes the new picture (and source), then removes the old files. */
  async function saveAvatar(
    person: NonNullable<Awaited<ReturnType<typeof findPerson>>>,
    avatar: Buffer,
    source: Buffer | null,
  ) {
    await mkdir(avatarDir, { recursive: true });
    const name = `${randomUUID()}.webp`;
    await writeFile(join(avatarDir, name), avatar);
    let sourceName = person.user.avatarSource;
    if (source) {
      sourceName = `${randomUUID()}.webp`;
      await writeFile(join(avatarDir, sourceName), source);
    }
    await db
      .update(users)
      .set({ avatar: name, avatarSource: sourceName, updatedAt: new Date() })
      .where(eq(users.id, person.user.id));
    await removeAvatarFile(person.user.avatar);
    if (source) await removeAvatarFile(person.user.avatarSource);
    return { avatarUrl: `/api/avatars/${name}` };
  }

  /** The picture with the part chosen in the app (field «crop» before the file). */
  app.put('/api/people/:id/avatar', async (req) => {
    const actor = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const person = await loadEditable(actor, id, ['firstName']);
    const file = await req.file({ limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });
    if (!file) throw new HttpError(400, 'Kein Bild erhalten');
    const field = file.fields.crop;
    const raw = field && !Array.isArray(field) && field.type === 'field' ? field.value : null;
    let crop: Crop | null = null;
    if (typeof raw === 'string' && raw) {
      try {
        crop = parse(cropSchema, JSON.parse(raw));
      } catch {
        throw new HttpError(400, 'Ungültiger Bildausschnitt');
      }
    }
    const source = await avatarSource(await file.toBuffer());
    return saveAvatar(person, await cropAvatar(source, crop), source);
  });

  /** Choose the part again, from the source (older pictures: from the picture itself). */
  app.put('/api/people/:id/avatar/crop', async (req) => {
    const actor = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const crop = parse(cropSchema, req.body);
    const person = await loadEditable(actor, id, ['firstName']);
    const file = person.user.avatarSource ?? person.user.avatar;
    if (!file) throw new HttpError(404, 'Kein Bild vorhanden');
    const source = await readFile(join(avatarDir, file)).catch(() => {
      throw new HttpError(404, 'Bild nicht gefunden');
    });
    // An old picture becomes the source, so a second change starts from it, not from a crop
    const keep = person.user.avatarSource ? null : source;
    return saveAvatar(person, await cropAvatar(source, crop), keep);
  });

  app.get('/api/people/:id/avatar/source', async (req, reply) => {
    const actor = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const person = await loadEditable(actor, id, ['firstName']);
    const file = person.user.avatarSource ?? person.user.avatar;
    if (!file || !AVATAR_NAME.test(file)) throw new HttpError(404, 'Kein Bild vorhanden');
    const data = await readFile(join(avatarDir, file)).catch(() => {
      throw new HttpError(404, 'Bild nicht gefunden');
    });
    return reply.header('Cache-Control', 'private, no-store').type('image/webp').send(data);
  });

  app.delete('/api/people/:id/avatar', async (req) => {
    const actor = requireUser(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const person = await loadEditable(actor, id, ['firstName']);
    await db
      .update(users)
      .set({ avatar: null, avatarSource: null, updatedAt: new Date() })
      .where(eq(users.id, id));
    await removeAvatarFile(person.user.avatar);
    await removeAvatarFile(person.user.avatarSource);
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

  async function ensureFreeEmail(email: string, exceptId?: string) {
    const [taken] = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(eq(sql`lower(${users.email})`, email), exceptId ? ne(users.id, exceptId) : undefined),
      );
    if (taken) throw new HttpError(409, 'Diese E-Mail-Adresse wird schon verwendet.');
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
