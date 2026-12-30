import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { completedLibrary, validateLibrary } from './check';
import { metadataQuery } from './import';
import { readCatalog, syncPlaylists } from './playlists';
import { sha, type FileType } from './sources';
import { syncFiles, type FileRef } from './sync-files';
import { syncMetadata } from './sync-metadata';
import { ensureTrackLyricsLinks } from './track-lyrics-links';

// Read metadata and references in one SQLite statement, including committed WAL changes.
const query = `WITH metadata AS (${metadataQuery}), files AS (
  SELECT ContentID, json_group_array(json_object('path',Path,'size',Size,'hash',Hash)) AS refs
  FROM contentFile WHERE rb_local_deleted=0 AND upper(substr(Path,-4)) IN ('.DAT','.EXT','.2EX','.JPG')
  GROUP BY ContentID)
  SELECT metadata.*,files.refs FROM metadata LEFT JOIN files ON files.ContentID=metadata.source_id
  ORDER BY metadata.source_id`;

function snapshot(source: string, key?: string) {
  const { rows, playlists } = readCatalog(source, query, key);
  const references = new Map<string, Map<FileType, FileRef>>();
  for (const row of rows) {
    const files = new Map<FileType, FileRef>();
    for (const ref of JSON.parse(String(row.refs || '[]')) as FileRef[]) {
      const type = ref.path.slice(-3).toUpperCase() as FileType;
      if (files.has(type)) throw new Error('Ambiguous source file');
      files.set(type, ref);
    }
    references.set(String(row.source_id), files);
    delete row.refs;
  }
  return { rows, references, playlists };
}

export async function syncLibrary(target: string, source: string, root: string, key?: string) {
  if (!statSync(target).isFile()) throw new Error('Missing library');
  const db = new DatabaseSync(target);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON');
    const library = completedLibrary(db);
    const started = new Date().toISOString();
    const { rows, references, playlists } = snapshot(source, key);
    if (!rows.length || rows.some(row => row.library !== library.source_library_id)) {
      throw new Error('Empty or unrelated source library');
    }
    // Reserve the next ID under the write lock. An unchanged run leaves no persistent record.
    const run = Number(db.prepare('SELECT max(id)+1 AS id FROM import_runs').get()!.id);
    const { added, updated, inactive } = syncMetadata(db, rows, run, started);
    const playlistsChanged = playlists ? syncPlaylists(db, playlists) : false;
    const lyricsSchemaChanged = ensureTrackLyricsLinks(db);
    const media = await syncFiles(db, run, root, started, references);
    for (const id of media.changed) if (!added.has(id)) updated.add(id);
    const changed = playlistsChanged || lyricsSchemaChanged || added.size + updated.size + inactive.size > 0;
    if (changed) {
      const digest = sha(JSON.stringify(playlists ? [rows, media.digest, playlists] : [rows, media.digest]));
      const finished = new Date().toISOString();
      db.prepare(`INSERT INTO import_runs(id,library_id,started_at,finished_at,importer_version,source_version,
        snapshot_sha256,snapshot_scope,status,tracks_total,tracks_imported,tracks_updated,tracks_inactive,issue_count)
        VALUES(?,1,?,?,'1',?,?,'library-sync-v1','complete',?,?,?,?,(SELECT count(*) FROM validation_issues WHERE import_id=?))`)
        .run(run, started, finished, rows[0].db_version, digest, rows.length, added.size, updated.size, inactive.size, run);
      db.prepare('UPDATE libraries SET last_synced_at=?,source_version=? WHERE id=1').run(finished, rows[0].db_version);
    }
    const checks = validateLibrary(db);
    if (checks.active !== rows.length) throw new Error('Incomplete sync');
    db.exec(changed ? 'COMMIT' : 'ROLLBACK');
    return { changed, added: added.size, updated: updated.size, inactive: inactive.size,
      scanned: media.scanned, importedFiles: media.files, ...checks };
  } finally { db.close(); }
}
