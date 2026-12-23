import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { settings } from '../db/schema.js';
import { updateRule } from './updates.js';

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe im Format #RRGGBB');

/** Plan 10.3 / 11: app name, two colours, logo. */
export const brandingSchema = z.object({
  appName: z.string().trim().min(1).max(40).default('FwZugsApp'),
  primaryColor: hexColor.default('#B3261E'),
  secondaryColor: hexColor.default('#2B2F36'),
  /** File name of the uploaded logo below UPLOAD_DIR/branding; null = built-in logo. */
  logo: z.string().nullable().default(null),
  /** Increased on every change, used to bust icon caches. */
  version: z.number().int().default(1),
});

/** Plan 10.3: a disabled module disappears from the interface; data stays. */
export const modulesSchema = z.object({
  chat: z.boolean().default(true),
  documents: z.boolean().default(true),
  attendance: z.boolean().default(true),
  todos: z.boolean().default(true),
});

/** Plan 7.1: what the Kader area of an event shows. Data of the other mode stays. */
export const planningSchema = z.object({
  mode: z.enum(['document', 'status']).default('document'),
});

/** Plan 5.2: what the event list shows. */
export const listSettingsSchema = z.object({
  avatars: z.boolean().default(true),
  subtitle: z.boolean().default(true),
  location: z.boolean().default(false),
  status: z.boolean().default(true),
  todos: z.boolean().default(true),
  birthdays: z.boolean().default(true),
});

/** Plan 10.3: the buttons on the page of a person, for everyone. */
export const contactSchema = z.object({
  call: z.boolean().default(true),
  sms: z.boolean().default(true),
  direct: z.boolean().default(true),
  mention: z.boolean().default(true),
});

export const userDefaultsSchema = z.object({
  theme: z.enum(['dark', 'light', 'system']).default('dark'),
  list: listSettingsSchema.prefault({}),
});

/** null = BACKUP_RETENTION_DAYS from .env (plan 14.4). */
export const backupSchema = z.object({
  keepDays: z.number().int().min(1).max(3650).nullable().default(null),
});

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Zeit im Format HH:MM');

/** Usual start and end times, offered with one tap when creating an event. */
export const eventTimesSchema = z.object({
  list: z
    .array(z.object({ start: clock, end: clock.nullable().default(null) }))
    .max(12)
    .default([]),
});

/** How far ahead the event list shows birthdays (set by the admin). */
export const birthdaysSchema = z.object({
  days: z.number().int().min(1).max(366).default(365),
});

export const updatesSchema = z.object({ rule: updateRule.default('patch') });

const SCHEMAS = {
  branding: brandingSchema,
  modules: modulesSchema,
  planning: planningSchema,
  contact: contactSchema,
  userDefaults: userDefaultsSchema,
  backup: backupSchema,
  updates: updatesSchema,
  eventTimes: eventTimesSchema,
  birthdays: birthdaysSchema,
} as const;

type Schemas = typeof SCHEMAS;
export type SettingKey = keyof Schemas;
export type SettingValue<K extends SettingKey> = z.infer<Schemas[K]>;

export async function getSetting<K extends SettingKey>(db: Db, key: K): Promise<SettingValue<K>> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  const parsed = SCHEMAS[key].safeParse(row?.value ?? {});
  // Invalid stored values fall back to the defaults instead of breaking the app
  return (parsed.success ? parsed.data : SCHEMAS[key].parse({})) as SettingValue<K>;
}

export async function setSetting<K extends SettingKey>(
  db: Db,
  key: K,
  value: SettingValue<K>,
): Promise<SettingValue<K>> {
  const parsed = SCHEMAS[key].parse(value) as SettingValue<K>;
  await db
    .insert(settings)
    .values({ key, value: parsed })
    .onConflictDoUpdate({ target: settings.key, set: { value: parsed, updatedAt: sql`now()` } });
  return parsed;
}
