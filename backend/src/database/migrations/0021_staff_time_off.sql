CREATE TABLE IF NOT EXISTS staff_time_off (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), staff_id uuid NOT NULL REFERENCES staff_profiles(id), starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, reason text, created_at timestamptz NOT NULL DEFAULT now(), CHECK(ends_at>starts_at));
CREATE INDEX IF NOT EXISTS staff_time_off_lookup ON staff_time_off(tenant_id,staff_id,starts_at,ends_at);
ALTER TABLE staff_time_off ENABLE ROW LEVEL SECURITY; ALTER TABLE staff_time_off FORCE ROW LEVEL SECURITY;
CREATE POLICY staff_time_off_tenant ON staff_time_off USING(tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
