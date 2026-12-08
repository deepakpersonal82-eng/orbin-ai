ALTER TABLE knowledge_sources DROP CONSTRAINT IF EXISTS knowledge_sources_source_type_check;
ALTER TABLE knowledge_sources ADD CONSTRAINT knowledge_sources_source_type_check CHECK (source_type IN ('faq','policy','document','manual','website'));
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS source_url text;
CREATE INDEX IF NOT EXISTS knowledge_documents_url_idx ON knowledge_documents(tenant_id, source_url) WHERE source_url IS NOT NULL;
