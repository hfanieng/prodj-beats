import { extname, resolve } from 'node:path';
import { lyricsFormatSchema, matchLrc, normalizeLyricsField } from '../domain/lrc-match';
import { openPlaybackLibrary } from '../infrastructure/library/playback';
import { readLrcFile } from '../infrastructure/local-lrc';
import { cacheLyrics } from '../infrastructure/lyrics-sqlite';
import { readMp3Lyrics } from '../infrastructure/mp3-lyrics';

const [kind, file, ...extra] = process.argv.slice(2);
const format = lyricsFormatSchema.parse(kind);
const extension = format === 'sylt' ? '.mp3' : '.lrc';
if (!file || extra.length || extname(file).toLowerCase() !== extension) {
  throw new Error(`Usage: npm run lyrics:import-${format} -- <track${extension}>`);
}
process.umask(0o077);
const parsed = format === 'sylt' ? await readMp3Lyrics(resolve(file)) : [await readLrcFile(resolve(file))];
const [entry] = parsed;
if (parsed.length !== 1 || entry?.status !== 'ready' || !entry.lines.some(line => line.text.trim())) {
  throw new Error('Expected one valid timed lyrics source');
}
const library = openPlaybackLibrary(resolve(process.env.PRODJ_LIBRARY_PATH?.trim() || '.local/library.sqlite'));
try {
  const tracks = [...library.lyricsTracks()];
  const matches = new Map<string, (typeof tracks)[number]>();
  for (const track of tracks) {
    if (!track.duration || matchLrc(track, [entry]).status !== 'matched') continue;
    const identity = JSON.stringify([normalizeLyricsField(track.title), normalizeLyricsField(track.artist),
      normalizeLyricsField(track.album), track.duration]);
    matches.set(identity, track);
  }
  if (matches.size !== 1) throw new Error('Expected one matching rekordbox track');
  const [{ title, artist, album, duration }] = matches.values();
  if (!title || !artist || !duration) throw new Error('Incomplete library track metadata');
  console.log(cacheLyrics(resolve('.local/lyrics.sqlite'), { title, artist, album: album ?? '', durationMs: duration },
    format, entry.lines));
} finally { library.close(); }
