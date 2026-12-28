CREATE TYPE "public"."todo_visibility" AS ENUM('privat', 'kader');--> statement-breakpoint
ALTER TABLE "todos" DROP CONSTRAINT "todos_event_id_events_id_fk";
--> statement-breakpoint
ALTER TABLE "todos" ALTER COLUMN "event_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "todos" ADD COLUMN "visibility" "todo_visibility" DEFAULT 'privat' NOT NULL;--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "todos_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "todos_created_by_idx" ON "todos" USING btree ("created_by");--> statement-breakpoint
-- Bisherige ToDos sieht weiterhin das ganze Kader (Plan 20.3)
UPDATE "todos" SET "visibility" = 'kader';
--> statement-breakpoint
-- Zuweisen ist neu ein eigenes Recht: Wer bisher ToDos verwalten durfte, behält es
INSERT INTO "group_permissions" ("group", "permission")
  SELECT "group", 'todos.assign' FROM "group_permissions" WHERE "permission" = 'todos.manage' ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "user_permissions" ("user_id", "permission")
  SELECT "user_id", 'todos.assign' FROM "user_permissions" WHERE "permission" = 'todos.manage' ON CONFLICT DO NOTHING;
