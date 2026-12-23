import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requireUser } from '../auth/session.js';
import { audit, type Ctx } from '../context.js';
import {
  groupPermissions,
  invitations,
  ranks,
  sessions,
  userPermissions,
  users,
} from '../db/schema.js';
import { HttpError, parse, requiredText } from '../lib/http.js';
import { processLogo } from '../lib/images.js';
import { isPermission, PERMISSIONS, PERMISSION_KEYS } from '../lib/permissions.js';
import {
  brandingSchema,
  contactSchema,
  birthdaysSchema,
  getSetting,
  modulesSchema,
  planningSchema,
  setSetting,
  userDefaultsSchema,
} from '../lib/settings.js';
import { deviceDto, pushSessions } from './me.js';

const idParam = z.object({ id: z.uuid() });
const permissionList = z
  .array(z.string())
  .transform((list) => [...new Set(list.filter(isPermission))]);

export function registerAdminRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const brandingDir = join(config.UPLOAD_DIR, 'branding');

  // --- Ranks (plan 3.1). Readable for all logged-in persons (forms). ---

  app.get('/api/ranks', async (req) => {
    requireUser(req);
    const rows = await db.select().from(ranks).orderBy(asc(ranks.sortOrder), asc(ranks.name));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      short: r.short,
      defaultGroup: r.defaultGroup,
    }));
  });

  const rankBody = z.object({
    name: requiredText(60),
    short: requiredText(15),
    defaultGroup: z.enum(['kader', 'mannschaft']),
  });

  app.post('/api/admin/ranks', async (req) => {
    requireAdmin(req);
    const body = parse(rankBody, req.body);
    const [last] = await db
      .select({ max: sql<number>`coalesce(max(${ranks.sortOrder}), 0)::int` })
      .from(ranks);
    const [rank] = await db
      .insert(ranks)
      .values({ ...body, sortOrder: (last?.max ?? 0) + 10 })
      .returning();
    return rank;
  });

  app.patch('/api/admin/ranks/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const body = parse(rankBody.partial(), req.body);
    const [rank] = await db.update(ranks).set(body).where(eq(ranks.id, id)).returning();
    if (!rank) throw new HttpError(404, 'Dienstgrad nicht gefunden');
    return rank;
  });

  app.delete('/api/admin/ranks/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const [used] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(eq(users.rankId, id));
    const [invited] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(invitations)
      .where(eq(invitations.rankId, id));
    if ((used?.count ?? 0) > 0 || (invited?.count ?? 0) > 0) {
      throw new HttpError(
        409,
        'Der Dienstgrad wird noch verwendet und kann nicht gelöscht werden.',
      );
    }
    await db.delete(ranks).where(eq(ranks.id, id));
    return { ok: true };
  });

  app.put('/api/admin/ranks/order', async (req) => {
    requireAdmin(req);
    const { ids } = parse(z.object({ ids: z.array(z.uuid()).max(200) }), req.body);
    await db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx
          .update(ranks)
          .set({ sortOrder: (i + 1) * 10 })
          .where(eq(ranks.id, id));
      }
    });
    return { ok: true };
  });

  // --- Order of persons (plan 3.1) ---

  app.put('/api/admin/people/order', async (req) => {
    requireAdmin(req);
    const { ids } = parse(z.object({ ids: z.array(z.uuid()).max(500) }), req.body);
    await db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx
          .update(users)
          .set({ sortOrder: i + 1 })
          .where(eq(users.id, id));
      }
    });
    return { ok: true };
  });

  // --- Permission matrix (plan 3.2) and individual grants ---

  app.get('/api/admin/permissions', async (req) => {
    requireAdmin(req);
    const rows = await db.select().from(groupPermissions);
    return {
      permissions: PERMISSION_KEYS.map((key) => ({ key, label: PERMISSIONS[key] })),
      kader: rows.filter((r) => r.group === 'kader').map((r) => r.permission),
      mannschaft: rows.filter((r) => r.group === 'mannschaft').map((r) => r.permission),
    };
  });

  app.put('/api/admin/permissions', async (req) => {
    requireAdmin(req);
    const body = parse(z.object({ kader: permissionList, mannschaft: permissionList }), req.body);
    await db.transaction(async (tx) => {
      await tx.delete(groupPermissions);
      const values = [
        ...body.kader.map((permission) => ({ group: 'kader' as const, permission })),
        ...body.mannschaft.map((permission) => ({ group: 'mannschaft' as const, permission })),
      ];
      if (values.length > 0) await tx.insert(groupPermissions).values(values);
    });
    await audit(ctx, req, { action: 'permissions.update', data: body });
    return { ok: true };
  });

  app.get('/api/admin/users/:id/permissions', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const rows = await db
      .select({ p: userPermissions.permission })
      .from(userPermissions)
      .where(eq(userPermissions.userId, id));
    return { permissions: rows.map((r) => r.p).filter(isPermission) };
  });

  app.put('/api/admin/users/:id/permissions', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { permissions } = parse(z.object({ permissions: permissionList }), req.body);
    await db.transaction(async (tx) => {
      await tx.delete(userPermissions).where(eq(userPermissions.userId, id));
      if (permissions.length > 0) {
        await tx
          .insert(userPermissions)
          .values(permissions.map((permission) => ({ userId: id, permission })));
      }
    });
    await audit(ctx, req, {
      action: 'person.permissions',
      targetUserId: id,
      data: { permissions },
    });
    return { permissions };
  });

  // --- Settings: modules, defaults, branding (plan 10.3) ---

  app.get('/api/admin/settings', async (req) => {
    requireAdmin(req);
    const [branding, modules, planning, contact, userDefaults, birthdays] = await Promise.all([
      getSetting(db, 'branding'),
      getSetting(db, 'modules'),
      getSetting(db, 'planning'),
      getSetting(db, 'contact'),
      getSetting(db, 'userDefaults'),
      getSetting(db, 'birthdays'),
    ]);
    return { branding, modules, planning, contact, userDefaults, birthdays };
  });

  app.put('/api/admin/settings/modules', async (req) => {
    requireAdmin(req);
    return setSetting(db, 'modules', parse(modulesSchema, req.body));
  });

  app.put('/api/admin/settings/planning', async (req) => {
    requireAdmin(req);
    return setSetting(db, 'planning', parse(planningSchema, req.body));
  });

  app.put('/api/admin/settings/contact', async (req) => {
    requireAdmin(req);
    await setSetting(db, 'contact', parse(contactSchema, req.body));
    return { ok: true };
  });

  app.put('/api/admin/settings/birthdays', async (req) => {
    requireAdmin(req);
    return setSetting(db, 'birthdays', parse(birthdaysSchema, req.body));
  });

  app.put('/api/admin/settings/user-defaults', async (req) => {
    requireAdmin(req);
    return setSetting(db, 'userDefaults', parse(userDefaultsSchema, req.body));
  });

  app.put('/api/admin/branding', async (req) => {
    requireAdmin(req);
    const body = parse(
      brandingSchema.pick({ appName: true, primaryColor: true, secondaryColor: true }),
      req.body,
    );
    const current = await getSetting(db, 'branding');
    return setSetting(db, 'branding', { ...current, ...body, version: current.version + 1 });
  });

  app.put('/api/admin/branding/logo', async (req) => {
    requireAdmin(req);
    const file = await req.file({ limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
    if (!file) throw new HttpError(400, 'Kein Bild erhalten');
    const png = await processLogo(await file.toBuffer());
    const current = await getSetting(db, 'branding');
    const version = current.version + 1;
    const name = `logo-${version}.png`;
    await mkdir(brandingDir, { recursive: true });
    await writeFile(join(brandingDir, name), png);
    if (current.logo) await unlink(join(brandingDir, current.logo)).catch(() => {});
    return setSetting(db, 'branding', { ...current, logo: name, version });
  });

  app.delete('/api/admin/branding/logo', async (req) => {
    requireAdmin(req);
    const current = await getSetting(db, 'branding');
    if (current.logo) await unlink(join(brandingDir, current.logo)).catch(() => {});
    return setSetting(db, 'branding', { ...current, logo: null, version: current.version + 1 });
  });

  // --- Devices of all persons (plan 4.5) ---

  app.get('/api/admin/devices', async (req) => {
    const admin = requireAdmin(req);
    const rows = await db
      .select({
        session: sessions,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        userId: users.id,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .orderBy(asc(users.sortOrder), desc(sessions.lastUsedAt));
    const push = await pushSessions(db);
    return rows.map((r) => ({
      ...deviceDto(r.session, push, admin.sessionId),
      user: { id: r.userId, firstName: r.firstName, lastName: r.lastName, email: r.email },
    }));
  });

  /** «Abmelden»: the session ends, the device stays in the list. */
  app.post('/api/admin/devices/:id/logout', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, id));
    return { ok: true };
  });

  /** «Löschen»: session and, with it, its push subscription are removed. */
  app.delete('/api/admin/devices/:id', async (req) => {
    requireAdmin(req);
    const { id } = parse(idParam, req.params);
    await db.delete(sessions).where(inArray(sessions.id, [id]));
    return { ok: true };
  });
}
