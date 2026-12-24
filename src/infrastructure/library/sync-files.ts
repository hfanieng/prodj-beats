import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { analysisWriter, section } from './analysis';
import { mediaWriter } from './media';
import { readSource, sourceRecorder, type Track, type FileType } from './sources';

export type FileRef = { path: string; size: number | null; hash: string | null };
type MediaTrack = Track & { image: string | null };

export async function syncFiles(db: DatabaseSync, run: number, root: string, started: string,
  references: Map<string, Map<FileType, FileRef>>) {
  const sources = sourceRecorder(db, run, started);
  const analysis = analysisWriter(db), media = mediaWriter(db);
  const manifest = createHash('sha256');
  const current = db.prepare(`SELECT id,file_type,relative_path,expected_size,expected_hash,sha256 FROM source_files
    WHERE track_id=? AND status!='superseded'`);
  const supersede = db.prepare("UPDATE source_files SET status='superseded' WHERE id=?");
  const closeFile = db.prepare('UPDATE validation_issues SET resolved_at=? WHERE source_file_id=? AND resolved_at IS NULL');
  const closeFlag = db.prepare(`UPDATE validation_issues SET resolved_at=? WHERE track_id=? AND code=? AND resolved_at IS NULL`);
  const removeWaves = db.prepare('DELETE FROM waveforms WHERE track_id=? AND source_file_id=?');
  const removeGrid = db.prepare('DELETE FROM beatgrids WHERE track_id=?');
  const removePhrases = db.prepare('DELETE FROM phrases WHERE track_id=?');
  const removeStructure = db.prepare('DELETE FROM song_structures WHERE track_id=?');
  const clearImage = db.prepare('UPDATE tracks SET artwork_id=NULL WHERE id=?');
  const mark = db.prepare('UPDATE tracks SET last_import_id=? WHERE id=?');
  const grid = db.prepare('SELECT beat_count FROM beatgrids WHERE track_id=?');
  const structure = db.prepare('SELECT end_beat,source_file_id FROM song_structures WHERE track_id=?');
  const lengths = db.prepare('SELECT count(DISTINCT sample_count) n FROM waveforms WHERE track_id=? AND samples_per_second=150');
  const missingImage = db.prepare(`SELECT code FROM validation_issues WHERE track_id=? AND resolved_at IS NULL
    AND code IN ('ARTWORK_MISSING','ARTWORK_UNREFERENCED')`);
  const changed = new Set<number>();
  let files = 0, scanned = 0;
  const tracks = db.prepare(`SELECT t.id,t.source_track_id AS source,t.master_song_id AS song,
    t.source_uuid AS uuid,a.analysis_path AS path,a.image_path AS image
    FROM tracks t JOIN audio_properties a ON a.track_id=t.id WHERE t.is_active=1 ORDER BY t.id`).all() as MediaTrack[];
  for (const track of tracks) {
    const { id } = track;
    const refs = references.get(track.source);
    if (!refs || !track.path || !/\.DAT$/i.test(track.path)) throw new Error('Missing analysis references');
    const old = current.all(id);
    const previous = new Map(old.map(r => [r.file_type, r]));
    if (previous.size !== old.length) throw new Error('Duplicate current sources');
    const dirty = new Set<FileType>();
    for (const type of ['DAT', 'EXT', '2EX', 'JPG'] as const) {
      const ref = refs.get(type), before = previous.get(type);
      const path = type === 'JPG' ? track.image : track.path.replace(/\.DAT$/i, '.' + type);
      if (!ref && type !== 'JPG') throw new Error('Incomplete analysis references');
      if (ref && ref.path !== path) throw new Error('Source path mismatch');
      const input = ref && readSource(root, ref.path, type);
      if (input) scanned++;
      manifest.update(JSON.stringify([track.song, type, path, ref?.size, ref?.hash, input?.digest]) + '\n');
      if (ref && before && before.sha256 === input?.digest && before.relative_path === ref.path.replace(/^\/+/, '') &&
          before.expected_size === ref.size && before.expected_hash === ref.hash) continue;
      if (!ref && !before) {
        const warning = track.image ? 'ARTWORK_UNREFERENCED' : 'ARTWORK_MISSING';
        if (missingImage.get(id)?.code === warning) continue;
      }
      dirty.add(type);
      if (before) {
        closeFile.run(started, before.id);
        supersede.run(before.id);
        removeWaves.run(id, before.id);
      }
      if (type === 'JPG') {
        closeFlag.run(started, id, 'ARTWORK_MISSING');
        closeFlag.run(started, id, 'ARTWORK_UNREFERENCED');
        if (!ref || !input) {
          clearImage.run(id);
          sources.warn(track, null, type, track.image ? 'ARTWORK_UNREFERENCED' : 'ARTWORK_MISSING');
          continue;
        }
        sources.record(track, type, ref, input);
        await media.writeCover(track, input);
      } else {
        if (!input || !ref) throw new Error('Missing analysis');
        const record = sources.record(track, type, ref, input,
          type === 'EXT' ? section(input.raw, 'PQT2') : null);
        if (type === 'DAT') {
          removeGrid.run(id);
          await analysis.writeGrid(track, record);
        } else if (type === 'EXT') {
          removePhrases.run(id);
          removeStructure.run(id);
          analysis.writePhrases(track, record, grid.get(id)?.beat_count as number | undefined);
        }
        media.writeWaves(track, type, input, record.id);
      }
      files++;
    }
    if (!dirty.size) continue;
    if (dirty.has('DAT') && !dirty.has('EXT')) {
      closeFlag.run(started, id, 'PHRASE_END_OUT_OF_RANGE');
      const end = structure.get(id), beats = grid.get(id);
      if (end && (!beats || Number(end.end_beat) > Number(beats.beat_count) + 1)) {
        sources.warn(track, Number(end.source_file_id), 'EXT', 'PHRASE_END_OUT_OF_RANGE');
      }
    }
    if (dirty.has('EXT') || dirty.has('2EX')) {
      closeFlag.run(started, id, 'WAVEFORM_LENGTH_DIFFERENCE');
      if (Number(lengths.get(id)?.n) > 1) sources.warn(track, null, 'EXT', 'WAVEFORM_LENGTH_DIFFERENCE');
    }
    changed.add(id);
    mark.run(run, id);
  }
  return { changed, scanned, files, digest: manifest.digest('hex') };
}
