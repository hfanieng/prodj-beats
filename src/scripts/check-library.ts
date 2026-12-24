import { checkLibrary } from '../infrastructure/library/check';

const [target, root, ...extra] = process.argv.slice(2);
if (!target || extra.length) throw new Error('Usage: npm run library:check -- <library.sqlite> [analysis root]');
try {
  console.log(JSON.stringify(checkLibrary(target, root)));
} catch (error) {
  console.error('Library check failed:', error instanceof Error && /^[A-Za-z ]+$/.test(error.message)
    ? error.message : 'check database integrity and source access');
  process.exitCode = 1;
}
