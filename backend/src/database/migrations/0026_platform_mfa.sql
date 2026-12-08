CREATE TABLE IF NOT EXISTS platform_mfa (user_id uuid PRIMARY KEY REFERENCES users(id), secret_hash text NOT NULL, secret_ciphertext text NOT NULL, enabled boolean NOT NULL DEFAULT false, recovery_code_hashes text[] NOT NULL DEFAULT '{}', verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE platform_mfa ADD COLUMN IF NOT EXISTS secret_ciphertext text;
