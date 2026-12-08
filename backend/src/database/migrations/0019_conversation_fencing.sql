ALTER TABLE conversations ADD COLUMN IF NOT EXISTS state_version integer NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS conversations_tenant_updated_idx ON conversations(tenant_id,updated_at DESC);
