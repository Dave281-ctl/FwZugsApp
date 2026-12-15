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
  | 'specialization'
  | 'rankId'
  | 'email'
  | 'group'
  | 'isAdmin'
  | 'isActive';

export interface Person {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  drivingLicense: string | null;
  specialization: string | null;
  group: Group;
  isAdmin: boolean;
  isActive: boolean;
  sortOrder: number;
  rank: RankRef | null;
  avatarUrl: string | null;
  profileComplete: boolean;
  editable: EditableField[];
}

export interface Me extends Person {
  permissions: string[];
  settings: { theme: Theme; list: ListSettings };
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

export interface AppConfig {
  branding: Branding;
  modules: Modules;
}

export interface Device {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  revoked: boolean;
  current: boolean;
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
  urgency: 'wichtig' | 'dringend' | null;
  /** null: not invited */
  myStatus: Status | null;
  canRespond: boolean;
  kader: (PersonRef & { away: boolean })[];
}

export interface EventDetail extends EventItem {
  canEdit: boolean;
  participants: (PersonRef & { group: Group; status: Status; eventKader?: boolean })[];
  kaderArea?: { notes: string | null; canEditNotes: boolean };
  invite?: {
    inviteKader: boolean;
    inviteMannschaft: boolean;
    include: string[];
    exclude: string[];
    eventKader: string[];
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
