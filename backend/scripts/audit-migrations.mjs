import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
const files = (await readdir(join(process.cwd(), 'src', 'database', 'migrations'))).filter((f) => f.endsWith('.sql')).sort();
const versions = files.map((file) => ({ file, version: file.split('_')[0] }));
const groups = new Map();
for (const entry of versions) groups.set(entry.version, [...(groups.get(entry.version) ?? []), entry.file]);
const bad = versions.filter((x) => !/^[0-9]{4}$/.test(x.version));
const duplicates = [...groups.entries()].filter(([, names]) => names.length > 1);
if (bad.length || duplicates.length) {
  if (bad.length)
    console.error(
      'Invalid migration filenames:',
      bad.map((x) => x.file),
    );
  if (duplicates.length) console.error('Duplicate migration versions:', duplicates);
  process.exitCode = 1;
} else
  console.log(
    `migration audit passed (${files.length} files, versions ${versions[0]?.version ?? 'none'}-${versions.at(-1)?.version ?? 'none'})`,
  );
