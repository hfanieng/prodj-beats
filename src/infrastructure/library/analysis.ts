import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import alphatheta from 'alphatheta-connect';
import { readLibraryRows } from '../rekordbox-library';
import { anlzSections, decodePssi } from '../prodj-extended-analysis';
import { assertReference, readSource, sha, sourceRecorder, type Reference, type Track } from './sources';

const references = `SELECT CAST(c.MasterDBID AS TEXT) AS library, CAST(c.MasterSongID AS TEXT) AS song,
  CAST(c.ID AS TEXT) AS source, c.UUID AS uuid, m.Path AS path, m.Size AS size, m.Hash AS hash
  FROM djmdContent c JOIN contentFile m ON c.ID=m.ContentID
  WHERE c.rb_local_deleted=0 AND m.rb_local_deleted=0 AND upper(substr(m.Path,-4)) IN ('.DAT','.EXT')`;
export function section(raw: Buffer, name: string) {
  const tags = anlzSections(raw)?.filter(tag => tag.toString('latin1', 0, 4) === name);
  if (!tags || tags.length > 1 || raw.readUInt32BE(8) !== raw.length) throw new Error('Invalid ANLZ sections');
  return tags[0];
}

async function beatgrid(raw: Buffer) {
  const tag = section(raw, 'PQTZ');
  if (!tag) return;
  if (tag.length < 24 || tag.readUInt32BE(4) !== 24 || tag.length !== 24 + 8 * tag.readUInt32BE(20)) {
    throw new Error('Invalid PQTZ length');
  }
  if (tag.length === 24) return;
  const { beatGrid } = await alphatheta.loadAnlz({ analyzePath: 'local' }, 'DAT', async () => raw);
  if (!beatGrid || beatGrid.length !== tag.readUInt32BE(20)) throw new Error('Invalid beat count');
  let min = Infinity, max = 0;
  for (const [i, beat] of beatGrid.entries()) {
    if (beat.count < 1 || beat.count > 4 || !(beat.bpm > 0) || (i && beat.offset <= beatGrid[i-1].offset)) {
      throw new Error('Invalid beat');
    }
    const tempo = Math.round(beat.bpm * 100);
    min = Math.min(min, tempo);
    max = Math.max(max, tempo);
  }
  return { count: beatGrid.length, first: beatGrid[0].offset, last: beatGrid.at(-1)!.offset,
    min, max, data: tag.subarray(24) };
}

type Recorded = ReturnType<ReturnType<typeof sourceRecorder>['record']>;

export function analysisWriter(db: DatabaseSync) {
  const gridInsert = db.prepare(`INSERT INTO beatgrids(track_id,beat_count,first_beat_ms,last_beat_ms,
    min_bpm_x100,max_bpm_x100,encoding,data,source_file_id) VALUES(?,?,?,?,?,?,'PQTZ-BE-8',?,?)`);
  const structure = db.prepare(`INSERT INTO song_structures(track_id,mood,lighting_bank,phrase_count,
    end_beat,phrase_sha256,source_file_id) VALUES(?,?,?,?,?,?,?)`);
  const phrase = db.prepare(`INSERT INTO phrases(track_id,position,kind,start_beat,end_beat_exclusive,source_kind)
    VALUES(?,?,?,?,?,?)`);

  async function writeGrid(track: Track, dat: Recorded) {
    const grid = await beatgrid(dat.raw);
    if (grid) {
      gridInsert.run(track.id, grid.count, grid.first, grid.last, grid.min, grid.max, grid.data, dat.id);
    } else dat.warn('BEATGRID_MISSING');
    return grid?.count;
  }

  function writePhrases(track: Track, ext: Recorded, beatCount?: number) {
    const tag = section(ext.raw, 'PSSI');
    if (!tag) { ext.warn('PHRASES_MISSING'); return 0; }
    const decoded = decodePssi(tag, true);
    if (!decoded) throw new Error('Incomplete PSSI');
    const { structure: s, endBeat, sourceKinds } = decoded;
    if (!beatCount || endBeat > beatCount + 1) ext.warn('PHRASE_END_OUT_OF_RANGE');
    structure.run(track.id, s.mood, s.bank, s.phrases.length, endBeat, sha(JSON.stringify(s.phrases)), ext.id);
    for (const [i, p] of s.phrases.entries()) {
      phrase.run(track.id, i + 1, p.kind, p.startBeat, p.startBeat + p.beats, sourceKinds[i]);
    }
    return s.phrases.length;
  }
  return { writeGrid, writePhrases };
}

