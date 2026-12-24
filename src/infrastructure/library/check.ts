import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { decodePssi } from '../prodj-extended-analysis';
import { section } from './analysis';
import { unpack } from './media';
import { readSource, sha, type FileType } from './sources';

export function completedLibrary(db: DatabaseSync) {
  const libs = db.prepare('SELECT * FROM libraries').all();
  if (db.prepare('PRAGMA user_version').get()?.user_version !== 1 || libs.length !== 1 ||
      libs[0].id !== 1 || libs[0].source_type !== 'rekordbox' ||
      !db.prepare("SELECT 1 FROM import_runs WHERE status='complete' AND snapshot_scope='anlz-waveforms-artwork-v1'").get()) {
    throw new Error('Expected completed media import');
  }
  return libs[0];
}

export function lightingDigest(db: DatabaseSync) {
  const rows = db.prepare('SELECT * FROM track_lighting ORDER BY CAST(song_id AS INTEGER)').all()
    .map(({ import_id, ...row }) => Object.values(row));
  return sha(JSON.stringify(rows));
}

/** Check relational consistency even when the source files are offline. */
export function validateLibrary(db: DatabaseSync) {
  completedLibrary(db);
  if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('SQLite integrity failure');
  }
  const lighting = db.prepare(`SELECT id,snapshot_sha256 FROM import_runs
    WHERE snapshot_scope='lighting-links-v1' ORDER BY id DESC LIMIT 1`).get();
  if (lighting && (lightingDigest(db) !== lighting.snapshot_sha256 ||
      db.prepare('SELECT 1 FROM track_lighting WHERE import_id!=? LIMIT 1').get(lighting.id))) {
    throw new Error('Invalid lighting snapshot');
  }
  const checks = {
    metadata: `SELECT 1 FROM tracks t LEFT JOIN audio_properties a ON a.track_id=t.id WHERE a.track_id IS NULL`,
    files: `SELECT track_id,file_type FROM source_files WHERE status!='superseded'
      GROUP BY track_id,file_type HAVING count(*)>1`,
    coverage: `SELECT t.id FROM tracks t LEFT JOIN waveforms w ON w.track_id=t.id WHERE t.is_active=1
      GROUP BY t.id HAVING count(w.type)!=7`,
    waves: `SELECT 1 FROM waveforms w JOIN source_files f ON w.source_file_id=f.id
      WHERE f.track_id!=w.track_id OR f.status='superseded' OR w.sample_count<=0 OR
      w.type NOT IN ('PWAV','PWV2','PWV3','PWV4','PWV5','PWV6','PWV7') OR
      f.file_type!=CASE WHEN w.type IN ('PWAV','PWV2') THEN 'DAT' WHEN w.type IN ('PWV6','PWV7') THEN '2EX' ELSE 'EXT' END OR
      w.samples_per_second IS NOT CASE WHEN w.type IN ('PWV3','PWV5','PWV7') THEN 150 END`,
    grids: `SELECT 1 FROM beatgrids b JOIN source_files f ON f.id=b.source_file_id
      WHERE f.track_id!=b.track_id OR f.file_type!='DAT' OR f.status='superseded'
      OR length(b.data)!=8*b.beat_count OR b.first_beat_ms>b.last_beat_ms`,
    phrases: `SELECT s.track_id FROM song_structures s JOIN source_files f ON f.id=s.source_file_id
      LEFT JOIN phrases p ON p.track_id=s.track_id GROUP BY s.track_id
      HAVING f.track_id!=s.track_id OR f.file_type!='EXT' OR f.status='superseded' OR
      count(p.position)!=s.phrase_count OR min(p.position)!=1 OR max(p.position)!=s.phrase_count
      OR max(p.end_beat_exclusive)!=s.end_beat`,
    boundaries: `SELECT 1 FROM phrases p JOIN phrases n ON n.track_id=p.track_id AND n.position=p.position+1
      WHERE p.end_beat_exclusive!=n.start_beat`,
    artwork: `SELECT 1 FROM tracks t LEFT JOIN artwork a ON t.artwork_id=a.id
      LEFT JOIN source_files f ON f.track_id=t.id AND f.file_type='JPG' AND f.status!='superseded'
      WHERE a.sha256 IS NOT f.sha256`,
    warnings: `WITH flags AS (SELECT track_id, max(code='BEATGRID_MISSING') AS gridMissing,
      max(code='PHRASES_MISSING') AS phrasesMissing,max(code='PHRASE_END_OUT_OF_RANGE') AS overrun,
      max(code IN ('ARTWORK_MISSING','ARTWORK_UNREFERENCED')) AS noCover
      FROM validation_issues WHERE resolved_at IS NULL GROUP BY track_id)
      SELECT 1 FROM tracks t LEFT JOIN flags ON flags.track_id=t.id LEFT JOIN beatgrids b ON b.track_id=t.id
      LEFT JOIN song_structures s ON s.track_id=t.id WHERE t.is_active=1 AND (
      (b.track_id IS NULL)!=coalesce(gridMissing,0) OR (s.track_id IS NULL)!=coalesce(phrasesMissing,0) OR
      (s.track_id IS NOT NULL AND (b.track_id IS NULL OR s.end_beat>b.beat_count+1))!=coalesce(overrun,0) OR
      (t.artwork_id IS NULL)!=coalesce(noCover,0))`
  };
  for (const [component, sql] of Object.entries(checks)) {
    if (db.prepare(sql + ' LIMIT 1').get()) throw new Error('Invalid library ' + component);
  }
  for (const image of db.prepare('SELECT sha256,data FROM artwork').iterate()) {
    if (sha(Buffer.from(image.data as Uint8Array)) !== image.sha256) throw new Error('Invalid artwork digest');
  }
  const counts = db.prepare(`SELECT count(*) AS active, count(t.artwork_id) AS covers,
    sum(v.beat_count) AS beats, sum(v.phrase_count) AS phrases, sum(v.waveform_count) AS waveforms,
    (SELECT count(*) FROM validation_issues i JOIN tracks a ON a.id=i.track_id
      WHERE a.is_active=1 AND i.resolved_at IS NULL) AS warnings
    FROM tracks t JOIN v_track_analysis v ON v.track_id=t.id WHERE t.is_active=1`).get()!;
  return { active: Number(counts.active), covers: Number(counts.covers), beats: Number(counts.beats),
    phrases: Number(counts.phrases), waveforms: Number(counts.waveforms), warnings: Number(counts.warnings) };
}

