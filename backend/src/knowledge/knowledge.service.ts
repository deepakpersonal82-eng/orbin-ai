import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { PDFParse } from 'pdf-parse';
import * as mammoth from 'mammoth';
import { DatabaseService, type Queryable } from '../database/client';
import { EmbeddingProvider } from '../infrastructure/providers/embedding.provider';
import type { StorageProvider } from '../infrastructure/storage/storage.provider';
import { optString, reqString } from '../common/validation';

import { KNOWLEDGE_SOURCE_TYPES as SOURCE_TYPES } from '../meta/options';

/**
 * The FAQs and the current version of each policy from Business setup, shaped like knowledge chunks ($1 = tenant), so the
 * AI receptionist answers from them as well as from the knowledge base.
 */
const BUSINESS_ANSWERS = `
  select f.id, null::uuid source_id, 'Q: '||f.question||E'\\nA: '||f.answer content, 'FAQ' citation, null::text embedding_model
    from business_faqs f where f.tenant_id=$1 and f.active
  union all
  select p.id, null::uuid, 'Policy ('||replace(p.policy_type,'_',' ')||'): '||p.body, 'Policy: '||replace(p.policy_type,'_',' '), null::text
    from (select distinct on (policy_type) id,policy_type,body from business_policies where tenant_id=$1 order by policy_type,version desc) p`;
const MIME_TYPES = ['text/plain', 'text/markdown', 'text/csv'];
const MAX_CONTENT = 500_000;
const CHUNK_SIZE = 1200;
const MAX_WEBSITE_BYTES = 2_000_000;
const EMBED_CONCURRENCY = 4;
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'is',
  'are',
  'was',
  'be',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'and',
  'or',
  'do',
  'does',
  'did',
  'how',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'much',
  'many',
  'can',
  'could',
  'i',
  'you',
  'we',
  'my',
  'your',
  'me',
  'it',
  'this',
  'that',
  'there',
  'have',
  'has',
  'with',
  'about',
  'please',
]);

/** Splits text into chunks of at most `size` characters, preferring whitespace boundaries and never dropping text. */
export function chunkText(input: string, size = CHUNK_SIZE): string[] {
  const text = input.replace(/\r\n/g, '\n').trim();
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      // Break at the last whitespace in the second half of the window; otherwise cut hard.
      const window = text.slice(start, end);
      const whitespace = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\n'));
      if (whitespace > size / 2) end = start + whitespace;
    }
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    start = end;
  }
  return chunks;
}

function blockedAddress(address: string) {
  if (isIP(address) === 4) {
    const octets = address.split('.').map(Number);
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  const value = address.toLowerCase();
  return (
    value === '::1' ||
    value === '::' ||
    value.startsWith('fc') ||
    value.startsWith('fd') ||
    value.startsWith('fe80') ||
    value.startsWith('::ffff:127.') ||
    value.startsWith('::ffff:10.')
  );
}

async function assertSafeUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BadRequestException('url must be valid');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port)
    throw new BadRequestException('Only public HTTP(S) URLs without credentials or custom ports are allowed');
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => blockedAddress(entry.address)))
    throw new BadRequestException('URL resolves to a private or local address');
  return url;
}

