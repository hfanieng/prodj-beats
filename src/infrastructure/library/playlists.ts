import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { readLibraryRows } from '../rekordbox-library';
import type { Row } from './import';

type Playlist = { id: string; parent: string | null; name: string | null; position: number | null;
  type: string | null; smart_list: string | null };
type Entry = { playlist: string; track: string; position: number };
export type PlaylistSnapshot = { playlists: Playlist[]; entries: Entry[] };

// Keep tree order and repeated occurrences of a track. The source position is the membership key.
const playlistsJson = `(SELECT json_group_array(json_object(
  'id', id, 'parent', parent, 'name', name, 'position', position, 'type', type, 'smart_list', smart_list))
  FROM (SELECT CAST(p.ID AS TEXT) AS id, CAST(parent.ID AS TEXT) AS parent,
    p.Name AS name, p.Seq AS position, CAST(p.Attribute AS TEXT) AS type, p.SmartList AS smart_list
    FROM djmdPlaylist p LEFT JOIN djmdPlaylist parent ON parent.ID=p.ParentID AND parent.rb_local_deleted=0
    WHERE p.rb_local_deleted=0 ORDER BY CAST(p.ID AS TEXT)))`;
const entriesJson = `(SELECT json_group_array(json_object('playlist', playlist, 'track', track, 'position', position))
  FROM (SELECT CAST(e.PlaylistID AS TEXT) AS playlist, CAST(e.ContentID AS TEXT) AS track, e.TrackNo AS position
    FROM djmdSongPlaylist e JOIN djmdPlaylist p ON p.ID=e.PlaylistID AND p.rb_local_deleted=0
    JOIN djmdContent t ON t.ID=e.ContentID AND t.rb_local_deleted=0
    WHERE e.rb_local_deleted=0 ORDER BY CAST(e.PlaylistID AS TEXT), e.TrackNo))`;

/** When the source supports playlists, include them in the same snapshot as the track projection. */
export function readCatalog(source: string, query: string, key?: string) {
  const tables = readLibraryRows(source, `SELECT name FROM sqlite_schema WHERE type='table'
    AND name IN ('djmdPlaylist','djmdSongPlaylist')`, key);
  if (!tables.length) return { rows: readLibraryRows(source, query, key) as Row[], playlists: undefined };
  if (tables.length !== 2) throw new Error('Incomplete source playlist schema');
  const rows = readLibraryRows(source, `WITH catalog AS (${query})
    SELECT catalog.*, CASE WHEN source_id=(SELECT min(source_id) FROM catalog)
    THEN json_object('playlists',json(${playlistsJson}),'entries',json(${entriesJson})) END AS playlist_snapshot
    FROM catalog ORDER BY source_id`, key) as Row[];
  const snapshot = rows.find(row => row.playlist_snapshot)?.playlist_snapshot;
  for (const row of rows) delete row.playlist_snapshot;
  return { rows, playlists: typeof snapshot === 'string' ? JSON.parse(snapshot) as PlaylistSnapshot : undefined };
}

/** Reconcile source IDs with local IDs in the caller's transaction. */
export function syncPlaylists(db: DatabaseSync, source: PlaylistSnapshot) {
  const playlists = db.prepare(`SELECT p.source_playlist_id AS id, parent.source_playlist_id AS parent,
    p.name,p.position,p.type,p.smart_list FROM playlists p LEFT JOIN playlists parent ON parent.id=p.parent_id
    WHERE p.library_id=1 ORDER BY p.source_playlist_id`).all();
  const entries = db.prepare(`SELECT p.source_playlist_id AS playlist,t.source_track_id AS track,e.position
    FROM playlist_tracks e JOIN playlists p ON p.id=e.playlist_id JOIN tracks t ON t.id=e.track_id
    WHERE p.library_id=1 ORDER BY p.source_playlist_id,e.position`).all();
  if (JSON.stringify({ playlists, entries }) === JSON.stringify(source)) return false;

  const tracks = new Map(db.prepare('SELECT source_track_id,id FROM tracks WHERE library_id=1 AND is_active=1')
    .all().map(row => [String(row.source_track_id), Number(row.id)]));
  if (source.entries.some(entry => !tracks.has(entry.track))) throw new Error('Playlist tracks missing from library');
  const upsert = db.prepare(`INSERT INTO playlists(library_id,source_playlist_id,name,position,type,smart_list)
    VALUES(1,?,?,?,?,?) ON CONFLICT(library_id,source_playlist_id) DO UPDATE SET
    name=excluded.name,position=excluded.position,type=excluded.type,smart_list=excluded.smart_list RETURNING id`);
  const ids = new Map(source.playlists.map(p => [p.id, Number(upsert.get(p.id, p.name, p.position, p.type, p.smart_list)!.id)]));
  const parent = db.prepare('UPDATE playlists SET parent_id=? WHERE id=?');
  for (const p of source.playlists) parent.run(p.parent === null ? null : ids.get(p.parent)!, ids.get(p.id)!);

  db.exec('DELETE FROM playlist_tracks WHERE playlist_id IN (SELECT id FROM playlists WHERE library_id=1)');
  const remove = db.prepare('DELETE FROM playlists WHERE library_id=1 AND source_playlist_id=?');
  for (const old of playlists) if (!ids.has(String(old.id))) remove.run(old.id);
  const insert = db.prepare('INSERT INTO playlist_tracks(playlist_id,track_id,position) VALUES(?,?,?)');
  for (const entry of source.entries) insert.run(ids.get(entry.playlist)!, tracks.get(entry.track)!, entry.position);
  return true;
}

export function importPlaylists(target: string, source: string, key?: string) {
  if (!statSync(target).isFile()) throw new Error('Missing local library');
  const { rows, playlists } = readCatalog(source, `SELECT CAST(ID AS TEXT) AS source_id,
    CAST(MasterDBID AS TEXT) AS library FROM djmdContent WHERE rb_local_deleted=0`, key);
  if (!playlists || !rows.length) throw new Error('No source playlist snapshot');
  const db = new DatabaseSync(target);
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; PRAGMA defer_foreign_keys=ON');
    const library = db.prepare('SELECT source_library_id FROM libraries WHERE id=1').get();
    if (!library || rows.some(row => row.library !== library.source_library_id)) throw new Error('Unrelated source library');
    const changed = syncPlaylists(db, playlists);
    db.exec(changed ? 'COMMIT' : 'ROLLBACK');
    return { changed, playlists: playlists.playlists.length, entries: playlists.entries.length };
  } finally { db.close(); }
}
