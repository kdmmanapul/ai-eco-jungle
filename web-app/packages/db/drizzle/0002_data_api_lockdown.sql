-- Hand-written. Closes Supabase's auto-generated Data API over this database (documentation/architecture/data-model.md
-- section 6, invariant 9). Supabase serves every table in `public` over HTTP to its `anon` and `authenticated` roles,
-- and its default privileges grant those roles access to each new table. Nothing in EcoFight uses that API: both apps
-- connect as the owner of the tables, which row level security does not restrict.
--
-- 1. Row level security on every table in `public`, with no policies, so a role that is not the owner (and does not
--    bypass RLS) sees no rows at all. This includes the Better Auth tables: `account` holds password hashes and `jwks`
--    the private signing keys. A later migration that adds a table must enable RLS on it too; a test checks this.
-- 2. Every privilege of `anon` and `authenticated` on the tables, sequences and functions of `public` is revoked, and
--    so are the default privileges that would hand them each new object. Those roles exist only on Supabase, so the
--    revokes are skipped where they are missing (the embedded server used for local work and tests).
DO $$
DECLARE
	t record;
	r text;
BEGIN
	FOR t IN
		SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
	LOOP
		EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
	END LOOP;

	FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
			EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
			EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
			EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
			EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
			EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
			EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
		END IF;
	END LOOP;
END
$$;
