CREATE TABLE IF NOT EXISTS customer_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  customer_id uuid NOT NULL REFERENCES customers(id), author_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL CHECK (length(trim(body)) > 0 AND length(body) <= 10000), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS customer_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL CHECK (length(trim(name)) > 0 AND length(name) <= 80), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE TABLE IF NOT EXISTS customer_tag_links (
  tenant_id uuid NOT NULL REFERENCES tenants(id), customer_id uuid NOT NULL REFERENCES customers(id),
  tag_id uuid NOT NULL REFERENCES customer_tags(id), created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, tag_id)
);
CREATE TABLE IF NOT EXISTS customer_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  customer_id uuid NOT NULL REFERENCES customers(id), consent_type text NOT NULL CHECK (length(trim(consent_type)) <= 80),
  granted boolean NOT NULL, source text NOT NULL DEFAULT 'staff', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS customer_callbacks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  customer_id uuid NOT NULL REFERENCES customers(id), requested_by uuid NOT NULL REFERENCES users(id),
  scheduled_at timestamptz NOT NULL, channel text NOT NULL CHECK (channel IN ('phone','email','whatsapp','web_chat')),
  notes text, status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','scheduled','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE customer_notes ENABLE ROW LEVEL SECURITY; ALTER TABLE customer_notes FORCE ROW LEVEL SECURITY;
ALTER TABLE customer_tags ENABLE ROW LEVEL SECURITY; ALTER TABLE customer_tags FORCE ROW LEVEL SECURITY;
ALTER TABLE customer_tag_links ENABLE ROW LEVEL SECURITY; ALTER TABLE customer_tag_links FORCE ROW LEVEL SECURITY;
ALTER TABLE customer_consents ENABLE ROW LEVEL SECURITY; ALTER TABLE customer_consents FORCE ROW LEVEL SECURITY;
ALTER TABLE customer_callbacks ENABLE ROW LEVEL SECURITY; ALTER TABLE customer_callbacks FORCE ROW LEVEL SECURITY;
CREATE POLICY customer_notes_tenant ON customer_notes USING (tenant_id=app_current_tenant()) WITH CHECK (tenant_id=app_current_tenant());
CREATE POLICY customer_tags_tenant ON customer_tags USING (tenant_id=app_current_tenant()) WITH CHECK (tenant_id=app_current_tenant());
CREATE POLICY customer_tag_links_tenant ON customer_tag_links USING (tenant_id=app_current_tenant()) WITH CHECK (tenant_id=app_current_tenant());
CREATE POLICY customer_consents_tenant ON customer_consents USING (tenant_id=app_current_tenant()) WITH CHECK (tenant_id=app_current_tenant());
CREATE POLICY customer_callbacks_tenant ON customer_callbacks USING (tenant_id=app_current_tenant()) WITH CHECK (tenant_id=app_current_tenant());
CREATE INDEX IF NOT EXISTS customer_notes_customer_idx ON customer_notes(tenant_id, customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_callbacks_queue_idx ON customer_callbacks(tenant_id, status, scheduled_at);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES users(id);
