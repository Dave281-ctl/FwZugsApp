-- Vorbelegung M1 (Plan 3.1, 3.2). Der Admin kann alles danach ändern.

-- Dienstgrade der Schweizer Feuerwehr mit Standard-Gruppe
INSERT INTO "ranks" ("name", "short", "sort_order", "default_group") VALUES
  ('Rekrut', 'Rekr', 10, 'mannschaft'),
  ('Soldat', 'Sdt', 20, 'mannschaft'),
  ('Gefreiter', 'Gfr', 30, 'mannschaft'),
  ('Korporal', 'Kpl', 40, 'kader'),
  ('Wachtmeister', 'Wm', 50, 'kader'),
  ('Fourier', 'Four', 60, 'kader'),
  ('Feldweibel', 'Fw', 70, 'kader'),
  ('Adjutant Unteroffizier', 'Adj Uof', 80, 'kader'),
  ('Leutnant', 'Lt', 90, 'kader'),
  ('Oberleutnant', 'Oblt', 100, 'kader'),
  ('Hauptmann', 'Hptm', 110, 'kader'),
  ('Major', 'Maj', 120, 'kader'),
  ('Oberstleutnant', 'Oberstlt', 130, 'kader');
--> statement-breakpoint

-- Rechte-Matrix (Standard): Schlüssel siehe apps/server/src/lib/permissions.ts
INSERT INTO "group_permissions" ("group", "permission") VALUES
  ('kader', 'events.create'),
  ('kader', 'events.kaderArea'),
  ('kader', 'todos.manage'),
  ('kader', 'attendance.manage'),
  ('kader', 'chat.kader'),
  ('kader', 'chats.create'),
  ('kader', 'users.invite'),
  ('kader', 'people.editMannschaft'),
  ('kader', 'people.kaderNotes'),
  ('mannschaft', 'chats.create');
--> statement-breakpoint

-- Ein bereits angelegter Erst-Admin gehört zum Kader
UPDATE "users" SET "group" = 'kader' WHERE "is_admin" = true;
