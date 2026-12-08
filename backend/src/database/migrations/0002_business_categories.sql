CREATE TABLE IF NOT EXISTS business_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL UNIQUE,
  label text NOT NULL, description text, active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS business_category_id uuid REFERENCES business_categories(id);
CREATE TABLE IF NOT EXISTS business_locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL DEFAULT 'Default location', address text NOT NULL, timezone text NOT NULL DEFAULT 'Asia/Kolkata', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS onboarding_records (tenant_id uuid PRIMARY KEY REFERENCES tenants(id), status text NOT NULL DEFAULT 'draft', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS entitlements (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), plan_code text NOT NULL DEFAULT 'trial', status text NOT NULL DEFAULT 'active', expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS ai_employees (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL, type text NOT NULL, status text NOT NULL DEFAULT 'not_configured', created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO business_categories(code,label,description,sort_order) VALUES
('healthcare','Healthcare','Healthcare administrative services',1),('dental_clinic','Dental Clinic','Dental clinic administrative services',2),('beauty_wellness','Beauty & Wellness','Beauty and wellness businesses',3),('salon','Salon','Salon services',4),('fitness','Fitness','Fitness and training businesses',5),('real_estate','Real Estate','Property and real estate services',6),('restaurant','Restaurant','Restaurant and food services',7),('hospitality','Hospitality','Hospitality businesses',8),('education','Education','Education services',9),('retail','Retail','Retail businesses',10),('professional_services','Professional Services','Professional services',11),('other','Other','Other business category',99)
ON CONFLICT (code) DO NOTHING;
ALTER TABLE business_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY business_categories_public_read ON business_categories FOR SELECT USING (active = true);
DROP FUNCTION IF EXISTS register_business(text,text,text,text,text,text,text);
CREATE OR REPLACE FUNCTION register_business(p_name text,p_category text,p_email text,p_phone text,p_address text,p_password_hash text,p_slug text DEFAULT NULL) RETURNS TABLE(user_id uuid,tenant_id uuid,email citext,business_name text,business_category text,onboarding_status text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid; u uuid; r uuid; c uuid; BEGIN
 SELECT id INTO c FROM business_categories WHERE code=p_category AND active=true;
 IF c IS NULL THEN RAISE EXCEPTION 'INVALID_BUSINESS_CATEGORY' USING ERRCODE='22023'; END IF;
 INSERT INTO tenants(name,slug,business_category_id) VALUES (p_name,COALESCE(p_slug,regexp_replace(lower(p_name),'[^a-z0-9]+','-','g')||'-'||substr(gen_random_uuid()::text,1,8)),c) RETURNING id INTO t;
 INSERT INTO users(email,password_hash) VALUES(p_email,p_password_hash) RETURNING id INTO u;
 SELECT id INTO r FROM roles WHERE code='admin'; INSERT INTO memberships(tenant_id,user_id,role_id) VALUES(t,u,r);
 INSERT INTO business_locations(tenant_id,address) VALUES(t,p_address); INSERT INTO onboarding_records(tenant_id) VALUES(t); INSERT INTO entitlements(tenant_id) VALUES(t); INSERT INTO ai_employees(tenant_id,name,type) VALUES(t,'Orbin Receptionist','receptionist');
 INSERT INTO audit_logs(tenant_id,actor_id,action,entity_type,entity_id) VALUES(t,u,'auth.register','tenant',t);
 RETURN QUERY SELECT u,t,p_email::citext,p_name,p_category,'draft'; END; $$;
