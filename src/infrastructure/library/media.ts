import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { anlzSections } from '../prodj-extended-analysis';
import { readLibraryRows } from '../rekordbox-library';
import { assertReference, readSource, sourceRecorder, type Reference, type Track } from './sources';

const scope = 'anlz-waveforms-artwork-v1';
const query = `SELECT CAST(c.MasterDBID AS TEXT) AS library, CAST(c.MasterSongID AS TEXT) AS song,
  CAST(c.ID AS TEXT) AS source, c.UUID AS uuid, c.ImagePath AS image, c.AnalysisDataPath AS analysis,
  m.Path AS path, m.Size AS size, m.Hash AS hash
  FROM djmdContent c JOIN contentFile m ON c.ID=m.ContentID
  WHERE c.rb_local_deleted=0 AND m.rb_local_deleted=0 AND upper(substr(m.Path,-4)) IN ('.2EX','.JPG')`;

export const formats = {
  DAT: [['PWAV', 20, 1, null], ['PWV2', 20, 1, null]],
  EXT: [['PWV3', 24, 1, 150], ['PWV4', 24, 6, null], ['PWV5', 24, 2, 150]],
  '2EX': [['PWV6', 20, 3, null], ['PWV7', 24, 3, 150]]
} as const;

// Keep the original packed samples. Converting to the live peak envelope would discard detail.
export function unpack(raw: Buffer, type: keyof typeof formats) {
  const tags = anlzSections(raw);
  if (!tags || raw.readUInt32BE(8) !== raw.length) throw new Error('Invalid ANLZ file');
  return formats[type].map(([name, header, width, rate]) => {
    const matches = tags.filter(t => t.toString('latin1', 0, 4) === name);
    const tag = matches[0];
    const short = name === 'PWAV' || name === 'PWV2';
    if (matches.length !== 1 || tag.length < header || tag.readUInt32BE(4) !== header ||
        (!short && tag.readUInt32BE(12) !== width)) throw new Error('Missing or invalid waveform');
    const count = tag.readUInt32BE(short ? 12 : 16);
    if (!count || tag.length !== header + count * width) throw new Error('Invalid waveform length');
    return { name, count, rate, width, data: tag.subarray(header) };
  });
}

type MediaReference = Reference & { analysis: string; image: string | null };
type MediaTrack = Track & { image: string | null };

export function mediaWriter(db: DatabaseSync) {
  const wave = db.prepare(`INSERT INTO waveforms(track_id,type,sample_count,samples_per_second,
    bytes_per_sample,encoding,data,source_file_id) VALUES(?,?,?,?,?,?,?,?)`);
  const artwork = db.prepare(`INSERT INTO artwork(sha256,mime_type,width,height,size_bytes,data)
    VALUES(?,'image/jpeg',?,?,?,?)`);
  const assign = db.prepare('UPDATE tracks SET artwork_id=? WHERE id=?');
  const images = new Map(db.prepare('SELECT sha256,id FROM artwork').all().map(row =>
    [String(row.sha256), Number(row.id)]));

  function writeWaves(track: Track, type: keyof typeof formats, input: ReturnType<typeof readSource>,
    id: number | bigint, counts?: Set<number>) {
    const blocks = unpack(input.raw, type);
    for (const { name, count, rate, width, data } of blocks) {
      wave.run(track.id, name, count, rate, width, 'ANLZ-' + name, data, id);
      if (rate) counts?.add(count);
    }
    return blocks.length;
  }

  async function writeCover(track: Track, input: ReturnType<typeof readSource>) {
    let id = images.get(input.digest);
    if (id === undefined) {
      const meta = await sharp(input.raw).metadata();
      if (meta.format !== 'jpeg' || !meta.width || !meta.height) throw new Error('Invalid JPEG cover');
      id = Number(artwork.run(input.digest, meta.width, meta.height, input.raw.length, input.raw).lastInsertRowid);
      images.set(input.digest, id);
    }
    assign.run(id, track.id);
  }
  return { writeWaves, writeCover, images };
}

