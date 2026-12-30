import type { DatabaseSync } from 'node:sqlite';

export function ensureTrackLyricsLinks(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='track_lyrics_links'").get()) return false;
  db.exec(`CREATE TABLE track_lyrics_links (
    track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    lrclib_id INTEGER NOT NULL CHECK(lrclib_id>0)
  ) STRICT`);
  return true;
}
