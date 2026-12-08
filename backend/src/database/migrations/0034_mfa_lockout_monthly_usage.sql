-- 1. Platform MFA hardening.
-- A 6-digit code checked against three 30-second windows could be brute-forced with unlimited attempts, and a code
-- that had just been used could be replayed within its window. Track failures (with a temporary lock) and the last
-- accepted time step.
ALTER TABLE platform_mfa ADD COLUMN IF NOT EXISTS failed_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE platform_mfa ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE platform_mfa ADD COLUMN IF NOT EXISTS last_used_step bigint;

-- 2. Usage quotas are monthly.
-- Plans are billed monthly, but reserve_usage summed usage over the tenant's whole lifetime, so a tenant that reached
-- its limit once was blocked forever. Usage now counts from the start of the current calendar month (UTC).
CREATE OR REPLACE FUNCTION reserve_usage(p_tenant uuid, p_metric text, p_quantity integer DEFAULT 1) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_limit integer; v_used integer; v_event text := CASE WHEN p_metric = 'ai_test_runs' THEN 'ai_test_run' ELSE p_metric END;
BEGIN
  PERFORM 1 FROM subscriptions WHERE tenant_id = p_tenant FOR UPDATE;
  SELECT pl.limit_value INTO v_limit FROM subscriptions s JOIN plan_limits pl ON pl.plan_id = s.plan_id WHERE s.tenant_id = p_tenant AND pl.metric = p_metric;
  IF v_limit IS NULL OR v_limit = 0 THEN RETURN true; END IF;
  SELECT coalesce(sum(quantity), 0) INTO v_used FROM usage_events
   WHERE tenant_id = p_tenant AND event_type = v_event AND created_at >= date_trunc('month', now(), 'UTC');
  IF v_used + p_quantity > v_limit THEN RETURN false; END IF;
  INSERT INTO usage_events(tenant_id, event_type, quantity, metadata) VALUES (p_tenant, v_event, p_quantity, jsonb_build_object('reservation', true));
  RETURN true;
END; $$;

CREATE INDEX IF NOT EXISTS usage_events_tenant_type_created_idx ON usage_events(tenant_id, event_type, created_at);
