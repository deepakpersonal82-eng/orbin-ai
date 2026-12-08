-- 1. RLS context helpers.
-- Settings are transaction-local; on a pooled connection an unset custom setting reads back as '' (not NULL),
-- so every policy must tolerate the empty string instead of casting it straight to uuid.
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_current_user() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_rls_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.rls_bypass', true), '') = 'on' $$;

-- 2. Rewrite every existing policy: use the helpers and allow the trusted system context.
DO $$
DECLARE p record; q text; c text;
BEGIN
  FOR p IN SELECT schemaname, tablename, policyname, cmd, qual, with_check FROM pg_policies WHERE schemaname = 'public' LOOP
    q := replace(replace(p.qual, '(current_setting(''app.tenant_id''::text, true))::uuid', 'app_current_tenant()'), '(current_setting(''app.user_id''::text, true))::uuid', 'app_current_user()');
    IF p.cmd = 'SELECT' THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (app_rls_bypass() OR (%s))', p.policyname, p.schemaname, p.tablename, q);
    ELSIF p.with_check IS NULL THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (app_rls_bypass() OR (%s))', p.policyname, p.schemaname, p.tablename, q);
    ELSE
      c := replace(replace(p.with_check, '(current_setting(''app.tenant_id''::text, true))::uuid', 'app_current_tenant()'), '(current_setting(''app.user_id''::text, true))::uuid', 'app_current_user()');
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (app_rls_bypass() OR (%s)) WITH CHECK (app_rls_bypass() OR (%s))', p.policyname, p.schemaname, p.tablename, q, c);
    END IF;
  END LOOP;
END $$;

-- 3. Tables that had RLS enabled but no usable write/read policy for a non-owner runtime role.
CREATE POLICY questionnaire_templates_read ON questionnaire_templates FOR SELECT USING (true);
CREATE POLICY questionnaire_templates_system ON questionnaire_templates USING (app_rls_bypass()) WITH CHECK (app_rls_bypass());
CREATE POLICY questionnaire_versions_read ON questionnaire_versions FOR SELECT USING (true);
CREATE POLICY questionnaire_versions_system ON questionnaire_versions USING (app_rls_bypass()) WITH CHECK (app_rls_bypass());
CREATE POLICY business_categories_system ON business_categories USING (app_rls_bypass()) WITH CHECK (app_rls_bypass());
CREATE POLICY plans_system ON plans USING (app_rls_bypass()) WITH CHECK (app_rls_bypass());
-- Members of a tenant may read the user rows of that tenant (team listing, exports).
CREATE POLICY users_same_tenant_read ON users FOR SELECT USING (id IN (SELECT m.user_id FROM memberships m WHERE m.tenant_id = app_current_tenant()));

-- 4. Refresh tokens remember the tenant they were issued for, so refresh does not silently switch tenants.
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES tenants(id);

-- 5. Outbox events can be scheduled for later delivery and retried with backoff.
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS available_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS last_error text;
CREATE INDEX IF NOT EXISTS outbox_events_pending_idx ON outbox_events(available_at) WHERE processed_at IS NULL;
UPDATE outbox_events o SET available_at = r.remind_at
  FROM appointment_reminders r
  WHERE o.processed_at IS NULL AND o.event_type = 'appointment.reminder.scheduled' AND (o.payload->>'reminderId')::uuid = r.id;

-- 6. Appointments are assigned to staff profiles (the same ids used by availability and time off), not user ids.
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_staff_id_fkey;
UPDATE appointments a SET staff_id = sp.id FROM staff_profiles sp WHERE sp.user_id = a.staff_id AND sp.tenant_id = a.tenant_id;
UPDATE appointments a SET staff_id = NULL WHERE staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_profiles sp WHERE sp.id = a.staff_id);
ALTER TABLE appointments ADD CONSTRAINT appointments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff_profiles(id);
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_status_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_status_check CHECK (status IN ('requested','confirmed','completed','cancelled','no_show','expired'));

-- 7. Tenant roles and their permissions (manager/receptionist/staff previously had none or read-only).
UPDATE invitations SET role_code = 'staff' WHERE role_code = 'employee' AND accepted_at IS NULL;
ALTER TABLE invitations ALTER COLUMN role_code SET DEFAULT 'staff';
INSERT INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
  WHERE r.code = 'manager' AND p.key NOT IN ('billing.manage', 'tenant.manage', 'audit.read')
  ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
  WHERE r.code = 'receptionist' AND p.key IN ('conversations.reply', 'appointments.manage', 'customers.manage', 'leads.manage')
  ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
  WHERE r.code = 'staff' AND p.key IN ('conversations.reply')
  ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
  WHERE r.code = 'employee' AND p.key IN ('tenant.read','services.read','knowledge.read','ai.read','staff.read','conversations.read.all','appointments.read.all','customers.read.all','leads.read','notifications.read','conversations.reply')
  ON CONFLICT DO NOTHING;

-- 8. Quota reservation locks only the tenant's subscription row (not the shared plan_limits rows).
CREATE OR REPLACE FUNCTION reserve_usage(p_tenant uuid, p_metric text, p_quantity integer DEFAULT 1) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_limit integer; v_used integer; v_event text := CASE WHEN p_metric = 'ai_test_runs' THEN 'ai_test_run' ELSE p_metric END;
BEGIN
  PERFORM 1 FROM subscriptions WHERE tenant_id = p_tenant FOR UPDATE;
  SELECT pl.limit_value INTO v_limit FROM subscriptions s JOIN plan_limits pl ON pl.plan_id = s.plan_id WHERE s.tenant_id = p_tenant AND pl.metric = p_metric;
  IF v_limit IS NULL OR v_limit = 0 THEN RETURN true; END IF;
  SELECT coalesce(sum(quantity), 0) INTO v_used FROM usage_events WHERE tenant_id = p_tenant AND event_type = v_event;
  IF v_used + p_quantity > v_limit THEN RETURN false; END IF;
  INSERT INTO usage_events(tenant_id, event_type, quantity, metadata) VALUES (p_tenant, v_event, p_quantity, jsonb_build_object('reservation', true));
  RETURN true;
END; $$;

-- 9. Lookup indexes used on hot paths.
CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships(user_id);
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(tenant_id, conversation_id, created_at);
CREATE INDEX IF NOT EXISTS appointments_tenant_starts_idx ON appointments(tenant_id, starts_at);
