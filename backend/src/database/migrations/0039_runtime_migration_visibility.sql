-- Allow the runtime role to report migration status in the local readiness check.
-- Migration ownership and execution remain restricted to the migration role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user) THEN
    EXECUTE format('GRANT SELECT ON TABLE schema_migrations TO %I', current_user);
  END IF;
END $$;
