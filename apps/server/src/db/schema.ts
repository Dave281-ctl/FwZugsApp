import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

/** Plan 3.1: every person is either Kader or Mannschaft. */
export const groupEnum = pgEnum('user_group', ['kader', 'mannschaft']);
export type Group = (typeof groupEnum.enumValues)[number];

export const ranks = pgTable('ranks', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  short: text('short').notNull(),
  sortOrder: integer('sort_order').notNull(),
  /** Group a person gets automatically when this rank is set. */
  defaultGroup: groupEnum('default_group').notNull(),
  createdAt: createdAt(),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Always stored in lower case; also the login. */
    email: text('email').notNull(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    rankId: uuid('rank_id').references(() => ranks.id, { onDelete: 'restrict' }),
    group: groupEnum('group').notNull().default('mannschaft'),
    isAdmin: boolean('is_admin').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    phone: text('phone'),
    drivingLicense: text('driving_license'),
    specialization: text('specialization'),
    /** File name below UPLOAD_DIR/avatars. */
    avatar: text('avatar'),
    /** Admin-defined order (plan 3.1), used everywhere persons are listed. */
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`)],
);

export type Theme = 'dark' | 'light' | 'system';
export type IcalEvents = 'none' | 'unofficial' | 'all';
export interface ListSettings {
  avatars: boolean;
  subtitle: boolean;
  location: boolean;
  status: boolean;
}

export const userSettings = pgTable('user_settings', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: text('theme').$type<Theme>().notNull().default('dark'),
  /** What the event list shows (plan 5.2); null = defaults of the admin. */
  list: jsonb('list').$type<ListSettings>(),
  /** Calendar subscription (plan 5.4): 0 = off, increased to invalidate the old link. */
  icalVersion: integer('ical_version').notNull().default(0),
  icalEnabled: boolean('ical_enabled').notNull().default(false),
  icalEvents: text('ical_events').$type<IcalEvents>().notNull().default('unofficial'),
  icalTodos: boolean('ical_todos').notNull().default(true),
  updatedAt: updatedAt(),
});

/** Plan 4.4/4.5: a session is a device. Only the hash of the token is stored. */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    deviceLabel: text('device_label').notNull(),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Set when the device was logged out; the row stays visible in the list. */
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const loginCodes = pgTable(
  'login_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('login_codes_email_idx').on(t.email, t.createdAt)],
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    rankId: uuid('rank_id')
      .notNull()
      .references(() => ranks.id, { onDelete: 'restrict' }),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('invitations_email_idx').on(t.email)],
);

/** Plan 3.2: permission matrix per group (a row means "allowed"). Admins have all. */
export const groupPermissions = pgTable(
  'group_permissions',
  {
    group: groupEnum('group').notNull(),
    permission: text('permission').notNull(),
  },
  (t) => [primaryKey({ columns: [t.group, t.permission] })],
);

/** Plan 3.2: permissions granted to single persons on top of their group. */
export const userPermissions = pgTable(
  'user_permissions',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.permission] })],
);

/** Global settings (branding, modules, defaults); value shape is defined in lib/settings.ts. */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: updatedAt(),
});

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetUserId: uuid('target_user_id').references(() => users.id, { onDelete: 'cascade' }),
    data: jsonb('data'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_log_created_idx').on(t.createdAt)],
);

// --- Events (plan 5.2–5.4) ---

export const eventCategories = pgTable('event_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  official: boolean('official').notNull().default(true),
  color: text('color').notNull(),
  /** Key of the built-in icon library (web app). */
  icon: text('icon').notNull().default('star'),
  /** Own icon: file name below UPLOAD_DIR/category-icons, wins over `icon`. */
  iconFile: text('icon_file'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
});

/**
 * Dates and times are stored as local values (time zone of the app), so an exercise
 * at 19:30 stays at 19:30 when daylight saving time changes.
 */
export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => eventCategories.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    location: text('location'),
    date: date('date'),
    endDate: date('end_date'),
    startTime: time('start_time'),
    endTime: time('end_time'),
    /** Only for events without a date. */
    relevantFrom: date('relevant_from'),
    relevantUntil: date('relevant_until'),
    /** Whole groups are invited dynamically: people who join later are included. */
    inviteKader: boolean('invite_kader').notNull().default(false),
    inviteMannschaft: boolean('invite_mannschaft').notNull().default(false),
    kaderNotes: text('kader_notes'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('events_date_idx').on(t.date),
    check(
      'events_date_or_relevant',
      sql`${t.date} is not null or (${t.relevantFrom} is not null and ${t.relevantUntil} is not null)`,
    ),
  ],
);

export const inclusionEnum = pgEnum('participant_inclusion', ['group', 'in', 'out']);
export const statusEnum = pgEnum('participant_status', ['offen', 'dabei', 'abgemeldet']);
export type ParticipantStatus = (typeof statusEnum.enumValues)[number];

/** Only deviations from the invited groups and answers; see lib/events.ts. */
export const eventParticipants = pgTable(
  'event_participants',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    inclusion: inclusionEnum('inclusion').notNull().default('group'),
    status: statusEnum('status').notNull().default('offen'),
    /** Termin-Kader (plan 3.1): counts as Kader for this event only. */
    eventKader: boolean('event_kader').notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.userId] }),
    index('event_participants_user_idx').on(t.userId),
  ],
);

// --- Custom person fields (plan 10.1) and Kader notes (plan 3.3) ---

export const fieldTypeEnum = pgEnum('custom_field_type', [
  'text',
  'number',
  'date',
  'boolean',
  'select',
]);
export const visibilityEnum = pgEnum('custom_field_visibility', ['all', 'kader', 'admin']);

export const customFields = pgTable('user_custom_fields', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  type: fieldTypeEnum('type').notNull(),
  options: jsonb('options').$type<string[]>().notNull().default([]),
  visibility: visibilityEnum('visibility').notNull().default('all'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
});

export const customFieldValues = pgTable(
  'custom_field_values',
  {
    fieldId: uuid('field_id')
      .notNull()
      .references(() => customFields.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    value: jsonb('value').$type<string | number | boolean>().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.fieldId, t.userId] })],
);

export const kaderNotes = pgTable('kader_notes', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt(),
});

export const kaderNotesLog = pgTable(
  'kader_notes_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    oldValue: text('old_value').notNull(),
    newValue: text('new_value').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('kader_notes_log_user_idx').on(t.userId, t.createdAt)],
);
