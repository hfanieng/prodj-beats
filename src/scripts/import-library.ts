import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { importLibrary } from '../infrastructure/library/import';

const [source, directory, ...extra] = process.argv.slice(2);
if (!source || !directory || extra.length) throw new Error('Usage: npm run library:import -- <master.db> <private directory>');
process.umask(0o077);
if (existsSync(join(directory, 'library.sqlite'))) throw new Error('Library already exists. Initial import cancelled.');
try {
  console.log(JSON.stringify(importLibrary(source, directory, process.env.REKORDBOX_DB_KEY)));
} catch {
  console.error('Library import failed. Check source, SQLCipher access, metadata and private target directory.');
  process.exitCode = 1;
}
