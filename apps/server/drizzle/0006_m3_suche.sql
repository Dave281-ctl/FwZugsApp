-- Search (plan 7): tolerates umlauts and typos. Both extensions are «trusted»,
-- the owner of the database may create them.
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;--> statement-breakpoint
-- «Übung», «uebung» and «ubung» all become «ubung». Immutable, so it can be indexed.
CREATE FUNCTION public.fw_norm(value text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$
    SELECT replace(replace(replace(
      public.unaccent('public.unaccent'::regdictionary, lower(value)),
      'ae', 'a'), 'oe', 'o'), 'ue', 'u')
  $$;--> statement-breakpoint
CREATE INDEX messages_search_idx ON messages
  USING gin (public.fw_norm("text") public.gin_trgm_ops) WHERE deleted_at IS NULL;
