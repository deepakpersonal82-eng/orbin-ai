CREATE TABLE IF NOT EXISTS approval_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160), action_type text NOT NULL,
  risk_classification text NOT NULL CHECK (risk_classification IN ('low','medium','high','critical')),
  approver_roles text[] NOT NULL DEFAULT ARRAY[]::text[], approver_user_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  expiration_seconds integer NOT NULL DEFAULT 86400 CHECK (expiration_seconds BETWEEN 60 AND 2592000),
  enabled boolean NOT NULL DEFAULT true, created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,name)
);
CREATE TABLE IF NOT EXISTS approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  employee_id uuid NOT NULL REFERENCES ai_employees(id), task_id uuid REFERENCES agent_tasks(id), execution_id uuid,
  action_type text NOT NULL, action_description text NOT NULL CHECK (char_length(action_description) BETWEEN 1 AND 2000),
  action_payload jsonb NOT NULL, action_fingerprint text NOT NULL, risk_classification text NOT NULL CHECK (risk_classification IN ('low','medium','high','critical')),
  policy_id uuid REFERENCES approval_policies(id), status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','cancelled','execution_pending','executed','execution_failed')),
  assigned_approver uuid REFERENCES users(id), requested_by uuid NOT NULL REFERENCES users(id), decision_reason text,
  decision_actor uuid REFERENCES users(id), expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,action_fingerprint,status)
);
CREATE TABLE IF NOT EXISTS approval_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), request_id uuid NOT NULL REFERENCES approval_requests(id) ON DELETE CASCADE,
  from_status text NOT NULL, to_status text NOT NULL, actor_id uuid NOT NULL REFERENCES users(id), reason text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS approval_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), request_id uuid NOT NULL REFERENCES approval_requests(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL, status text NOT NULL CHECK (status IN ('pending','running','succeeded','failed')), result jsonb, error text,
  started_at timestamptz, finished_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS approval_requests_inbox_idx ON approval_requests(tenant_id,status,expires_at,created_at DESC);
CREATE INDEX IF NOT EXISTS approval_requests_approver_idx ON approval_requests(tenant_id,assigned_approver,status,expires_at);
CREATE INDEX IF NOT EXISTS approval_decisions_request_idx ON approval_decisions(tenant_id,request_id,created_at);
CREATE INDEX IF NOT EXISTS approval_executions_request_idx ON approval_executions(tenant_id,request_id,created_at DESC);
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['approval_policies','approval_requests','approval_decisions','approval_executions'] LOOP EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t); EXECUTE format('CREATE POLICY %I_tenant ON %I USING(tenant_id=current_setting(''app.tenant_id'',true)::uuid) WITH CHECK(tenant_id=current_setting(''app.tenant_id'',true)::uuid)',t,t); END LOOP; END $$;
INSERT INTO permissions(key) VALUES ('approvals.read'),('approvals.manage'),('approvals.decide') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code IN ('business_owner','admin','manager') AND p.key IN ('approvals.read','approvals.manage','approvals.decide') ON CONFLICT DO NOTHING;
