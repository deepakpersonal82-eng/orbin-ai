-- Keep the first receptionist created during registration routable by default.
-- This is an additive function replacement; it does not modify existing user data.
CREATE OR REPLACE FUNCTION register_business(p_name text,p_category text,p_email text,p_phone text,p_address text,p_password_hash text,p_slug text DEFAULT NULL)
RETURNS TABLE(user_id uuid,tenant_id uuid,email citext,business_name text,business_category text,onboarding_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid; u uuid; r uuid; c uuid;
BEGIN
 SELECT id INTO c FROM business_categories WHERE code=p_category AND active=true;
 IF c IS NULL THEN RAISE EXCEPTION 'INVALID_BUSINESS_CATEGORY' USING ERRCODE='22023'; END IF;
 INSERT INTO tenants(name,slug,business_category_id) VALUES (p_name,COALESCE(p_slug,regexp_replace(lower(p_name),'[^a-z0-9]+','-','g')||'-'||substr(gen_random_uuid()::text,1,8)),c) RETURNING id INTO t;
 INSERT INTO users(email,password_hash) VALUES(p_email,p_password_hash) RETURNING id INTO u;
 SELECT id INTO r FROM roles WHERE code='admin'; INSERT INTO memberships(tenant_id,user_id,role_id) VALUES(t,u,r);
 INSERT INTO business_locations(tenant_id,address) VALUES(t,p_address);
 INSERT INTO onboarding_records(tenant_id) VALUES(t);
 INSERT INTO entitlements(tenant_id) VALUES(t);
 INSERT INTO ai_employees(tenant_id,name,type,public_chat_enabled) VALUES(t,'Orbin Receptionist','receptionist',true);
 INSERT INTO audit_logs(tenant_id,actor_id,action,entity_type,entity_id) VALUES(t,u,'auth.register','tenant',t);
 RETURN QUERY SELECT u,t,p_email::citext,p_name,p_category,'draft';
END; $$;
