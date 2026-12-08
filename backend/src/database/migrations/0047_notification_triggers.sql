-- Create in-app notifications for the events the dashboard promises: conversations that need a human and new bookings.
-- Recipients are the tenant's members whose role grants notifications.read. Triggers run in the caller's tenant
-- context (app.tenant_id), so the notifications/memberships RLS policies apply unchanged.
CREATE OR REPLACE FUNCTION notify_tenant_members(p_tenant uuid, p_type text, p_title text, p_body text)
RETURNS void LANGUAGE sql SET search_path=public AS $$
  INSERT INTO notifications(tenant_id,user_id,type,title,body)
  SELECT DISTINCT m.tenant_id, m.user_id, p_type, p_title, p_body
    FROM memberships m
    JOIN role_permissions rp ON rp.role_id = m.role_id
    JOIN permissions p ON p.id = rp.permission_id AND p.key = 'notifications.read'
   WHERE m.tenant_id = p_tenant;
$$;

CREATE OR REPLACE FUNCTION notify_conversation_handover() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.status = 'human_handover' AND OLD.status IS DISTINCT FROM 'human_handover' THEN
    PERFORM notify_tenant_members(NEW.tenant_id, 'conversation.handover', 'A conversation needs a human',
      'A ' || replace(NEW.channel, '_', ' ') || ' conversation was handed over to your team. Open Conversations to reply.');
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS conversations_notify_handover ON conversations;
CREATE TRIGGER conversations_notify_handover AFTER UPDATE OF status ON conversations
  FOR EACH ROW EXECUTE FUNCTION notify_conversation_handover();

CREATE OR REPLACE FUNCTION notify_appointment_created() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE tz text; svc text;
BEGIN
  SELECT COALESCE(timezone, 'UTC') INTO tz FROM tenants WHERE id = NEW.tenant_id;
  SELECT name INTO svc FROM services WHERE id = NEW.service_id AND tenant_id = NEW.tenant_id;
  PERFORM notify_tenant_members(NEW.tenant_id, 'appointment.created',
    CASE WHEN NEW.status = 'requested' THEN 'New appointment request' ELSE 'New appointment booked' END,
    COALESCE(svc, 'Appointment') || ' on ' || to_char(NEW.starts_at AT TIME ZONE COALESCE(tz, 'UTC'), 'Dy DD Mon YYYY, HH24:MI') || ' (' || COALESCE(tz, 'UTC') || ').');
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS appointments_notify_created ON appointments;
CREATE TRIGGER appointments_notify_created AFTER INSERT ON appointments
  FOR EACH ROW EXECUTE FUNCTION notify_appointment_created();

DO $$
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION notify_tenant_members(uuid, text, text, text) TO %I', current_user);
END $$;
