export type Group = 'kader' | 'mannschaft';
export type Theme = 'dark' | 'light' | 'system';

export interface RankRef {
  id: string;
  name: string;
  short: string;
}

export interface Rank extends RankRef {
  defaultGroup: Group;
}

export type EditableField =
  | 'firstName'
  | 'lastName'
  | 'phone'
  | 'drivingLicense'
  | 'birthDate'
  | 'specialization'
  | 'rankId'
  | 'email'
  | 'group'
  | 'isAdmin'
  | 'isActive';

export interface Person {
  id: string;
  /** Contacts without login may have none. */
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  drivingLicense: string | null;
  specialization: string | null;
  /** Only for the person, admins and who may see birthdays. */
  birthDate: string | null;
  group: Group;
  isAdmin: boolean;
  isActive: boolean;
  /** false: contact entered by the Kader, is never notified. */
  hasLogin: boolean;
  sortOrder: number;
  rank: RankRef | null;
  avatarUrl: string | null;
  profileComplete: boolean;
  editable: EditableField[];
}

export interface Me extends Person {
  permissions: string[];
  settings: { theme: Theme; list: ListSettings };
  onboarded: boolean;
  /** On any device. */
  hasPush: boolean;
  /** Time for the monthly reminder (plan 9.7). */
  pushHint: boolean;
}

export interface Branding {
  appName: string;
  primaryColor: string;
  secondaryColor: string;
  logoUrl: string;
}

export interface Modules {
  chat: boolean;
  documents: boolean;
  attendance: boolean;
  todos: boolean;
}

/** Buttons on the page of a person, chosen by the admin for everyone. */
export interface ContactButtons {
  call: boolean;
  sms: boolean;
  direct: boolean;
  mention: boolean;
}

export type UpdateRule = 'off' | 'patch' | 'minor' | 'all';

export interface SystemInfo {
  version: string;
  updates: {
    rule: UpdateRule;
    /** The updater has asked within the last minutes. */
    active: boolean;
    /** There is a usable UPDATER_TOKEN. */
    configured: boolean;
    checkedAt: string | null;
    error: string | null;
    installing: string | null;
    newest: string | null;
    /** The updater has the image of the newest version. */
    installable: boolean;
    /** Release notes of the newest version on GitHub. */
    notes: string | null;
    /** What the rule installs next. */
    next: string | null;
    history: {
      id: string;
      from: string;
      to: string;
      ok: boolean;
      error: string | null;
      at: string;
    }[];
  };
  backups: {
    enabled: boolean;
    keepDays: number;
    list: { file: string; kind: string; size: number; at: string }[];
  };
}

export interface StorageInfo {
  database: number;
  chat: number;
  documents: number;
  other: number;
  backups: number;
  free: number | null;
}

export interface AppConfig {
  version: string;
  contact: ContactButtons;
  branding: Branding;
  modules: Modules;
  maxUploadMb: number;
}

export interface Device {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  revoked: boolean;
  current: boolean;
  push: boolean;
}

export interface Invitation {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  rank: RankRef;
  expiresAt: string;
  createdAt: string;
}

export interface ListSettings {
  avatars: boolean;
  subtitle: boolean;
  location: boolean;
  status: boolean;
  todos: boolean;
  /** Only for those who may see birthdays. */
  birthdays: boolean;
}

/** A birthday in the event list (people.birthdays). */
export interface Birthday {
  id: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  /** The day of the birthday. */
  date: string;
  age: number;
}

export interface Category {
  id: string;
  name: string;
  official: boolean;
  color: string;
  icon: string;
  iconUrl: string | null;
}

export type Status = 'offen' | 'dabei' | 'abgemeldet';

export interface PersonRef {
  id: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  rankShort: string | null;
  hasLogin: boolean;
}

export interface EventItem {
  id: string;
  title: string;
  subtitle: string | null;
  location: string | null;
  date: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  relevantFrom: string | null;
  relevantUntil: string | null;
  category: Category;
  /** Only the creator and the invited see it. */
  personal: boolean;
  /** Personal events only: who invites. */
  creator: PersonRef | null;
  urgency: 'wichtig' | 'dringend' | null;
  /** Only for the Kader, and only if the admin chose the planning status. */
  planning: { name: string; color: string; done: boolean } | null;
  /** null: not invited */
  myStatus: Status | null;
  canRespond: boolean;
  /** Empty for those who may not see who of the Kader comes. Personal events: all the others. */
  kader: (PersonRef & { away: boolean })[];
  responsible: (PersonRef & { away: boolean })[];
}

export interface DocumentInfo {
  name: string;
  size: number;
  createdAt: string;
  uploadedBy: PersonRef | null;
  isPdf?: boolean;
}

export interface KaderDocumentInfo extends DocumentInfo {
  version: number;
}

export interface PlanningStatusDef {
  id: string;
  name: string;
  color: string;
  done: boolean;
  active: boolean;
}

export interface PlanningInfo {
  status: PlanningStatusDef | null;
  changedAt: string | null;
  changedBy: PersonRef | null;
}

/** privat: creator and assignee. kader: also the whole Kader and the Termin-Kader. */
export type TodoVisibility = 'privat' | 'kader';

export interface Todo {
  id: string;
  text: string;
  assignee: PersonRef | null;
  creator: PersonRef | null;
  dueDate: string | null;
  done: boolean;
  visibility: TodoVisibility;
  event: { id: string; title: string; date: string | null } | null;
  /** Termin-Kader who see it as well; only the Kader learns this. */
  helpers: PersonRef[];
  canEdit: boolean;
  canCheck: boolean;
}

