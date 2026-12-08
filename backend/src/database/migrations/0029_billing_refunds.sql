ALTER TABLE invoices ADD COLUMN IF NOT EXISTS refunded_at timestamptz;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS refund_amount_minor integer;
