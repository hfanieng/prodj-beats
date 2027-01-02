import { DatabaseSync } from 'node:sqlite';
import type { TrackIdentity } from '../../domain/lrc-match';

export function ensureTrackLyricsLinks(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='track_lyrics_links'").get()) return false;
  db.exec(`CREATE TABLE track_lyrics_links (
    track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    lrclib_id INTEGER NOT NULL CHECK(lrclib_id>0)
  ) STRICT`);
  return true;
}

export function saveMissingLrclibId(path: string, trackId: number, track: TrackIdentity, lrclibId: number) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=100');
    // The Library may have changed while LRCLIB was responding.
    const result = db.prepare(`INSERT INTO track_lyrics_links(track_id,lrclib_id)
      SELECT t.id,? FROM v_library_tracks t JOIN libraries l ON l.id=t.library_id
      WHERE l.source_type='rekordbox' AND t.id=? AND t.title=? AND t.artist=? AND t.album=? AND t.duration_ms=?
      ON CONFLICT(track_id) DO NOTHING`)
      .run(lrclibId, trackId, track.title ?? null, track.artist ?? null, track.album ?? null, track.duration ?? null);
    return result.changes === 1;
  } finally { db.close(); }
}
