import { importPlaylists } from '../infrastructure/library/playlists';

const [target, source, ...extra] = process.argv.slice(2);
if (!target || !source || extra.length) {
  throw new Error('Usage: npm run library:playlists -- <library.sqlite> <master.db>');
}
try {
  console.log(importPlaylists(target, source, process.env.REKORDBOX_DB_KEY));
} catch (error) {
  console.error('Playlist import failed:', error instanceof Error && /^[A-Za-z _]+$/.test(error.message)
    ? error.message : 'check source and library');
  process.exitCode = 1;
}
