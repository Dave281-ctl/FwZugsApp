-- Plan 7.1: planning statuses to start with. The admin can change all of them.
INSERT INTO planning_statuses (name, color, done, sort_order) VALUES
  ('Offen', '#8a9099', false, 10),
  ('In Planung', '#d98a1f', false, 20),
  ('Zur Prüfung', '#3b82d6', false, 30),
  ('Bereit', '#2fa36b', true, 40);--> statement-breakpoint
UPDATE events SET planning_status_id = (SELECT id FROM planning_statuses WHERE sort_order = 10);--> statement-breakpoint
-- Search in the contents, see 0006
CREATE INDEX document_versions_search_idx ON document_versions
  USING gin (public.fw_norm("text") public.gin_trgm_ops);--> statement-breakpoint
CREATE INDEX team_pdfs_search_idx ON team_pdfs
  USING gin (public.fw_norm("text") public.gin_trgm_ops);
