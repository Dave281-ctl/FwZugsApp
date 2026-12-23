import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, requireAdmin, requireUser, type AuthUser } from '../auth/session.js';
import { audit, type Ctx } from '../context.js';
import { customFields, customFieldValues, kaderNotes, kaderNotesLog, users } from '../db/schema.js';
import { isRealDate, todayIn } from '../lib/dates.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import { editableFields, findPerson } from '../lib/people.js';

type Field = typeof customFields.$inferSelect;
type Value = string | number | boolean;

const idParam = z.object({ id: z.uuid() });

const fieldBody = z
  .object({
    name: requiredText(60),
    type: z.enum(['text', 'number', 'date', 'boolean', 'select']),
    options: z.array(requiredText(60)).max(50).default([]),
    visibility: z.enum(['all', 'kader', 'admin']),
  })
  .refine((f) => f.type !== 'select' || f.options.length > 0, {
    path: ['options'],
    message: 'mindestens eine Auswahl angeben',
  });

function seesField(viewer: AuthUser, field: Field): boolean {
  if (viewer.isAdmin || field.visibility === 'all') return true;
  return field.visibility === 'kader' && viewer.group === 'kader';
}

/** Empty values are stored as «no value» (null). */
function checkValue(field: Field, value: unknown): Value | null {
  if (value === null || value === '') return null;
  const bad = () => new HttpError(400, `Ungültiger Wert bei «${field.name}»`);
  switch (field.type) {
    case 'boolean':
      if (typeof value !== 'boolean') throw bad();
      return value;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) throw bad();
      return value;
    case 'date':
      if (typeof value !== 'string' || !isRealDate(value)) throw bad();
      return value;
    case 'select':
      if (typeof value !== 'string' || !field.options.includes(value)) throw bad();
      return value;
    case 'text':
      if (typeof value !== 'string' || value.length > 500) throw bad();
      return value.trim() || null;
  }
}

