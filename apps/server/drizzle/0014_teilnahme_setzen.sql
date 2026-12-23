-- Teilnahme der Mannschaft setzt standardmässig das Kader
INSERT INTO "group_permissions" ("group", "permission") VALUES ('kader', 'events.respondFor') ON CONFLICT DO NOTHING;
