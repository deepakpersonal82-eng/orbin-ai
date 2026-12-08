-- 0047 read the time zone from tenants; it is stored on the tenant's first business location.
CREATE OR REPLACE FUNCTION notify_appointment_created() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE tz text; svc text;
BEGIN
  SELECT l.timezone INTO tz FROM business_locations l WHERE l.tenant_id = NEW.tenant_id ORDER BY l.created_at LIMIT 1;
  tz := COALESCE(NULLIF(tz, ''), 'UTC');
  SELECT name INTO svc FROM services WHERE id = NEW.service_id AND tenant_id = NEW.tenant_id;
  PERFORM notify_tenant_members(NEW.tenant_id, 'appointment.created',
    CASE WHEN NEW.status = 'requested' THEN 'New appointment request' ELSE 'New appointment booked' END,
    COALESCE(svc, 'Appointment') || ' on ' || to_char(NEW.starts_at AT TIME ZONE tz, 'Dy DD Mon YYYY, HH24:MI') || ' (' || tz || ').');
  RETURN NEW;
END; $$;
