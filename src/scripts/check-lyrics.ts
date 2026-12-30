import { resolve } from 'node:path';
import { matchLrc } from '../domain/lrc-match';
import { openPlaybackLibrary } from '../infrastructure/library/playback';
import { readLocalLrc } from '../infrastructure/local-lrc';

const source = await readLocalLrc();
if (source.status !== 'ready') {
  console.error(source.status === 'missing'
    ? 'LRC-Ordner fehlt. Lege .local/lyrics an oder setze PRODJ_LRC_DIR in .env.local.'
    : 'LRC-Ordner ist nicht lesbar. Prüfe PRODJ_LRC_DIR und die Zugriffsrechte.');
  process.exitCode = 1;
} else {
  const parsed = source.files.filter(file => file.status === 'ready');
  const timestamps = parsed.reduce((sum, file) => sum + file.lines.length, 0);
  const invalid = source.files.filter(file => file.status === 'invalid' || file.status === 'invalid-encoding').length;
  const unreadable = source.files.length - parsed.length - invalid;
  if (!source.files.length) console.log('Keine .lrc-Dateien im Ordner.');
  else console.log(`Gültige LRC-Dateien: ${parsed.length} · Zeitmarken: ${timestamps} · Ungültig: ${invalid} · Nicht lesbar: ${unreadable}`);
  if (invalid || unreadable) process.exitCode = 1;

  const path = resolve(process.env.PRODJ_LIBRARY_PATH?.trim() || '.local/library.sqlite');
  try {
    const library = openPlaybackLibrary(path);
    try {
      const counts = { matched: 0, 'not-found': 0, ambiguous: 0, waiting: 0 };
      for (const track of library.lyricsTracks()) counts[matchLrc(track, parsed).status]++;
      const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
      console.log(`rekordbox-Tracks: ${total} · Eindeutige LRC: ${counts.matched} · Ohne Treffer: ${counts['not-found']} · Mehrdeutig: ${counts.ambiguous} · Metadaten fehlen: ${counts.waiting}`);
    } finally { library.close(); }
  } catch {
    console.log('rekordbox-Abgleich nicht verfügbar. Prüfe den lokalen Bibliotheksimport und PRODJ_LIBRARY_PATH.');
  }
}