function htmlText(input: string) {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly db: DatabaseService,
    @Inject('EMBEDDING_PROVIDER') private readonly embeddings: EmbeddingProvider,
    @Inject('STORAGE_PROVIDER') private readonly storage: StorageProvider,
  ) {}

  async list(t: string) {
    return (
      await this.db.query(
        `select s.*,coalesce(count(k.id) filter (where k.active),0)::int chunk_count
           from knowledge_sources s
           left join knowledge_chunks k on k.source_id=s.id and k.tenant_id=s.tenant_id
          where s.tenant_id=$1
          group by s.id
          order by s.created_at desc`,
        [t],
      )
    ).rows;
  }

  /** Embeddings are computed before the transaction so no transaction is held across a provider call. */
  private async embedAll(chunks: string[]) {
    // Bounded concurrency: a large document no longer waits for hundreds of sequential provider round trips, and the
    // provider is never flooded. Order is preserved by index.
    const vectors: number[][] = new Array(chunks.length);
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const i = next++;
        vectors[i] = await this.embeddings.embed(chunks[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(EMBED_CONCURRENCY, chunks.length) }, worker));
    return vectors;
  }

  /** Inserts all chunks of a source in one statement instead of one round trip per chunk inside the transaction. */
  private async insertChunks(
    client: Queryable,
    t: string,
    sourceId: string,
    chunks: string[],
    vectors: number[][],
    citation: (i: number) => string,
  ) {
    if (!chunks.length) return;
    await client.query(
      `insert into knowledge_chunks(tenant_id,source_id,ordinal,content,citation,embedding,embedding_model)
       select $1,$2,x.ordinal,x.content,x.citation,x.embedding::jsonb,$7
         from unnest($3::int[],$4::text[],$5::text[],$6::text[]) as x(ordinal,content,citation,embedding)`,
      [
        t,
        sourceId,
        chunks.map((_, i) => i),
        chunks,
        chunks.map((_, i) => citation(i)),
        vectors.map((v) => JSON.stringify(v)),
        this.embeddings.model(),
      ],
    );
  }

  async create(t: string, b: any) {
    const title = reqString(b, 'title', 300);
    const type = optString(b, 'type', 20) ?? 'manual';
    if (!SOURCE_TYPES.includes(type)) throw new BadRequestException(`type must be one of ${SOURCE_TYPES.join(', ')}`);
    const content = reqString(b, 'content', MAX_CONTENT);
    const citation = optString(b, 'citation', 300) ?? title;
    const chunks = chunkText(content);
    const vectors = await this.embedAll(chunks);
    return this.db.transaction(async (client) => {
      const source = (
        await client.query(
          "insert into knowledge_sources(tenant_id,source_type,title,status,approved_at) values($1,$2,$3,'approved',now()) returning *",
          [t, type, title],
        )
      ).rows[0];
      await this.insertChunks(client, t, source.id, chunks, vectors, () => citation);
      return { ...source, chunkCount: chunks.length };
    });
  }

  async document(t: string, b: any) {
    const fileName = reqString(b, 'fileName', 255);
    if (/[\\/]/.test(fileName) || fileName.includes('..')) throw new BadRequestException('fileName must not contain path separators');
    const mimeType = optString(b, 'mimeType', 100) ?? 'text/plain';
    if (!MIME_TYPES.includes(mimeType)) throw new BadRequestException(`mimeType must be one of ${MIME_TYPES.join(', ')}`);
    const content = reqString(b, 'content', MAX_CONTENT);
    const hash = createHash('sha256').update(content).digest('hex');
    if (
      (
        await this.db.query(
          "select 1 from knowledge_documents d join knowledge_sources s on s.id=d.source_id where d.tenant_id=$1 and d.content_hash=$2 and s.status<>'archived'",
          [t, hash],
        )
      ).rowCount
    )
      throw new ConflictException('Document already exists');
    const chunks = chunkText(content);
    const vectors = await this.embedAll(chunks);
    const doc = await this.db.transaction(async (client) => {
      const source = (
        await client.query(
          "insert into knowledge_sources(tenant_id,source_type,title,status,approved_at) values($1,'document',$2,'approved',now()) returning *",
          [t, fileName],
        )
      ).rows[0];
      const row = (
        await client.query(
          "insert into knowledge_documents(tenant_id,source_id,file_name,mime_type,content_hash,status) values($1,$2,$3,$4,$5,'ready') returning *",
          [t, source.id, fileName, mimeType, hash],
        )
      ).rows[0];
      await this.insertChunks(client, t, source.id, chunks, vectors, (i) => `${fileName}#${i + 1}`);
      return row;
    });
    return {
      ...doc,
      chunkCount: chunks.length,
      embeddingModel: this.embeddings.model(),
      embeddingDimensions: this.embeddings.dimensions(),
    };
  }

  uploadError(): never {
    throw new BadRequestException('A document file is required');
  }

  async website(t: string, b: any) {
    const requested = reqString(b, 'url', 2048);
    let current = await assertSafeUrl(requested);
    let response: Response | undefined;
    for (let redirects = 0; redirects <= 3; redirects++) {
      response = await fetch(current, { redirect: 'manual', headers: { accept: 'text/html,text/plain;q=0.9' } });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get('location');
      if (!location) throw new BadRequestException('Website redirect has no location');
      if (redirects === 3) throw new BadRequestException('Too many website redirects');
      current = await assertSafeUrl(new URL(location, current).toString());
    }
    if (!response || !response.ok) throw new BadRequestException(`Website returned HTTP ${response?.status ?? 0}`);
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (contentType !== 'text/html' && contentType !== 'text/plain')
      throw new BadRequestException('Website must return HTML or plain text');
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_WEBSITE_BYTES) throw new BadRequestException('Website response is too large');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_WEBSITE_BYTES) throw new BadRequestException('Website response is too large');
    const content = contentType === 'text/html' ? htmlText(bytes.toString('utf8')) : bytes.toString('utf8').trim();
    if (!content) throw new BadRequestException('Website contains no extractable text');
    const hash = createHash('sha256').update(content).digest('hex');
    if (
      (
        await this.db.query(
          "select 1 from knowledge_documents d join knowledge_sources s on s.id=d.source_id where d.tenant_id=$1 and d.source_url=$2 and d.status<>'failed' and s.status<>'archived'",
          [t, current.toString()],
        )
      ).rowCount
    )
      throw new ConflictException('Website already exists');
    const chunks = chunkText(content);
    const vectors = await this.embedAll(chunks);
    return this.db.transaction(async (client) => {
      const source = (
        await client.query(
          "insert into knowledge_sources(tenant_id,source_type,title,status,approved_at) values($1,'website',$2,'approved',now()) returning *",
          [t, current.hostname],
        )
      ).rows[0];
      await client.query(
        "insert into knowledge_documents(tenant_id,source_id,file_name,mime_type,content_hash,status,source_url,byte_size) values($1,$2,$3,$4,$5,'ready',$6,$7)",
        [t, source.id, current.hostname, contentType, hash, current.toString(), bytes.length],
      );
      await this.insertChunks(client, t, source.id, chunks, vectors, (i) => `${current.toString()}#${i + 1}`);
      return { ...source, url: current.toString(), chunkCount: chunks.length };
    });
  }

  async upload(t: string, file: any) {
    const fileName = String(file.filename ?? '').trim();
    const mimeType = String(file.mimetype ?? '').toLowerCase();
    if (!fileName || /[\\/]/.test(fileName) || fileName.includes('..')) throw new BadRequestException('Invalid file name');
    const allowed = new Set([
      'text/plain',
      'text/csv',
      'text/markdown',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
    if (!allowed.has(mimeType)) throw new BadRequestException('Only TXT, CSV, Markdown, PDF and DOCX files are supported');
    const buffer = await file.toBuffer();
    if (!buffer.length || buffer.length > MAX_CONTENT) throw new BadRequestException('Document is empty or exceeds the size limit');
    let content: string;
    try {
      if (mimeType === 'application/pdf') {
        const parser = new PDFParse({ data: buffer });
        content = (await parser.getText()).text;
        await parser.destroy();
      } else if (mimeType.includes('wordprocessingml')) {
        content = (await mammoth.extractRawText({ buffer })).value;
      } else content = buffer.toString('utf8');
    } catch {
      throw new BadRequestException('Document text extraction failed');
    }
    content = content.split(String.fromCharCode(0)).join('').trim();
    if (!content) throw new BadRequestException('Document contains no extractable text');
    const hash = createHash('sha256').update(buffer).digest('hex');
    if (
      (
        await this.db.query(
          "select 1 from knowledge_documents d join knowledge_sources s on s.id=d.source_id where d.tenant_id=$1 and d.content_hash=$2 and d.status<>'failed' and s.status<>'archived'",
          [t, hash],
        )
      ).rowCount
    )
      throw new ConflictException('Document already exists');
    const chunks = chunkText(content);
    const vectors = await this.embedAll(chunks);
    const storageKey = `knowledge/${t}/${hash}-${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    await this.storage.put(storageKey, buffer);
    try {
      const row = await this.db.transaction(async (client) => {
        // Re-uploading a file whose source was archived: the stored bytes are identical (content-addressed key),
        // so the new document takes over the storage key from the archived one.
        await client.query(
          "update knowledge_documents d set storage_key=null from knowledge_sources s where s.id=d.source_id and d.tenant_id=$1 and d.storage_key=$2 and s.status='archived'",
          [t, storageKey],
        );
        const source = (
          await client.query(
            "insert into knowledge_sources(tenant_id,source_type,title,status,approved_at) values($1,'document',$2,'approved',now()) returning *",
            [t, fileName],
          )
        ).rows[0];
        const document = (
          await client.query(
            "insert into knowledge_documents(tenant_id,source_id,file_name,mime_type,content_hash,status,storage_key,byte_size) values($1,$2,$3,$4,$5,'ready',$6,$7) returning *",
            [t, source.id, fileName, mimeType, hash, storageKey, buffer.length],
          )
        ).rows[0];
        await this.insertChunks(client, t, source.id, chunks, vectors, (i) => `${fileName}#${i + 1}`);
        return document;
      });
      return {
        ...row,
        chunkCount: chunks.length,
        embeddingModel: this.embeddings.model(),
        embeddingDimensions: this.embeddings.dimensions(),
      };
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => undefined);
      throw error;
    }
  }

  async download(t: string, id: string) {
    const row = (
      await this.db.query(
        "select file_name,mime_type,storage_key from knowledge_documents where tenant_id=$1 and id=$2 and status='ready'",
        [t, id],
      )
    ).rows[0];
    if (!row?.storage_key) throw new NotFoundException('Document not found');
    try {
      return { fileName: row.file_name, mimeType: row.mime_type, content: await this.storage.get(row.storage_key) };
    } catch {
      throw new NotFoundException('Document file is unavailable');
    }
  }

  async search(t: string, q: string) {
    const query = String(q ?? '')
      .trim()
      .slice(0, 500);
    if (!query) return [];
    // Match any significant term (a natural question rarely contains every word of the answer) and rank by relevance.
    // Terms are letters/digits only, so they are safe to join into tsquery syntax.
    const terms = [
      ...new Set((query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP_WORDS.has(w))),
    ].slice(0, 20);
    if (terms.length) {
      const result = await this.db.query(
        `select * from (
           select k.id,k.source_id,k.content,k.citation,k.embedding_model,ts_rank(to_tsvector('simple',k.content),to_tsquery('simple',$2)) rank
             from knowledge_chunks k join knowledge_sources s on s.id=k.source_id and s.tenant_id=k.tenant_id
            where k.tenant_id=$1 and k.active=true and s.status='approved' and to_tsvector('simple',k.content) @@ to_tsquery('simple',$2)
           union all
           select x.id,x.source_id,x.content,x.citation,x.embedding_model,ts_rank(to_tsvector('simple',x.content),to_tsquery('simple',$2)) rank
             from (${BUSINESS_ANSWERS}) x where to_tsvector('simple',x.content) @@ to_tsquery('simple',$2)
         ) r order by rank desc limit 10`,
        [t, terms.join(' | ')],
      );
      if (result.rowCount) return result.rows;
    }
    // Substring fallback; LIKE wildcards in the user's query are matched literally.
    const pattern = query.replace(/[\\%_]/g, (c) => `\\${c}`);
    return (
      await this.db.query(
        `select k.id,k.source_id,k.content,k.citation,k.embedding_model,0.01::float rank
         from knowledge_chunks k join knowledge_sources s on s.id=k.source_id and s.tenant_id=k.tenant_id
        where k.tenant_id=$1 and k.active=true and s.status='approved' and k.content ilike '%'||$2||'%'
        union all
        select x.id,x.source_id,x.content,x.citation,x.embedding_model,0.01::float rank
          from (${BUSINESS_ANSWERS}) x where x.content ilike '%'||$2||'%'
        limit 10`,
        [t, pattern],
      )
    ).rows;
  }

  async approve(t: string, id: string) {
    const r = await this.db.query(
      "update knowledge_sources set status='approved',approved_at=now() where tenant_id=$1 and id=$2 and status<>'archived' returning id,status,approved_at",
      [t, id],
    );
    if (!r.rowCount) throw new NotFoundException('Knowledge source not found');
    return r.rows[0];
  }

  async remove(t: string, id: string) {
    return this.db.transaction(async (client) => {
      const r = await client.query("update knowledge_sources set status='archived' where tenant_id=$1 and id=$2 returning id,status", [
        t,
        id,
      ]);
      if (!r.rowCount) throw new NotFoundException('Knowledge source not found');
      await client.query('update knowledge_chunks set active=false where tenant_id=$1 and source_id=$2', [t, id]);
      return r.rows[0];
    });
  }
}
