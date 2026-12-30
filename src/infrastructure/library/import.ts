import { createHash } from 'node:crypto';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { normalizeMusicalKey } from '../../domain/djay-key';
import { readCatalog, syncPlaylists, type PlaylistSnapshot } from './playlists';
import { ensureTrackLyricsLinks } from './track-lyrics-links';

const sql = (name: string) => readFileSync(new URL(name + '.sql', import.meta.url), 'utf8');
const project = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));
export const metadataQuery = sql('select');
export type Row = Record<string, SQLInputValue>;

export function buildMetadata(db: DatabaseSync, rows: Row[], started: string, playlists?: PlaylistSnapshot) {
  const first = rows[0];
  if (!first?.library || rows.some(r => r.library !== first.library || !r.song || !r.source_id)) {
    throw new Error('Expected one nonempty library with complete track identities');
  }
  db.exec('PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE;');
  db.exec(sql('schema'));
  ensureTrackLyricsLinks(db);
  // Only aliases from the fixed SELECT form identifiers. Values are always bound.
  const columns = Object.keys(first);
  if (!columns.every(name => /^[a-z_]+$/.test(name))) throw new Error('Invalid source columns');
  db.exec('CREATE TEMP TABLE src (' + columns.map(name => '"' + name + '"').join(',') + ')');
  const stage = db.prepare('INSERT INTO src VALUES (' + columns.map(() => '?').join(',') + ')');
  for (const row of rows) stage.run(...columns.map(name => row[name]));

  db.prepare(`INSERT INTO libraries(id,source_type,source_library_id,name,source_version,created_at)
    VALUES(1,'rekordbox',?,'rekordbox',?,?)`).run(first.library, first.db_version, started);
  // A file hash would miss committed rows in an active WAL. Hash the ordered source projection.
  const hash = createHash('sha256').update(JSON.stringify(playlists ? [rows, playlists] : rows)).digest('hex');
  db.prepare(`INSERT INTO import_runs(id,library_id,started_at,importer_version,source_version,
    snapshot_sha256,snapshot_scope,status,tracks_total) VALUES(1,1,?,'1',?,?,'metadata-json-v1','running',?)`)
    .run(started, first.db_version, hash, rows.length);
  const key = db.prepare(`INSERT INTO musical_keys(source_name,canonical_name,pitch_class,mode,camelot_number,camelot_letter)
    VALUES(?,?,?,?,?,?)`);
  for (const name of new Set(rows.map(r => r.key_name))) {
    if (typeof name !== 'string' || !name.trim()) continue;
    const k = normalizeMusicalKey(name);
    key.run(name, k?.canonical ?? null, k?.pitch ?? null, k?.mode ?? null, k?.number ?? null, k?.letter ?? null);
  }
  db.exec(sql('import'));
  if (playlists) syncPlaylists(db, playlists);
  const counts = db.prepare(`SELECT (SELECT count(*) FROM tracks) AS tracks,
    (SELECT count(*) FROM audio_properties) AS audio, (SELECT count(*) FROM validation_issues) AS issues`).get()!;
  if (counts.tracks !== rows.length || counts.audio !== rows.length) throw new Error('Incomplete library import');
  const finished = new Date().toISOString();
  db.prepare('UPDATE libraries SET last_synced_at=?').run(finished);
  db.prepare("UPDATE import_runs SET status='complete',finished_at=?,tracks_imported=?,issue_count=?")
    .run(finished, rows.length, counts.issues);
  if (db.prepare('PRAGMA foreign_key_check').get() || db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
    throw new Error('Library integrity check failed');
  }
  db.exec('COMMIT');
  return counts;
}

/** Publish a checked first import without replacing an existing library, even on concurrent runs. */
export function importLibrary(source: string, directory: string, key?: string) {
  const started = new Date().toISOString();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dir = realpathSync(directory);
  if (dir === project || dir.startsWith(project + sep)) throw new Error('Choose a directory outside the project');
  const target = join(dir, 'library.sqlite');
  if (['', '-wal', '-shm', '-journal'].some(s => existsSync(target + s))) throw new Error('Library already exists');
  const { rows, playlists } = readCatalog(source, metadataQuery, key);
  const scratch = mkdtempSync(join(dir, '.library-'));
  try {
    const path = join(scratch, 'new.sqlite');
    const db = new DatabaseSync(path);
    let counts;
    try { counts = buildMetadata(db, rows, started, playlists); } finally { db.close(); }
    chmodSync(path, 0o600);
    linkSync(path, target);
    return counts;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
