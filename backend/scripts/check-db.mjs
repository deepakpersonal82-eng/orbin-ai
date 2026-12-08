import pg from 'pg';
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  const result = await client.query(
    "select current_setting('server_version') server_version,current_user,(select extversion from pg_extension where extname='btree_gist') btree_gist,(select extversion from pg_extension where extname='vector') pgvector,(select count(*)::int from information_schema.tables where table_schema='public' and table_name='schema_migrations') migration_table",
  );
  const row = result.rows[0];
  console.table([row]);
  if (!row.btree_gist) throw new Error('Required PostgreSQL extension btree_gist is not installed');
  if (!row.migration_table) console.warn('schema_migrations is not present; run npm run db:migrate');
} finally {
  await client.end();
}