/** What the form offers: persons this person may choose, and events. */
export interface TodoOptions {
  people: PersonRef[];
  events: {
    id: string;
    title: string;
    date: string | null;
    personal: boolean;
    helpers: PersonRef[];
    /** Of the people above, those who see the event. */
    visibleTo: string[];
  }[];
}

/** Own ToDo; in the event list only those with a due date. */
export interface MyTodo {
  id: string;
  text: string;
  dueDate: string | null;
  eventTitle: string | null;
}

export type Round = 'start' | 'end';

export interface AttendanceList {
  title: string;
  people: (PersonRef & { group: Group; declined: boolean } & Record<Round, boolean>)[];
  visitors: ({ id: string; name: string } & Record<Round, boolean>)[];
}

export interface EventDetail extends EventItem {
  /** null: switched off. Only those this person sees. */
  todos: Todo[] | null;
  /** This person keeps the attendance list. */
  attendance: boolean;
  /** Guests on the attendance list; null: there is none. */
  visitors: number | null;
  canEdit: boolean;
  participants: (PersonRef & {
    group: Group;
    status: Status;
    eventKader?: boolean;
    responsible?: boolean;
    /** The viewer may set the answer (Kader for the Mannschaft, admin for all). */
    canSet: boolean;
  })[];
  teamPdf: DocumentInfo | null;
  canEditTeamPdf: boolean;
  kaderArea?: {
    notes: string | null;
    canEdit: boolean;
    /** What the admin chose (plan 7.1); null = documents are switched off. */
    mode: 'document' | 'status' | null;
    documents?: KaderDocumentInfo[];
    planning?: PlanningInfo;
  };
  invite?: {
    inviteKader: boolean;
    inviteMannschaft: boolean;
    include: string[];
    exclude: string[];
    eventKader: string[];
    responsible: string[];
  };
}

export type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'select';
export type FieldValue = string | number | boolean | null;

export interface CustomFieldDef {
  id: string;
  name: string;
  type: FieldType;
  options: string[];
  visibility: 'all' | 'kader' | 'admin';
}

export interface CustomField extends Omit<CustomFieldDef, 'visibility'> {
  value: FieldValue;
  editable: boolean;
}

export type ChatType = 'zug' | 'kader' | 'group' | 'direct' | 'thread';

export interface LastMessage {
  seq: number;
  author: string | null;
  own: boolean;
  text: string;
  kind: 'text' | 'event' | 'poll';
  files: number;
  deleted: boolean;
  at: string;
}

export interface ChatItem {
  id: string;
  type: ChatType;
  title: string;
  person: PersonRef | null;
  date: string | null;
  last: (LastMessage & { thread: string | null }) | null;
  activityAt: string;
  unread: number;
  mentioned: boolean;
}

export interface EventCardInfo {
  id: string;
  title: string;
  date: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  category: Category;
}

export interface ThreadInfo {
  id: string;
  event: EventCardInfo;
  count: number;
  unread: number;
  last: LastMessage;
}

export interface ChatDetail {
  id: string;
  type: ChatType;
  title: string;
  person: PersonRef | null;
  unread: number;
  readSeq: number;
  canWrite: boolean;
  canManage: boolean;
  isOwner: boolean;
  members: (PersonRef & { readSeq: number })[];
  thread: { event: EventCardInfo; parentType: 'zug' | 'kader'; parentId: string | null } | null;
  threads: ThreadInfo[];
}

export interface Attachment {
  id: string;
  isImage: boolean;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  lat: number | null;
  lon: number | null;
  takenAt: string | null;
}

export interface MediaItem extends Attachment {
  chatId: string;
  messageId: string;
  sentAt: string;
  author: string | null;
}

export interface Message {
  id: string;
  seq: number;
  chatId: string;
  kind: 'text' | 'event' | 'poll';
  author: PersonRef | null;
  text: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  canDelete: boolean;
  mentions: PersonRef[];
  reactions: { emoji: string; person: PersonRef }[];
  attachments: Attachment[];
  replyTo: {
    id: string;
    seq: number;
    author: PersonRef | null;
    text: string;
    kind: 'text' | 'event' | 'poll';
    files: number;
    deleted: boolean;
  } | null;
  poll: {
    multiple: boolean;
    closed: boolean;
    options: { text: string; voters: PersonRef[] }[];
  } | null;
  event: EventCardInfo | null;
  /** Only in the answer to sending. */
  held?: Held;
}

/** Who gets the notification later (plan 9.5). */
export interface Held {
  quiet: { at: string; people: PersonRef[] }[];
  absent: { until: string; person: PersonRef }[];
}

export type MessageScope = 'all' | 'mentions' | 'off';
interface Channels {
  push: boolean;
  mail: boolean;
}

export interface NotifySettings {
  types: {
    invite: Channels;
    changed: Channels;
    reminder: Channels;
    todo: Channels;
    message: { push: MessageScope; mail: MessageScope };
  };
  reminders: { dayBefore: string | null; hoursBefore: number | null };
  quiet: { enabled: boolean; from: string; until: string };
}

export interface Absence {
  id: string;
  fromDay: string;
  toDay: string;
}

export interface EventThread {
  kind: 'zug' | 'kader';
  id: string | null;
  count: number;
  unread: number;
}
