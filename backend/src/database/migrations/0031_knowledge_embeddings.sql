ALTER TABLE knowledge_chunks ADD COLUMN IF NOT EXISTS embedding jsonb;
ALTER TABLE knowledge_chunks ADD COLUMN IF NOT EXISTS embedding_model text;
