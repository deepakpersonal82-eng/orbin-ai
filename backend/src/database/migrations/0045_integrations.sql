CREATE TABLE IF NOT EXISTS tenant_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  channel text NOT NULL CHECK (channel IN ('phone','whatsapp','calendar','payments')),
  provider text NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_-]{1,49}$'),
  status text NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled','configured','active','error')),
  encrypted_credentials text,
  config jsonb NOT NULL DEFAULT '{}', last_error text, last_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel)
);
ALTER TABLE tenant_integrations ENABLE ROW LEVEL SECURITY; ALTER TABLE tenant_integrations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_integrations_tenant ON tenant_integrations USING (tenant_id=app_current_tenant()) WITH CHECK (tenant_id=app_current_tenant());
CREATE INDEX IF NOT EXISTS tenant_integrations_status_idx ON tenant_integrations(tenant_id,status);
