import pg from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
// --test migrates the end-to-end test database (TEST_DATABASE_MIGRATION_URL) instead of the application database.
const test = process.argv.includes('--test');
const url = test ? process.env.TEST_DATABASE_MIGRATION_URL : (process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL);
if (!url) throw new Error(test ? 'TEST_DATABASE_MIGRATION_URL is required' : 'DATABASE_MIGRATION_URL or DATABASE_URL is required');
const dir = join(process.cwd(), 'src', 'database', 'migrations');
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
const versions = files.map((file) => ({ file, version: file.split('_')[0] }));
const groups = new Map();
for (const entry of versions) groups.set(entry.version, [...(groups.get(entry.version) ?? []), entry.file]);
if (versions.some((x) => !/^[0-9]{4}$/.test(x.version))) throw new Error('Every migration filename must begin with a four-digit version');
const duplicates = [...groups.entries()].filter(([, names]) => names.length > 1);
if (duplicates.length) throw new Error(`Duplicate migration version prefixes: ${duplicates.map(([version]) => version).join(', ')}`);
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  // Serialize concurrent runs (e.g. several instances deploying at once); released when the connection closes.
  await client.query("select pg_advisory_lock(hashtext('orbin:schema_migrations'))");
  await client.query(
    'create table if not exists schema_migrations(version text primary key, applied_at timestamptz not null default now())',
  );
  for (const { file, version } of versions) {
    if ((await client.query('select 1 from schema_migrations where version=$1', [version])).rowCount) continue;
    const sql = await readFile(join(dir, file), 'utf8');
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into schema_migrations(version) values($1)', [version]);
      await client.query('commit');
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  }
} finally {
  await client.end();
}
