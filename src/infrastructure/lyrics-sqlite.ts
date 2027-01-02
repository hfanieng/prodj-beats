import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { LrcLine } from '../domain/lrc';
import { linkedLrcDurationToleranceMs, lrcDurationToleranceMs, lyricsFormatSchema, matchLinkedLrc, matchLrc,
  type LyricsFormat, type TrackIdentity } from '../domain/lrc-match';

type CachedTrack = { title: string; artist: string; album: string; durationMs: number };
const cues = z.array(z.object({ timeMs: z.number().int(), text: z.string() })).min(1);

function writeCache<T>(path: string, write: (db: DatabaseSync) => T) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');
    db.exec(`CREATE TABLE IF NOT EXISTS lyrics_tracks (
      title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
      duration_ms INTEGER NOT NULL CHECK(duration_ms>0),
      format TEXT NOT NULL CHECK(format IN ('sylt','lrc')), cues TEXT NOT NULL CHECK(json_valid(cues)),
      PRIMARY KEY(title, artist, album, duration_ms)
    ) STRICT`);
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='sylt_tracks' AND type='table'").get()) {
      db.exec(`INSERT INTO lyrics_tracks(title,artist,album,duration_ms,format,cues)
        SELECT title,artist,album,duration_ms,'sylt',cues FROM sylt_tracks;
        DROP TABLE sylt_tracks;`);
    }
    // Keep an already running dev server able to read its original SYLT data until restart.
    db.exec(`CREATE VIEW IF NOT EXISTS sylt_tracks AS
      SELECT title,artist,album,duration_ms,cues FROM lyrics_tracks WHERE format='sylt'`);
    const result = write(db);
    db.exec('COMMIT');
    return result;
  } finally { db.close(); }
}

export function migrateLyricsCache(path: string) {
  writeCache(path, () => undefined);
}

export function cacheLyrics(path: string, track: CachedTrack, format: LyricsFormat, lines: readonly LrcLine[]) {
  const json = JSON.stringify(cues.parse(lines));
  return writeCache(path, db => {
    const result = db.prepare(`INSERT INTO lyrics_tracks(title,artist,album,duration_ms,format,cues) VALUES(?,?,?,?,?,?)
      ON CONFLICT(title,artist,album,duration_ms) DO UPDATE SET format=excluded.format,cues=excluded.cues
      WHERE lyrics_tracks.format<>excluded.format OR lyrics_tracks.cues<>excluded.cues`)
      .run(track.title, track.artist, track.album, track.durationMs, format, json);
    return { changed: result.changes > 0, timestamps: lines.length };
  });
}

export function matchCachedLyrics(path: string, track: TrackIdentity, linked = false) {
  const duration = track.duration;
  if (!duration || !Number.isSafeInteger(duration) || duration < 0) return { status: 'not-found' } as const;
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
      const current = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='lyrics_tracks' AND type='table'").get();
      const query = current
        ? 'SELECT title,artist,album,duration_ms,format,cues FROM lyrics_tracks'
        : "SELECT title,artist,album,duration_ms,'sylt' AS format,cues FROM sylt_tracks";
      const tolerance = linked ? linkedLrcDurationToleranceMs : lrcDurationToleranceMs;
      const rows = db.prepare(query + ' WHERE duration_ms BETWEEN ? AND ?')
        .all(duration - tolerance, duration + tolerance);
      const files = rows.map(row => ({
        status: 'ready' as const,
        metadata: { title: String(row.title), artist: String(row.artist), album: String(row.album), durationMs: Number(row.duration_ms) },
        format: lyricsFormatSchema.parse(row.format),
        lines: cues.parse(JSON.parse(String(row.cues)))
      }));
      const strict = matchLrc(track, files);
      return linked && strict.status === 'not-found' ? matchLinkedLrc(track, files.filter(file => file.format === 'lrc')) : strict;
    } finally { db.close(); }
  } catch { return { status: 'not-found' } as const; }
}
