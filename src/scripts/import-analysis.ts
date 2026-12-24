import { importAnalysis } from '../infrastructure/library/analysis';

const [target, source, root, ...extra] = process.argv.slice(2);
if (!target || !source || !root || extra.length) {
  throw new Error('Usage: npm run library:analysis -- <library.sqlite> <master.db> <analysis root>');
}
process.umask(0o077);
try {
  console.log(JSON.stringify(await importAnalysis(target, source, root, process.env.REKORDBOX_DB_KEY)));
} catch (error) {
  console.error('Analysis import failed:', error instanceof Error && /^[A-Za-z ]+$/.test(error.message)
    ? error.message : 'check source, files and library integrity');
  process.exitCode = 1;
}
