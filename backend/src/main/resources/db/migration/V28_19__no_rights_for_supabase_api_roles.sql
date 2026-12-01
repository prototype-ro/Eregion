-- Supabase (a hosted Postgres) gives its Data API roles, anon and authenticated, every right on the tables in the
-- public schema, for apps whose browser talks to the database directly. Eregion never does: only the API connects.
-- So those roles get nothing on the tables, now or on tables made later, and the data stays out of reach of the
-- Data API even if it is left on. On any other Postgres the roles do not exist and this does nothing.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
            AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    END IF;
END $$;
