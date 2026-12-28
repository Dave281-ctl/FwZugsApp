import { sql } from 'drizzle-orm';
import type { NotifySettings } from '../lib/notifySettings.js';
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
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
  type AnyPgColumn,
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
    /** Always stored in lower case; also the login. Contacts may have none. */
    email: text('email'),
    /** false = contact only, entered by the Kader: listed, never notified, cannot log in. */
    hasLogin: boolean('has_login').notNull().default(true),
    firstName: text('first_name'),
    lastName: text('last_name'),
    rankId: uuid('rank_id').references(() => ranks.id, { onDelete: 'restrict' }),
    group: groupEnum('group').notNull().default('mannschaft'),
    isAdmin: boolean('is_admin').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    phone: text('phone'),
    drivingLicense: text('driving_license'),
    specialization: text('specialization'),
    /** Only the person, admins and who may see birthdays (people.birthdays) see it. */
    birthDate: date('birth_date', { mode: 'string' }),
    /** File name below UPLOAD_DIR/avatars. */
    avatar: text('avatar'),
    /** Cleaned original of the picture (same folder), to choose the part again later. */
    avatarSource: text('avatar_source'),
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
  todos: boolean;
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
  /** Plan 9 and 10.2, see lib/notifySettings.ts; null = defaults. */
  notify: jsonb('notify').$type<NotifySettings>(),
  /** Onboarding finished or skipped (plan 12). */
  onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
  /** Last friendly reminder to switch on push (plan 9.7). */
  pushHintAt: timestamp('push_hint_at', { withTimezone: true }),
  updatedAt: updatedAt(),
});

/** Plan 9.4: no push and no mail from the first to the last day. */
export const absences = pgTable(
  'absences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fromDay: date('from_day').notNull(),
    toDay: date('to_day').notNull(),
    /** The summary afterwards was sent, or there was nothing to tell. */
    summarizedAt: timestamp('summarized_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('absences_user_idx').on(t.userId),
    check('absences_order', sql`${t.toDay} >= ${t.fromDay}`),
  ],
);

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

/** Stages of planning an exercise, defined by the admin (plan 7.1). */
export const planningStatuses = pgTable('planning_statuses', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  /** «Abgeschlossen»: the planning is finished. */
  done: boolean('done').notNull().default(false),
  /** Inactive ones stay on their events, but cannot be chosen any more. */
  active: boolean('active').notNull().default(true),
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
    /** Only personal events have none. */
    categoryId: uuid('category_id').references(() => eventCategories.id, { onDelete: 'restrict' }),
    /** Plan 20.4: seen by the creator and the invited only, not even by the Kader or admins. */
    personal: boolean('personal').notNull().default(false),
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
    /** Plan 7.1; set to the first status when the event is created. */
    planningStatusId: uuid('planning_status_id').references(() => planningStatuses.id, {
      onDelete: 'restrict',
    }),
    planningChangedBy: uuid('planning_changed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    planningChangedAt: timestamp('planning_changed_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('events_date_idx').on(t.date),
    check('events_category', sql`${t.personal} = (${t.categoryId} is null)`),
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
    /** Responsible for the event: shown with a ring in the list. */
    responsible: boolean('responsible').notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.userId] }),
    index('event_participants_user_idx').on(t.userId),
  ],
);

// --- Documents of events (plan 7) ---

const documentFile = () => ({
  /** Random file name below UPLOAD_DIR/documents. */
  file: text('file').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  /** Extracted text for the search; null if there is none (e.g. scans). */
  text: text('text'),
  uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

/** Kader document: every upload is a new version, all of them stay. */
export const documentVersions = pgTable(
  'document_versions',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    ...documentFile(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.version] })],
);

/** PDF for everyone who sees the event; a new one replaces the old one. */
export const teamPdfs = pgTable('team_pdfs', {
  eventId: uuid('event_id')
    .primaryKey()
    .references(() => events.id, { onDelete: 'cascade' }),
  ...documentFile(),
});

// --- ToDos and attendance (plan 8) ---

/** privat: creator and assignee. kader: also the whole Kader and the Termin-Kader (plan 20.3). */
export const todoVisibilityEnum = pgEnum('todo_visibility', ['privat', 'kader']);
export type TodoVisibility = (typeof todoVisibilityEnum.enumValues)[number];

export const todos = pgTable(
  'todos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Optional: open ToDos outlive their event. */
    eventId: uuid('event_id').references(() => events.id, { onDelete: 'set null' }),
    visibility: todoVisibilityEnum('visibility').notNull().default('privat'),
    text: text('text').notNull(),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    dueDate: date('due_date'),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('todos_event_idx').on(t.eventId),
    index('todos_assignee_idx').on(t.assigneeId),
    index('todos_created_by_idx').on(t.createdBy),
  ],
);

