CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email citext NOT NULL UNIQUE, password_hash text NOT NULL, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL UNIQUE, tier text NOT NULL CHECK (tier IN ('tenant','platform')));
CREATE TABLE IF NOT EXISTS permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS role_permissions (role_id uuid NOT NULL REFERENCES roles(id), permission_id uuid NOT NULL REFERENCES permissions(id), PRIMARY KEY(role_id,permission_id));
CREATE TABLE IF NOT EXISTS memberships (tenant_id uuid NOT NULL REFERENCES tenants(id), user_id uuid NOT NULL REFERENCES users(id), role_id uuid NOT NULL REFERENCES roles(id), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,user_id));
CREATE TABLE IF NOT EXISTS refresh_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), family_id uuid NOT NULL, token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenants(id), actor_id uuid REFERENCES users(id), action text NOT NULL, entity_type text, entity_id uuid, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS slug text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
CREATE UNIQUE INDEX IF NOT EXISTS tenants_slug_unique ON tenants(slug) WHERE slug IS NOT NULL;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY users_tenant_policy ON users USING (id = current_setting('app.user_id', true)::uuid);
CREATE POLICY tenant_membership_policy ON memberships USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY tenant_audit_policy ON audit_logs USING (tenant_id = current_setting('app.tenant_id', true)::uuid);
CREATE POLICY tenant_policy ON tenants USING (id = current_setting('app.tenant_id', true)::uuid);

INSERT INTO roles(code,tier) VALUES ('admin','tenant'),('manager','tenant'),('employee','tenant'),('super_admin','platform'),('platform_support','platform') ON CONFLICT DO NOTHING;
INSERT INTO permissions(key) VALUES ('tenant.read'),('tenant.manage'),('services.read'),('services.manage'),('knowledge.read'),('knowledge.manage'),('ai.read'),('ai.test'),('ai.manage'),('staff.read'),('staff.invite'),('staff.manage'),('conversations.read.all'),('conversations.reply'),('appointments.read.all'),('appointments.manage'),('customers.read.all'),('customers.manage'),('leads.read'),('leads.manage'),('analytics.read.all'),('billing.read'),('billing.manage'),('audit.read'),('notifications.read') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code IN ('admin','super_admin') ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION register_business(p_name text,p_category text,p_email text,p_phone text,p_address text,p_password_hash text,p_slug text DEFAULT NULL) RETURNS TABLE(user_id uuid,tenant_id uuid,email citext) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid; u uuid; r uuid;
BEGIN
 INSERT INTO tenants(name,slug) VALUES (p_name,COALESCE(p_slug,regexp_replace(lower(p_name),'[^a-z0-9]+','-','g')||'-'||substr(gen_random_uuid()::text,1,8))) RETURNING id INTO t;
 INSERT INTO users(email,password_hash) VALUES(p_email,p_password_hash) RETURNING id INTO u;
 SELECT id INTO r FROM roles WHERE code='admin';
 INSERT INTO memberships(tenant_id,user_id,role_id) VALUES(t,u,r);
 INSERT INTO audit_logs(tenant_id,actor_id,action,entity_type,entity_id) VALUES(t,u,'auth.register','tenant',t);
 RETURN QUERY SELECT u,t,p_email::citext;
END; $$;
