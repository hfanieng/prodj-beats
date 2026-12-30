import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { LrcLine } from '../domain/lrc';
import { lrcDurationToleranceMs, matchLrc, type TrackIdentity } from '../domain/lrc-match';

type CachedTrack = { title: string; artist: string; album: string; durationMs: number };
const cues = z.array(z.object({ timeMs: z.number().int().nonnegative(), text: z.string() })).min(1);

export function cacheSylt(path: string, track: CachedTrack, lines: readonly LrcLine[]) {
  const json = JSON.stringify(cues.parse(lines));
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');
    db.exec(`CREATE TABLE IF NOT EXISTS sylt_tracks (
      title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
      duration_ms INTEGER NOT NULL CHECK(duration_ms>0), cues TEXT NOT NULL CHECK(json_valid(cues)),
      PRIMARY KEY(title, artist, album, duration_ms)
    ) STRICT`);
    const result = db.prepare(`INSERT INTO sylt_tracks VALUES(?,?,?,?,?)
      ON CONFLICT(title,artist,album,duration_ms) DO UPDATE SET cues=excluded.cues
      WHERE sylt_tracks.cues<>excluded.cues`).run(track.title, track.artist, track.album, track.durationMs, json);
    db.exec('COMMIT');
    return { changed: result.changes > 0, timestamps: lines.length };
  } finally { db.close(); }
}

export function matchCachedLyrics(path: string, track: TrackIdentity) {
  const duration = track.duration;
  if (!duration || !Number.isSafeInteger(duration) || duration < 0) return { status: 'not-found' } as const;
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
      const rows = db.prepare(`SELECT title,artist,album,duration_ms,cues FROM sylt_tracks
        WHERE duration_ms BETWEEN ? AND ?`).all(duration - lrcDurationToleranceMs, duration + lrcDurationToleranceMs);
      return matchLrc(track, rows.map(row => ({
        status: 'ready',
        metadata: { title: String(row.title), artist: String(row.artist), album: String(row.album), durationMs: Number(row.duration_ms) },
        lines: cues.parse(JSON.parse(String(row.cues)))
      })));
    } finally { db.close(); }
  } catch { return { status: 'not-found' } as const; }
}