/** Only who was ticked at least once, and visitors (no userId, only a name). */
export const attendanceEntries = pgTable(
  'attendance_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    visitor: text('visitor'),
    atStart: boolean('at_start').notNull().default(false),
    atEnd: boolean('at_end').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('attendance_entries_person_idx').on(t.eventId, t.userId),
    check('attendance_entries_who', sql`(${t.userId} is null) <> (${t.visitor} is null)`),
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

// --- Chat (plan 6) ---

export const chatTypeEnum = pgEnum('chat_type', ['zug', 'kader', 'group', 'direct', 'thread']);
export type ChatType = (typeof chatTypeEnum.enumValues)[number];

export const chats = pgTable(
  'chats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: chatTypeEnum('type').notNull(),
    /** Groups only. */
    name: text('name'),
    /** Threads: the Zug or Kader chat they belong to, and their event (plan 6.2). */
    parentChatId: uuid('parent_chat_id').references((): AnyPgColumn => chats.id, {
      onDelete: 'cascade',
    }),
    eventId: uuid('event_id').references(() => events.id, { onDelete: 'cascade' }),
    /** Direct chats: both user ids, sorted. Makes sure there is only one per pair. */
    directKey: text('direct_key'),
    /** Groups: this person may remove others. */
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('chats_fixed_idx')
      .on(t.type)
      .where(sql`${t.type} in ('zug', 'kader')`),
    uniqueIndex('chats_direct_idx').on(t.directKey),
    uniqueIndex('chats_thread_idx').on(t.parentChatId, t.eventId),
    check(
      'chats_thread_check',
      sql`(${t.type} = 'thread') = (${t.parentChatId} is not null and ${t.eventId} is not null)`,
    ),
  ],
);

/** Groups and direct chats only. Access to the others follows from permissions. */
export const chatMembers = pgTable(
  'chat_members',
  {
    chatId: uuid('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Earlier messages are readable, but do not count as unread. */
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.chatId, t.userId] }),
    index('chat_members_user_idx').on(t.userId),
  ],
);

/** Everything up to this message has been read. */
export const chatReads = pgTable(
  'chat_reads',
  {
    chatId: uuid('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadSeq: bigint('last_read_seq', { mode: 'number' }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.userId] })],
);

export const messageKindEnum = pgEnum('message_kind', ['text', 'event', 'poll']);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Order of all messages; also used for paging and «read up to». */
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    chatId: uuid('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    kind: messageKindEnum('kind').notNull().default('text'),
    text: text('text').notNull().default(''),
    mentions: jsonb('mentions').$type<string[]>().notNull().default([]),
    replyToId: uuid('reply_to_id').references((): AnyPgColumn => messages.id, {
      onDelete: 'set null',
    }),
    /** Event card (plan 6.2). */
    eventId: uuid('event_id').references(() => events.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    /** Deleted messages keep their place, but their content is erased. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('messages_seq_idx').on(t.seq),
    index('messages_chat_idx').on(t.chatId, t.seq),
    index('messages_event_idx').on(t.eventId),
  ],
);

/** One reaction per person and message (plan 6.3). */
export const messageReactions = pgTable(
  'message_reactions',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    emoji: text('emoji').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);

/** The question is the text of the message. */
export const polls = pgTable('polls', {
  messageId: uuid('message_id')
    .primaryKey()
    .references(() => messages.id, { onDelete: 'cascade' }),
  options: jsonb('options').$type<string[]>().notNull(),
  multiple: boolean('multiple').notNull().default(false),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});

export const pollVotes = pgTable(
  'poll_votes',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => polls.messageId, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Index into polls.options. */
    option: integer('option').notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId, t.option] })],
);

/** Photos and files. The original stays byte-identical, including EXIF and GPS (plan 6.4). */
export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    chatId: uuid('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    /** Null between the upload and sending the message. */
    messageId: uuid('message_id').references(() => messages.id, { onDelete: 'cascade' }),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    sortOrder: integer('sort_order').notNull().default(0),
    isImage: boolean('is_image').notNull(),
    /** Random file name below UPLOAD_DIR/chat; previews add a suffix. */
    file: text('file').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    lat: doublePrecision('lat'),
    lon: doublePrecision('lon'),
    /** Local time of the camera, e.g. 2026-12-15T19:30:00. */
    takenAt: text('taken_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('attachments_message_idx').on(t.messageId),
    index('attachments_chat_idx').on(t.chatId, t.createdAt),
  ],
);

// --- Notifications (plan 9) ---

/** Web push of one device. Ends with its session. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id')
    .notNull()
    .unique()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
});

export type NotificationType =
  'invite' | 'changed' | 'cancelled' | 'message' | 'reminder' | 'todo' | 'summary' | 'test';

/**
 * Queue and log in one: one row per person and channel. The text is only put together
 * when it is sent, so contents of chats are not stored a second time.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<NotificationType>().notNull(),
    channel: text('channel').$type<'push' | 'mail'>().notNull(),
    /** Several waiting ones of the same group become a single notification. */
    groupKey: text('group_key').notNull(),
    /** Makes sure that a reminder exists only once. */
    dedupeKey: text('dedupe_key').unique(),
    eventId: uuid('event_id').references(() => events.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id').references(() => messages.id, { onDelete: 'cascade' }),
    data: jsonb('data').$type<Record<string, string | number | null>>(),
    state: text('state').$type<'pending' | 'done' | 'skipped'>().notNull().default('pending'),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_pending_idx')
      .on(t.dueAt)
      .where(sql`${t.state} = 'pending'`),
    index('notifications_group_idx').on(t.userId, t.groupKey),
  ],
);

/** Plan 9.6: one row per device (push) or mail. */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    /** Also the secret with which the device confirms that it was shown. */
    id: uuid('id').primaryKey().defaultRandom(),
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    device: text('device'),
    status: text('status')
      .$type<'sending' | 'sent' | 'delivered' | 'failed'>()
      .notNull()
      .default('sending'),
    error: text('error'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('notification_deliveries_notification_idx').on(t.notificationId),
    index('notification_deliveries_created_idx').on(t.createdAt),
  ],
);

// --- Operation (plan 14) ---

/** What the updater did. */
export const updateHistory = pgTable('update_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  fromVersion: text('from_version').notNull(),
  toVersion: text('to_version').notNull(),
  ok: boolean('ok').notNull(),
  error: text('error'),
  createdAt: createdAt(),
});
