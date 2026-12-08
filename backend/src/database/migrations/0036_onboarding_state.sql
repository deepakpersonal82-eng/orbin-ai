-- Keep onboarding progress authoritative and recoverable after logout/refresh.
ALTER TABLE onboarding_records DROP CONSTRAINT IF EXISTS onboarding_records_status_check;
ALTER TABLE onboarding_records ADD CONSTRAINT onboarding_records_status_check CHECK (status IN ('NOT_REGISTERED','BUSINESS_PROFILE_PENDING','BUSINESS_PROFILE_COMPLETED','AI_EMPLOYEE_PENDING','AI_EMPLOYEE_CREATED','AI_RECEPTIONIST_CONFIGURATION_PENDING','AI_RECEPTIONIST_READY','PUBLISHED','draft','completed'));
CREATE OR REPLACE FUNCTION refresh_onboarding_status(p_tenant_id uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE next_status text;
BEGIN
  IF EXISTS (SELECT 1 FROM ai_employees e JOIN ai_employee_versions v ON v.id=e.active_version_id WHERE e.tenant_id=p_tenant_id AND e.status='active') AND EXISTS (SELECT 1 FROM public_chat_configs c WHERE c.tenant_id=p_tenant_id AND c.enabled) THEN next_status := 'PUBLISHED';
  ELSIF EXISTS (SELECT 1 FROM ai_employees e JOIN ai_employee_versions v ON v.id=e.active_version_id WHERE e.tenant_id=p_tenant_id AND v.status='published') THEN next_status := 'AI_RECEPTIONIST_READY';
  ELSIF EXISTS (SELECT 1 FROM ai_employees WHERE tenant_id=p_tenant_id AND status <> 'not_configured') THEN next_status := 'AI_EMPLOYEE_CREATED';
  ELSIF EXISTS (SELECT 1 FROM business_locations WHERE tenant_id=p_tenant_id AND address <> '') THEN next_status := 'BUSINESS_PROFILE_COMPLETED';
  ELSE next_status := 'BUSINESS_PROFILE_PENDING'; END IF;
  INSERT INTO onboarding_records(tenant_id,status) VALUES(p_tenant_id,next_status) ON CONFLICT (tenant_id) DO UPDATE SET status=excluded.status,updated_at=now();
  RETURN next_status;
END; $$;