export async function importMedia(target: string, source: string, root: string, key?: string) {
  if (!statSync(target).isFile()) throw new Error('Missing library');
  const db = new DatabaseSync(target);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE');
    const libs = db.prepare('SELECT * FROM libraries').all();
    const lib = libs[0];
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1 || libs.length !== 1 ||
        lib.source_type !== 'rekordbox' ||
        !db.prepare("SELECT 1 FROM import_runs WHERE status='complete' AND snapshot_scope='anlz-grid-phrases-v1'").get()) {
      throw new Error('Expected completed beatgrid and phrase import');
    }
    if (db.prepare('SELECT 1 FROM import_runs WHERE snapshot_scope=?').get(scope) ||
        db.prepare('SELECT 1 FROM waveforms UNION ALL SELECT 1 FROM artwork LIMIT 1').get()) {
      throw new Error('Media already imported');
    }
    const tracks = db.prepare(`SELECT t.id,t.source_track_id AS source,t.master_song_id AS song,
      t.source_uuid AS uuid,a.analysis_path AS path,a.image_path AS image
      FROM tracks t LEFT JOIN audio_properties a ON a.track_id=t.id WHERE t.is_active=1 ORDER BY t.id`).all() as MediaTrack[];
    const rows = readLibraryRows(source, query, key) as MediaReference[];
    const refs = new Map(rows.map(r => [r.source + ':' + r.path.slice(-3).toUpperCase(), r]));
    if (!tracks.length || refs.size !== rows.length) throw new Error('Ambiguous media references');
    const started = new Date().toISOString();
    const run = db.prepare(`INSERT INTO import_runs(library_id,started_at,importer_version,source_version,
      snapshot_sha256,snapshot_scope,status,tracks_total) VALUES(?,?,'1',?,?,?,'running',?)`)
      .run(lib.id, started, lib.source_version, '0'.repeat(64), scope, tracks.length).lastInsertRowid;
    const manifest = createHash('sha256');
    const sources = sourceRecorder(db, run, started, manifest);
    const previous = db.prepare('SELECT id,relative_path,sha256 FROM source_files WHERE track_id=? AND file_type=?');
    const { writeWaves, writeCover, images } = mediaWriter(db);
    let covers = 0, waveforms = 0;
    for (const track of tracks) {
      const ext = refs.get(track.source + ':2EX');
      assertReference(ext, track, lib.source_library_id);
      if (ext.analysis !== track.path || ext.image !== track.image ||
          ext.path !== track.path.replace(/\.DAT$/i, '.2EX')) throw new Error('Changed media paths');
      refs.delete(track.source + ':2EX');
      const counts = new Set<number>();
      for (const type of ['DAT', 'EXT', '2EX'] as const) {
        const path = track.path.replace(/\.DAT$/i, '.' + type);
        const input = readSource(root, path, type);
        let id: number | bigint;
        if (type === '2EX') {
          id = sources.record(track, type, ext, input).id;
        } else {
          const files = previous.all(track.id, type);
          const f = files[0];
          if (files.length !== 1 || f.relative_path !== path.replace(/^\/+/, '') || f.sha256 !== input.digest) {
            throw new Error('Analysis changed since beatgrid import');
          }
          id = Number(f.id);
          manifest.update(JSON.stringify([track.song, path, input.digest]) + '\n');
        }
        waveforms += writeWaves(track, type, input, id, counts);
      }
      if (counts.size > 1) sources.warn(track, null, 'EXT', 'WAVEFORM_LENGTH_DIFFERENCE');

      const jpg = refs.get(track.source + ':JPG');
      if (!jpg) {
        sources.warn(track, null, 'JPG', track.image ? 'ARTWORK_UNREFERENCED' : 'ARTWORK_MISSING');
        manifest.update(JSON.stringify([track.song, track.image, null]) + '\n');
        continue;
      }
      assertReference(jpg, track, lib.source_library_id);
      if (jpg.path !== track.image) throw new Error('Artwork path mismatch');
      refs.delete(track.source + ':JPG');
      const input = readSource(root, jpg.path, 'JPG');
      sources.record(track, 'JPG', jpg, input);
      await writeCover(track, input);
      covers++;
    }
    if (refs.size || db.prepare('PRAGMA foreign_key_check').get() ||
        db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('Media integrity check failed');
    db.prepare(`UPDATE import_runs SET status='complete',finished_at=?,snapshot_sha256=?,tracks_updated=?,
      issue_count=? WHERE id=?`).run(new Date().toISOString(), manifest.digest('hex'), tracks.length, sources.issues, run);
    db.exec('COMMIT');
    return { tracks: tracks.length, waveforms, covers, uniqueImages: images.size, issues: sources.issues };
  } finally { db.close(); }
}
