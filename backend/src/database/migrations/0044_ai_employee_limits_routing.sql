ALTER TABLE ai_employees ADD COLUMN IF NOT EXISTS public_chat_enabled boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS ai_employees_public_chat_one_idx ON ai_employees(tenant_id) WHERE public_chat_enabled;
INSERT INTO plan_limits(plan_id,metric,limit_value)
  SELECT id,'ai_employees',CASE code WHEN 'starter' THEN 1 WHEN 'professional' THEN 3 WHEN 'business' THEN 10 ELSE 100 END
  FROM plans ON CONFLICT DO NOTHING;
WITH ranked AS (
  SELECT id,row_number() over (partition by tenant_id order by created_at,id) n FROM ai_employees
)
UPDATE ai_employees e SET public_chat_enabled=true FROM ranked r WHERE e.id=r.id AND r.n=1;
