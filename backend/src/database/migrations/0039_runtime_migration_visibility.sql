-- Allow the runtime role to report migration status in the local readiness check.
-- Migration ownership and execution remain restricted to the migration role.
GRANT SELECT ON TABLE schema_migrations TO orbin_app;
