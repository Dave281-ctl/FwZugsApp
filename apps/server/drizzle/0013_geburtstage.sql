ALTER TABLE "users" ADD COLUMN "birth_date" date;--> statement-breakpoint
-- Geburtstage sieht standardmässig das Kader
INSERT INTO "group_permissions" ("group", "permission") VALUES ('kader', 'people.birthdays') ON CONFLICT DO NOTHING;
