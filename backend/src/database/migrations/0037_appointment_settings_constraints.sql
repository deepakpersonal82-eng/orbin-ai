-- Keep appointment configuration bounded at the database boundary as well as in the API.
ALTER TABLE appointment_settings DROP CONSTRAINT IF EXISTS appointment_settings_slot_step_min_check;
ALTER TABLE appointment_settings ADD CONSTRAINT appointment_settings_slot_step_min_check CHECK (slot_step_min BETWEEN 5 AND 1440);
ALTER TABLE appointment_settings DROP CONSTRAINT IF EXISTS appointment_settings_advance_booking_days_check;
ALTER TABLE appointment_settings ADD CONSTRAINT appointment_settings_advance_booking_days_check CHECK (advance_booking_days BETWEEN 1 AND 730);
ALTER TABLE appointment_settings DROP CONSTRAINT IF EXISTS appointment_settings_confirm_mode_check;
ALTER TABLE appointment_settings ADD CONSTRAINT appointment_settings_confirm_mode_check CHECK (confirm_mode IN ('auto','manual'));
