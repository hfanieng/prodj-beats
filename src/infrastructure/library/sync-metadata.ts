import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { buildMetadata, type Row } from './import';

type RecordRow = Record<string, SQLOutputValue>;

// Columns come only from the built-in schema of the in-memory metadata snapshot.
function writer(db: DatabaseSync, table: string, columns: string[], pk = 'id') {
  const values = columns.map(c => c + '=?').join(',');
  const insert = db.prepare(`INSERT INTO ${table}(${columns.join(',')}) VALUES(${columns.map(() => '?')})`);
  const update = db.prepare(`UPDATE ${table} SET ${values} WHERE ${pk}=?`);
  return (row: RecordRow, previous?: RecordRow) => {
    const data = columns.map(c => row[c]);
    if (!previous) return Number(insert.run(...data).lastInsertRowid);
    update.run(...data, previous[pk]);
    return Number(previous[pk]);
  };
}

function fields(stage: DatabaseSync, table: string, ...excluded: string[]) {
  return stage.prepare('PRAGMA table_info(' + table + ')').all()
    .map(r => String(r.name)).filter(c => !excluded.includes(c));
}

function differs(columns: string[], row: RecordRow, old?: RecordRow) {
  return !old || columns.some(c => old[c] !== row[c]);
}

/** Remap temporary IDs to the existing library by source identity, never by row order or title. */
export function syncMetadata(db: DatabaseSync, rows: Row[], run: number, started: string) {
  const stage = new DatabaseSync(':memory:');
  const added = new Set<number>(), updated = new Set<number>(), inactive = new Set<number>();
  try {
    buildMetadata(stage, rows, started);
    function dimension(table: string, key: string, parent?: Map<number, number>) {
      const columns = fields(stage, table, 'id', 'artwork_id', 'sort_name');
      const save = writer(db, table, columns);
      const old = new Map(db.prepare('SELECT * FROM ' + table).all().map(row => [row[key], row]));
      const ids = new Map<number, number>();
      const changed = new Set<number>();
      for (const row of stage.prepare('SELECT * FROM ' + table).iterate()) {
        if (parent && row.artist_id != null) row.artist_id = parent.get(Number(row.artist_id))!;
        const prev = old.get(row[key]);
        const dirty = differs(columns, row, prev);
        const id = dirty ? save(row, prev) : Number(prev!.id);
        ids.set(Number(row.id), id);
        if (dirty) changed.add(id);
      }
      return { ids, changed };
    }
    const artists = dimension('artists', 'source_artist_id');
    const albums = dimension('albums', 'source_album_id', artists.ids);
    const genres = dimension('genres', 'source_genre_id');
    const keys = dimension('musical_keys', 'source_name');
    const existing = new Map(db.prepare('SELECT * FROM tracks').all().map(r => [r.master_song_id, r]));
    const columns = fields(stage, 'tracks', 'id', 'artwork_id', 'last_import_id');
    const save = writer(db, 'tracks', [...columns, 'last_import_id']);
    const audio = fields(stage, 'audio_properties');
    const saveAudio = writer(db, 'audio_properties', audio, 'track_id');
    const currentAudio = db.prepare('SELECT * FROM audio_properties WHERE track_id=?');
    const nextAudio = stage.prepare('SELECT * FROM audio_properties WHERE track_id=?');
    const credits = 'SELECT artist_id,role,position FROM track_artists WHERE track_id=? ORDER BY role,position';
    const currentCredits = db.prepare(credits), nextCredits = stage.prepare(credits);
    const removeCredits = db.prepare('DELETE FROM track_artists WHERE track_id=?');
    const addCredit = db.prepare('INSERT INTO track_artists(track_id,artist_id,role,position) VALUES(?,?,?,?)');
    const nextIssues = stage.prepare('SELECT code FROM validation_issues WHERE track_id=?');
    const close = db.prepare("UPDATE validation_issues SET resolved_at=? WHERE track_id=? AND component='metadata' AND resolved_at IS NULL");
    const warn = db.prepare(`INSERT INTO validation_issues(import_id,track_id,component,code,severity,detected_at)
      VALUES(?,?,'metadata',?,'warning',?)`);
    for (const row of stage.prepare('SELECT * FROM tracks').iterate()) {
      const old = existing.get(row.master_song_id);
      existing.delete(row.master_song_id);
      if (old && (old.source_track_id !== row.source_track_id || old.source_uuid !== row.source_uuid)) {
        throw new Error('Conflicting track identity');
      }
      const local = row.id;
      row.last_import_id = run;
      if (row.album_id != null) row.album_id = albums.ids.get(Number(row.album_id))!;
      if (row.genre_id != null) row.genre_id = genres.ids.get(Number(row.genre_id))!;
      if (row.musical_key_id != null) row.musical_key_id = keys.ids.get(Number(row.musical_key_id))!;
      const entries = nextCredits.all(local);
      for (const entry of entries) entry.artist_id = artists.ids.get(Number(entry.artist_id))!;
      const creditsChanged = !old || JSON.stringify(currentCredits.all(old.id)) !== JSON.stringify(entries);
      const props = nextAudio.get(local)!;
      const prevAudio = old && currentAudio.get(old.id);
      if (old) props.track_id = old.id;
      const audioChanged = differs(audio, props, prevAudio);
      const metadataChanged = differs(columns, row, old) || albums.changed.has(Number(row.album_id)) ||
        genres.changed.has(Number(row.genre_id)) || keys.changed.has(Number(row.musical_key_id)) ||
        entries.some(e => artists.changed.has(Number(e.artist_id)));
      if (!metadataChanged && !creditsChanged && !audioChanged) continue;
      const id = save(row, old);
      (old ? updated : added).add(id);
      if (audioChanged) { props.track_id = id; saveAudio(props, prevAudio); }
      if (creditsChanged) {
        removeCredits.run(id);
        for (const e of entries) addCredit.run(id, e.artist_id, e.role, e.position);
      }
      close.run(started, id);
      for (const issue of nextIssues.all(local)) warn.run(run, id, issue.code, started);
    }
    const retire = db.prepare('UPDATE tracks SET is_active=0,last_import_id=? WHERE id=?');
    for (const old of existing.values()) {
      if (!old.is_active) continue;
      retire.run(run, old.id);
      inactive.add(Number(old.id));
    }
    return { added, updated, inactive };
  } finally { stage.close(); }
}
