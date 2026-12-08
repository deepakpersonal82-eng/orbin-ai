-- 1. Rate limiting for authentication and public chat.
-- Fixed-window counters shared by every API instance. Buckets are SHA-256 hashes of the limited key (IP address,
-- email, chat session), so no raw IP address or email is stored. This is not tenant data: there is no RLS on it.
CREATE TABLE IF NOT EXISTS rate_limit_counters (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX IF NOT EXISTS rate_limit_counters_window_idx ON rate_limit_counters(window_start);

-- 2. Customer identity verification in public chat.
-- Before the AI receptionist may show, cancel or reschedule appointments that were not booked in the current chat,
-- the visitor proves they own the customer's email address with a one-time code sent to it.
CREATE TABLE IF NOT EXISTS chat_identity_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_identity_verifications_conversation_idx ON chat_identity_verifications(tenant_id, conversation_id, created_at DESC);
ALTER TABLE chat_identity_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_identity_verifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chat_identity_verifications_tenant ON chat_identity_verifications;
CREATE POLICY chat_identity_verifications_tenant ON chat_identity_verifications
  USING (app_rls_bypass() OR tenant_id = app_current_tenant())
  WITH CHECK (app_rls_bypass() OR tenant_id = app_current_tenant());

-- 3. AI actions waiting for the customer's confirmation.
-- Cancelling or rescheduling through the AI takes two steps: the AI proposes the change (a row here), and it is
-- carried out only when the customer confirms it in a later message.
CREATE TABLE IF NOT EXISTS ai_pending_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  appointment_id uuid NOT NULL REFERENCES appointments(id),
  action text NOT NULL CHECK (action IN ('cancel', 'reschedule')),
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS ai_pending_actions_lookup_idx ON ai_pending_actions(tenant_id, conversation_id, appointment_id, action);
ALTER TABLE ai_pending_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_pending_actions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_pending_actions_tenant ON ai_pending_actions;
CREATE POLICY ai_pending_actions_tenant ON ai_pending_actions
  USING (app_rls_bypass() OR tenant_id = app_current_tenant())
  WITH CHECK (app_rls_bypass() OR tenant_id = app_current_tenant());

-- 4. Usage limits for tenants without a subscription.
-- reserve_usage allowed unlimited usage when a tenant had no subscription row. Such tenants now get the most restrictive
-- limit of any active plan (not the cheapest plan: custom-priced plans may cost 0 and have the highest limits).
-- A limit of 0 still means unlimited, as before.
CREATE OR REPLACE FUNCTION reserve_usage(p_tenant uuid, p_metric text, p_quantity integer DEFAULT 1) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_limit integer; v_used integer; v_event text := CASE WHEN p_metric = 'ai_test_runs' THEN 'ai_test_run' ELSE p_metric END;
BEGIN
  PERFORM 1 FROM subscriptions WHERE tenant_id = p_tenant FOR UPDATE;
  IF FOUND THEN
    SELECT pl.limit_value INTO v_limit FROM subscriptions s JOIN plan_limits pl ON pl.plan_id = s.plan_id WHERE s.tenant_id = p_tenant AND pl.metric = p_metric;
  ELSE
    -- No subscription row to lock: serialise this tenant's reservations with an advisory lock instead.
    PERFORM pg_advisory_xact_lock(hashtext('reserve_usage:' || p_tenant::text));
    SELECT min(pl.limit_value) INTO v_limit FROM plans p JOIN plan_limits pl ON pl.plan_id = p.id
     WHERE p.active AND pl.metric = p_metric AND pl.limit_value > 0;
  END IF;
  IF v_limit IS NULL OR v_limit = 0 THEN RETURN true; END IF;
  SELECT coalesce(sum(quantity), 0) INTO v_used FROM usage_events
   WHERE tenant_id = p_tenant AND event_type = v_event AND created_at >= date_trunc('month', now(), 'UTC');
  IF v_used + p_quantity > v_limit THEN RETURN false; END IF;
  INSERT INTO usage_events(tenant_id, event_type, quantity, metadata) VALUES (p_tenant, v_event, p_quantity, jsonb_build_object('reservation', true));
  RETURN true;
END; $$;
