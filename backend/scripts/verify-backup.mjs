import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_MIGRATION_URL;
if (!url) throw new Error('DATABASE_ADMIN_URL or DATABASE_MIGRATION_URL is required');

const parsed = new URL(url);
const database = decodeURIComponent(parsed.pathname.slice(1));
const directory = await mkdtemp(join(tmpdir(), 'orbin-backup-'));
const archive = join(directory, `${database}.dump`);
const pgEnv = {
  ...process.env,
  PGHOST: parsed.hostname,
  PGPORT: parsed.port || '5432',
  PGUSER: decodeURIComponent(parsed.username),
  PGPASSWORD: decodeURIComponent(parsed.password),
  PGDATABASE: database,
};

try {
  await exec('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', archive], { env: pgEnv });
  const size = (await stat(archive)).size;
  if (size < 128) throw new Error('Backup archive is unexpectedly small');
  const listing = await exec('pg_restore', ['--list', archive], { env: pgEnv });
  const entries = listing.stdout.split(/\r?\n/).filter((line) => line && !line.startsWith(';'));
  if (!entries.length) throw new Error('Backup archive contains no restore entries');
  console.log(JSON.stringify({ database, archiveBytes: size, restoreEntries: entries.length, verified: true }));
} finally {
  await rm(directory, { recursive: true, force: true });
}
