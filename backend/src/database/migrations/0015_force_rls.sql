DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tenants','users','memberships','audit_logs','business_locations','onboarding_records','entitlements','ai_employees','ai_employee_versions','business_hours','holidays','services','business_faqs','business_policies','staff_profiles','staff_availability','invitations','knowledge_sources','knowledge_documents','knowledge_chunks','customers','leads','conversations','messages','appointments','appointment_settings','appointment_events','notifications','usage_events','chat_sessions','idempotency_keys','outbox_events','ai_runs','subscriptions','invoices'] LOOP
    IF to_regclass('public.'||t) IS NOT NULL THEN EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t); END IF;
  END LOOP;
END $$;