// The full check is deliberately independent of the incremental change detector.
function compareSources(db: DatabaseSync, root: string) {
  const wave = db.prepare('SELECT * FROM waveforms WHERE track_id=? AND type=?');
  const grid = db.prepare('SELECT data FROM beatgrids WHERE track_id=?');
  const structure = db.prepare('SELECT mood,lighting_bank,phrase_sha256 FROM song_structures WHERE track_id=?');
  const phrases = db.prepare(`SELECT start_beat AS startBeat,end_beat_exclusive-start_beat AS beats,kind,source_kind
    FROM phrases WHERE track_id=? ORDER BY position`);
  let checked = 0;
  for (const f of db.prepare(`SELECT f.* FROM source_files f JOIN tracks t ON f.track_id=t.id
    WHERE t.is_active=1 AND f.status!='superseded'`).iterate()) {
    const type = f.file_type as FileType;
    const { raw, digest } = readSource(root, String(f.relative_path), type);
    if (digest !== f.sha256 || raw.length !== f.actual_size) throw new Error('Changed source file');
    checked++;
    if (type === 'JPG') continue;
    for (const block of unpack(raw, type)) {
      const row = wave.get(f.track_id, block.name);
      if (!row || row.source_file_id !== f.id || row.sample_count !== block.count ||
          row.bytes_per_sample !== block.width || !block.data.equals(row.data as Uint8Array)) {
        throw new Error('Waveform mismatch');
      }
    }
    if (type === 'DAT') {
      const data = section(raw, 'PQTZ')?.subarray(24);
      const stored = grid.get(f.track_id);
      if (stored ? !data?.equals(stored.data as Uint8Array) : data?.length) throw new Error('Beatgrid mismatch');
    } else if (type === 'EXT') {
      const tag = section(raw, 'PSSI');
      const s = tag && decodePssi(tag, true);
      const stored = structure.get(f.track_id);
      const extra = section(raw, 'PQT2');
      if (extra ? !f.pqt2_data || !extra.equals(f.pqt2_data as Uint8Array) : f.pqt2_data != null) {
        throw new Error('Extended grid mismatch');
      }
      if (!tag && !stored) continue;
      const rows = phrases.all(f.track_id);
      const json = JSON.stringify(rows.map(({ startBeat, beats, kind }) => ({ startBeat, beats, kind })));
      if (!s || !stored || s.structure.mood !== stored.mood || s.structure.bank !== stored.lighting_bank ||
          sha(json) !== stored.phrase_sha256 || json !== JSON.stringify(s.structure.phrases) ||
          rows.some((p,i) => p.source_kind !== s.sourceKinds[i])) throw new Error('Phrase mismatch');
    }
  }
  return checked;
}

export function checkLibrary(target: string, root?: string) {
  if (!statSync(target).isFile()) throw new Error('Missing library');
  const db = new DatabaseSync(target, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; BEGIN');
    return { ...validateLibrary(db), filesChecked: root ? compareSources(db, root) : 0 };
  } finally { db.close(); }
}
