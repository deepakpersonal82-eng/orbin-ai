ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS storage_key text;
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS byte_size integer;
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_documents_storage_key_idx ON knowledge_documents(storage_key) WHERE storage_key IS NOT NULL;