/** Custom person fields (plan 10.1), Kader notes and their log (plan 3.3). */
export function registerPersonExtraRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;

  const allFields = () =>
    db.select().from(customFields).orderBy(asc(customFields.sortOrder), asc(customFields.name));

  // --- Field definitions (admin) ---

  app.get('/api/admin/custom-fields', async (req) => {
    requireAdmin(req);
    return (await allFields()).map(({ id, name, type, options, visibility }) => ({
      id,
      name,
      type,
      options,
      visibility,
    }));
  });

  app.post('/api/admin/custom-fields', async (req) => {
    requireAdmin(req);
    const body = parse(fieldBody, req.body);
    const [last] = await db
      .select({ max: sql<number>`coalesce(max(${customFields.sortOrder}), 0)::int` })
      .from(customFields);
    const [row] = await db
      .insert(customFields)
      .values({ ...body, sortOrder: (last?.max ?? 0) + 10 })
      .returning({ id: customFields.id });
    return { id: row?.id };
  });

  app.patch('/api/admin/custom-fields/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const body = parse(fieldBody, req.body);
    const [current] = await db.select().from(customFields).where(eq(customFields.id, id));
    if (!current) throw new HttpError(404, 'Feld nicht gefunden');
    // Stored values would no longer fit
    if (current.type !== body.type) {
      throw new HttpError(400, 'Der Feldtyp lässt sich nachträglich nicht ändern.');
    }
    await db.update(customFields).set(body).where(eq(customFields.id, id));
    return { ok: true };
  });

  app.delete('/api/admin/custom-fields/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const [row] = await db.delete(customFields).where(eq(customFields.id, id)).returning();
    if (row) await audit(ctx, req, { action: 'customField.delete', data: { name: row.name } });
    return { ok: true };
  });

  // --- Values per person ---

  async function target(viewer: AuthUser, id: string) {
    const person = await findPerson(db, id);
    if (!person || (!person.user.isActive && !viewer.isAdmin)) {
      throw new HttpError(404, 'Person nicht gefunden');
    }
    return person.user;
  }

  app.get('/api/people/:id/custom-fields', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const user = await target(viewer, id);
    const values = await db
      .select()
      .from(customFieldValues)
      .where(eq(customFieldValues.userId, id));
    const editable = editableFields(viewer, user).size > 0;
    return (await allFields())
      .filter((f) => seesField(viewer, f))
      .map((f) => ({
        id: f.id,
        name: f.name,
        type: f.type,
        options: f.options,
        value: values.find((v) => v.fieldId === f.id)?.value ?? null,
        editable,
      }));
  });

  app.put('/api/people/:id/custom-fields', async (req) => {
    const viewer = requireUser(req);
    const { id } = parse(idParam, req.params);
    const user = await target(viewer, id);
    if (editableFields(viewer, user).size === 0) {
      throw new HttpError(403, 'Dafür fehlt dir die Berechtigung.');
    }
    const { values } = parse(
      z.object({
        values: z.record(z.uuid(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      }),
      req.body,
    );
    const fields = (await allFields()).filter((f) => seesField(viewer, f));
    const stored = await db
      .select()
      .from(customFieldValues)
      .where(eq(customFieldValues.userId, id));
    const changes: { field: Field; old: Value | null; value: Value | null }[] = [];
    for (const [fieldId, raw] of Object.entries(values)) {
      const field = fields.find((f) => f.id === fieldId);
      if (!field) throw new HttpError(400, 'Unbekanntes Feld');
      const value = checkValue(field, raw);
      const old = stored.find((v) => v.fieldId === fieldId)?.value ?? null;
      if (value !== old) changes.push({ field, old, value });
    }
    await db.transaction(async (tx) => {
      for (const { field, value } of changes) {
        if (value === null) {
          await tx
            .delete(customFieldValues)
            .where(and(eq(customFieldValues.fieldId, field.id), eq(customFieldValues.userId, id)));
        } else {
          await tx
            .insert(customFieldValues)
            .values({ fieldId: field.id, userId: id, value })
            .onConflictDoUpdate({
              target: [customFieldValues.fieldId, customFieldValues.userId],
              set: { value, updatedAt: new Date() },
            });
        }
      }
    });
    if (id !== viewer.id && changes.length > 0) {
      await audit(ctx, req, {
        action: 'person.customFields',
        targetUserId: id,
        data: Object.fromEntries(changes.map((c) => [c.field.name, [c.old, c.value]])),
      });
    }
    return { ok: true };
  });

  // --- Kader notes. Without permission the answer equals an unknown address (plan 3.3). ---

  function requireNotes(viewer: AuthUser | null): asserts viewer is AuthUser {
    if (!viewer || !can(viewer, 'people.kaderNotes')) throw new HttpError(404, 'Nicht gefunden');
  }

  const actor = alias(users, 'actor');
  const fullName = (p: { firstName: string | null; lastName: string | null } | null) =>
    [p?.firstName, p?.lastName].filter(Boolean).join(' ') || 'Unbekannt';

  app.get('/api/people/:id/kader-note', async (req) => {
    const viewer = req.user;
    requireNotes(viewer);
    const { id } = parse(idParam, req.params);
    await target(viewer, id);
    const [row] = await db
      .select({ note: kaderNotes, by: { firstName: actor.firstName, lastName: actor.lastName } })
      .from(kaderNotes)
      .leftJoin(actor, eq(actor.id, kaderNotes.updatedBy))
      .where(eq(kaderNotes.userId, id));
    return {
      text: row?.note.text ?? '',
      updatedAt: row?.note.updatedAt ?? null,
      updatedBy: row ? fullName(row.by) : null,
    };
  });

  app.put('/api/people/:id/kader-note', async (req) => {
    const viewer = req.user;
    requireNotes(viewer);
    const { id } = parse(idParam, req.params);
    await target(viewer, id);
    const text = parse(z.object({ text: z.string().max(5000) }), req.body).text.trim();
    await db.transaction(async (tx) => {
      // Lock the person, so old and new value in the log always fit together
      await tx.select({ id: users.id }).from(users).where(eq(users.id, id)).for('update');
      const [current] = await tx.select().from(kaderNotes).where(eq(kaderNotes.userId, id));
      const old = current?.text ?? '';
      if (old === text) return;
      const values = { text, updatedBy: viewer.id, updatedAt: new Date() };
      await tx
        .insert(kaderNotes)
        .values({ userId: id, ...values })
        .onConflictDoUpdate({ target: kaderNotes.userId, set: values });
      await tx
        .insert(kaderNotesLog)
        .values({ userId: id, actorId: viewer.id, oldValue: old, newValue: text });
    });
    return { ok: true };
  });

  async function notesLog(userId?: string) {
    const subject = alias(users, 'subject');
    const rows = await db
      .select({
        log: kaderNotesLog,
        by: { firstName: actor.firstName, lastName: actor.lastName },
        person: { id: subject.id, firstName: subject.firstName, lastName: subject.lastName },
      })
      .from(kaderNotesLog)
      .innerJoin(subject, eq(subject.id, kaderNotesLog.userId))
      .leftJoin(actor, eq(actor.id, kaderNotesLog.actorId))
      .where(userId ? eq(kaderNotesLog.userId, userId) : undefined)
      .orderBy(desc(kaderNotesLog.createdAt))
      .limit(userId ? 10_000 : 200);
    return rows.map((r) => ({
      id: r.log.id,
      person: { id: r.person.id, name: fullName(r.person) },
      by: fullName(r.by),
      oldValue: r.log.oldValue,
      newValue: r.log.newValue,
      createdAt: r.log.createdAt,
    }));
  }

  app.get('/api/admin/kader-notes-log', async (req) => {
    requireAdmin(req);
    const { userId } = parse(z.object({ userId: z.uuid().optional() }), req.query);
    return notesLog(userId);
  });

  /** Extract for a person who asks for their data (plan 3.3, DSG). */
  app.get('/api/admin/people/:id/extract', async (req, reply) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const person = await findPerson(db, id);
    if (!person) throw new HttpError(404, 'Person nicht gefunden');
    const { user, rank } = person;
    const [fields, values, [note], log] = await Promise.all([
      allFields(),
      db.select().from(customFieldValues).where(eq(customFieldValues.userId, id)),
      db.select().from(kaderNotes).where(eq(kaderNotes.userId, id)),
      notesLog(id),
    ]);
    const show = (v: Value | null | undefined) =>
      v === true ? 'Ja' : v === false ? 'Nein' : (v ?? '–');
    const when = new Intl.DateTimeFormat('de-CH', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: config.TZ,
    });
    const text = [
      `Auszug der Personendaten: ${fullName(user)}`,
      `Erstellt am ${when.format(new Date())}`,
      '',
      'PROFIL',
      `Dienstgrad: ${rank?.name ?? '–'}`,
      `Gruppe: ${user.group === 'kader' ? 'Kader' : 'Mannschaft'}`,
      `E-Mail: ${user.email}`,
      `Natel: ${user.phone ?? '–'}`,
      `Geburtsdatum: ${user.birthDate ? user.birthDate.split('-').reverse().join('.') : '–'}`,
      `Fahrberechtigung: ${user.drivingLicense ?? '–'}`,
      `Spezialisierung: ${user.specialization ?? '–'}`,
      `Erfasst am: ${when.format(user.createdAt)}`,
      '',
      'ZUSATZFELDER',
      ...(fields.length > 0
        ? fields.map((f) => `${f.name}: ${show(values.find((v) => v.fieldId === f.id)?.value)}`)
        : ['–']),
      '',
      'BEMERKUNG DES KADERS',
      note?.text || '–',
      '',
      'ÄNDERUNGEN DER BEMERKUNG',
      ...(log.length > 0
        ? log.map(
            (l) =>
              `${when.format(l.createdAt)}, ${l.by}\n  Vorher: ${l.oldValue || '–'}\n  Nachher: ${l.newValue || '–'}`,
          )
        : ['–']),
      '',
    ].join('\n');
    await audit(ctx, req, { action: 'person.extract', targetUserId: id });
    return reply
      .type('text/plain; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', `attachment; filename="Auszug-${todayIn(config.TZ)}.txt"`)
      .send(text);
  });
}
