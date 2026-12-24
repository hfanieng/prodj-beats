import { statSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { LightingDatabase } from '../lighting-database';
import { completedLibrary, lightingDigest, validateLibrary } from './check';
import { sha } from './sources';

// Optional extension for existing v1 libraries. The view rechecks the evidence after every library sync.
const schema = `
  CREATE TABLE IF NOT EXISTS track_lighting (
    track_id INTEGER PRIMARY KEY REFERENCES tracks,
    master_db_id TEXT NOT NULL, song_id TEXT NOT NULL, content_id INTEGER NOT NULL,
    macro_pattern_id INTEGER NOT NULL, bank TEXT NOT NULL, identity_matches INTEGER NOT NULL CHECK(identity_matches>0),
    title TEXT NOT NULL, artist TEXT NOT NULL, duration_ms INTEGER NOT NULL, phrase_sha256 TEXT NOT NULL,
    user_sha256 TEXT NOT NULL CHECK(length(user_sha256)=64), macros_sha256 TEXT NOT NULL CHECK(length(macros_sha256)=64),
    import_id INTEGER NOT NULL REFERENCES import_runs, UNIQUE(master_db_id,song_id)
  ) STRICT;
  CREATE VIEW IF NOT EXISTS v_track_lighting AS
    SELECT a.track_id,a.master_db_id,a.song_id,a.content_id,a.macro_pattern_id,a.bank,
      s.lighting_bank AS pssi_bank,a.identity_matches,a.phrase_sha256,a.user_sha256,a.macros_sha256,a.import_id
    FROM track_lighting a JOIN v_library_tracks t ON t.id=a.track_id AND t.master_song_id=a.song_id
    JOIN libraries l ON l.id=t.library_id AND l.source_library_id=a.master_db_id
    JOIN song_structures s ON s.track_id=t.id AND s.phrase_sha256=a.phrase_sha256
    WHERE t.title=a.title AND t.artist=a.artist AND t.duration_ms=a.duration_ms AND s.phrase_count>0;
`;

export function linkLighting(target: string, source: string) {
  if (!statSync(target).isFile()) throw new Error('Missing library');
  const db = new DatabaseSync(target);
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    const started = new Date().toISOString();
    const library = String(completedLibrary(db).source_library_id);
    const cache = new LightingDatabase(source, true);
    const snapshot = (() => {
      try { return cache.libraryAssignments(library); } finally { cache.close(); }
    })();
    const find = db.prepare(`SELECT t.id FROM v_library_tracks t JOIN song_structures s ON s.track_id=t.id
      WHERE t.master_song_id=? AND t.title=? AND t.artist=? AND t.duration_ms=? AND s.phrase_sha256=?
      AND s.phrase_count>0`);
    const rows: SQLInputValue[][] = [];
    let ambiguous = 0, unavailable = 0, unmatched = 0;
    for (const { identity: i, assignment } of snapshot.identities) {
      if (!assignment?.bank) { unavailable++; continue; }
      const evidence = [i.title, i.artist, i.duration_ms, i.phrase_sha256];
      const song = String(i.song_id);
      const track = find.get(song, ...evidence);
      if (!track || !i.title || !i.artist || Number(i.duration_ms) <= 0) { unmatched++; continue; }
      if (Number(i.matches) > 1) ambiguous++;
      rows.push([track.id, library, song, assignment.contentId, assignment.macroPatternId, assignment.bank,
        i.matches, ...evidence, snapshot.user, snapshot.macros]);
    }
    db.exec(schema);
    const digest = sha(JSON.stringify(rows));
    const changed = lightingDigest(db) !== digest;
    if (changed) {
      const run = db.prepare(`INSERT INTO import_runs(library_id,started_at,finished_at,importer_version,
        source_version,snapshot_sha256,snapshot_scope,status,tracks_total,tracks_imported)
        VALUES(1,?,?,'1','1',?,'lighting-links-v1','complete',?,?)`)
        .run(started, new Date().toISOString(), digest, snapshot.identities.length, rows.length);
      db.exec('DELETE FROM track_lighting');
      const insert = db.prepare('INSERT INTO track_lighting VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for (const row of rows) insert.run(...row, run.lastInsertRowid);
    }
    const { active } = validateLibrary(db);
    if (db.prepare('SELECT count(*) AS n FROM v_track_lighting').get()?.n !== rows.length) {
      throw new Error('Inconsistent lighting links');
    }
    db.exec('COMMIT');
    return { changed, active, linked: rows.length, ambiguousWithoutIds: ambiguous, unavailable, unmatched };
  } finally { db.close(); }
}
