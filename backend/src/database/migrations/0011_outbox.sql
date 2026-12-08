CREATE TABLE IF NOT EXISTS outbox_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenants(id), event_type text NOT NULL, payload jsonb NOT NULL, processed_at timestamptz, attempts integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY outbox_tenant ON outbox_events USING(tenant_id IS NULL OR tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK(tenant_id IS NULL OR tenant_id=current_setting('app.tenant_id',true)::uuid);
