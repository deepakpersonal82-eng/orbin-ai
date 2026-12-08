ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS claim_owner text;
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS claim_expires_at timestamptz;
CREATE INDEX IF NOT EXISTS outbox_events_claim_idx ON outbox_events(available_at,claim_expires_at) WHERE processed_at IS NULL;
