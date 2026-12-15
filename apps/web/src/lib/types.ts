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
  settings: { theme: Theme };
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
