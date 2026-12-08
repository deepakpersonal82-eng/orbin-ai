ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS export_key text;
ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS export_records integer NOT NULL DEFAULT 0;
ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS export_error text;
ALTER TABLE privacy_requests ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE INDEX IF NOT EXISTS privacy_requests_export_queue_idx ON privacy_requests(status, updated_at) WHERE request_type='export';
