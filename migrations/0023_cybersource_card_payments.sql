PRAGMA foreign_keys = ON;

ALTER TABLE payment_batches ADD COLUMN cybersource_transaction_id TEXT;
ALTER TABLE payment_batches ADD COLUMN cybersource_auth_code TEXT;
ALTER TABLE payment_batches ADD COLUMN card_brand TEXT;
ALTER TABLE payment_batches ADD COLUMN card_last4 TEXT;
ALTER TABLE payment_batches ADD COLUMN decline_reason TEXT;
ALTER TABLE payment_batches ADD COLUMN charge_claimed_at TEXT;

CREATE UNIQUE INDEX idx_payment_batches_cybersource_transaction ON payment_batches(cybersource_transaction_id)
  WHERE cybersource_transaction_id IS NOT NULL;

PRAGMA optimize;
