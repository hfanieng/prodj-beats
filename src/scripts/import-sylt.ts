import { resolve } from 'node:path';
import { matchLrc } from '../domain/lrc-match';
import { openPlaybackLibrary } from '../infrastructure/library/playback';
import { cacheSylt } from '../infrastructure/lyrics-sqlite';
import { readMp3Lyrics } from '../infrastructure/mp3-lyrics';

const [file, ...extra] = process.argv.slice(2);
if (!file || extra.length) throw new Error('Usage: npm run lyrics:import-sylt -- <MP3>');
process.umask(0o077);
const tagged = await readMp3Lyrics(resolve(file));
if (tagged.length !== 1) throw new Error('Expected exactly one millisecond SYLT lyrics frame');
const library = openPlaybackLibrary(resolve(process.env.PRODJ_LIBRARY_PATH?.trim() || '.local/library.sqlite'));
try {
  const [entry] = tagged;
  const matches = [...library.lyricsTracks()].filter(track => track.duration && matchLrc(track, tagged).status === 'matched');
  if (matches.length !== 1) throw new Error('Expected one matching rekordbox track');
  const { title, artist, album, duration } = matches[0];
  if (!title || !artist || !duration) throw new Error('Incomplete library track metadata');
  console.log(cacheSylt(resolve('.local/lyrics.sqlite'), { title, artist, album: album ?? '', durationMs: duration }, entry.lines));
} finally { library.close(); }