/** One initial pass over the existing metadata library. Never merge unrelated exports. */
export async function importAnalysis(target: string, source: string, root: string, key?: string) {
  if (!statSync(target).isFile()) throw new Error('Missing library');
  const db = new DatabaseSync(target);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE');
    const libraries = db.prepare('SELECT * FROM libraries').all();
    const lib = libraries[0];
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1 || libraries.length !== 1 ||
        lib.source_type !== 'rekordbox' || !db.prepare("SELECT 1 FROM import_runs WHERE status='complete' AND snapshot_scope='metadata-json-v1'").get()) {
      throw new Error('Expected a completed metadata import');
    }
    if (db.prepare("SELECT 1 FROM import_runs WHERE snapshot_scope='anlz-grid-phrases-v1'").get() ||
        db.prepare("SELECT 1 FROM source_files WHERE file_type IN ('DAT','EXT')").get()) {
      throw new Error('Analysis already imported');
    }
    const tracks = db.prepare(`SELECT t.id,t.source_track_id AS source,t.master_song_id AS song,
      t.source_uuid AS uuid,a.analysis_path AS path FROM tracks t LEFT JOIN audio_properties a ON a.track_id=t.id
      WHERE t.is_active=1 ORDER BY t.id`).all() as Track[];
    const rows = readLibraryRows(source, references, key) as Reference[];
    const refs = new Map(rows.map(r => [r.path, r]));
    if (!tracks.length || refs.size !== rows.length || rows.length !== tracks.length * 2) {
      throw new Error('Incomplete or ambiguous analysis references');
    }
    const started = new Date().toISOString();
    const run = db.prepare(`INSERT INTO import_runs(library_id,started_at,importer_version,source_version,
      snapshot_sha256,snapshot_scope,status,tracks_total) VALUES(?,?,'1',?,?,'anlz-grid-phrases-v1','running',?)`)
      .run(lib.id, started, lib.source_version, '0'.repeat(64), tracks.length).lastInsertRowid;
    const manifest = createHash('sha256');
    const sources = sourceRecorder(db, run, started, manifest);
    const writer = analysisWriter(db);
    let grids = 0, structures = 0, phrases = 0;
    function load(track: Track, type: 'DAT' | 'EXT') {
      if (!track.path || !/\.DAT$/i.test(track.path)) throw new Error('Invalid analysis path');
      const path = type === 'DAT' ? track.path : track.path.replace(/\.DAT$/i, '.EXT');
      const ref = refs.get(path);
      assertReference(ref, track, lib.source_library_id);
      refs.delete(path);
      const input = readSource(root, path, type);
      return sources.record(track, type, ref, input, type === 'EXT' ? section(input.raw, 'PQT2') : null);
    }

    for (const track of tracks) {
      const dat = load(track, 'DAT');
      const count = await writer.writeGrid(track, dat);
      if (count) grids++;
      const n = writer.writePhrases(track, load(track, 'EXT'), count);
      if (n) structures++;
      phrases += n;
    }
    const issues = sources.issues;
    if (refs.size || db.prepare('PRAGMA foreign_key_check').get() ||
        db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('Analysis integrity check failed');
    db.prepare(`UPDATE import_runs SET status='complete',finished_at=?,snapshot_sha256=?,tracks_updated=?,
      issue_count=? WHERE id=?`).run(new Date().toISOString(), manifest.digest('hex'), tracks.length, issues, run);
    db.exec('COMMIT');
    return { tracks: tracks.length, grids, structures, phrases, issues };
  } finally { db.close(); } // Closing rolls back any uncommitted changes.
}
