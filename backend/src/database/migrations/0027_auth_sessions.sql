CREATE INDEX IF NOT EXISTS refresh_tokens_user_created_idx ON refresh_tokens(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS refresh_tokens_family_idx ON refresh_tokens(family_id);
