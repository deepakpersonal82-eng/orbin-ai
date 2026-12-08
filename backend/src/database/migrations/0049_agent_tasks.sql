CREATE TABLE IF NOT EXISTS agent_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  employee_id uuid NOT NULL REFERENCES ai_employees(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','assigned','running','waiting_approval','completed','failed','cancelled')),
  assigned_to uuid REFERENCES users(id),
  scheduled_at timestamptz,
  deadline_at timestamptz,
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  failure_reason text,
  result jsonb,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_task_dependencies (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  task_id uuid NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  depends_on_task_id uuid NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
CREATE TABLE IF NOT EXISTS agent_task_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  task_id uuid NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  attempt integer NOT NULL CHECK (attempt > 0),
  status text NOT NULL CHECK (status IN ('running','completed','failed','cancelled')),
  error text,
  result jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE(task_id, attempt)
);
CREATE INDEX IF NOT EXISTS agent_tasks_queue_idx ON agent_tasks(tenant_id,status,scheduled_at,priority,created_at);
CREATE INDEX IF NOT EXISTS agent_tasks_employee_idx ON agent_tasks(tenant_id,employee_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS agent_task_attempts_task_idx ON agent_task_attempts(tenant_id,task_id,attempt DESC);
CREATE INDEX IF NOT EXISTS agent_task_dependencies_dependency_idx ON agent_task_dependencies(tenant_id,depends_on_task_id);
ALTER TABLE agent_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_tasks FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_task_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_task_dependencies FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_task_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_task_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_tasks_tenant ON agent_tasks USING(tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY agent_task_dependencies_tenant ON agent_task_dependencies USING(tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
CREATE POLICY agent_task_attempts_tenant ON agent_task_attempts USING(tenant_id=current_setting('app.tenant_id',true)::uuid) WITH CHECK(tenant_id=current_setting('app.tenant_id',true)::uuid);
INSERT INTO permissions(key) VALUES ('tasks.read'),('tasks.manage') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
WHERE r.code IN ('business_owner','admin','manager') AND p.key IN ('tasks.read','tasks.manage') ON CONFLICT DO NOTHING;
