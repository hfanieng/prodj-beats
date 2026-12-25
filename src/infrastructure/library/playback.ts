import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { LibraryMatch, LightingLookup } from '../../application/cached-event-source';
import { libraryAssetsSchema, structureEventSchema } from '../../domain/events';
import { spectrumFromPwv7 } from '../../domain/frequency';
import { identifyTrack, type LibraryOption, type OscIdentity } from '../../domain/osc-identification';
import { samplePeaks } from '../../domain/waveform';

export function libraryOptions(db: DatabaseSync, title: string, artist: string) {
  return db.prepare(`SELECT id,album,bpm_x100,duration_ms,musical_key FROM v_library_tracks
    WHERE title=? AND artist=? ORDER BY id`).all(title, artist) as unknown as LibraryOption[];
}

/** A player/export ID is never a library key. Resolve uniqueness before fetching any blobs. */
export function openPlaybackLibrary(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1 ||
        !db.prepare("SELECT 1 FROM import_runs WHERE status='complete' AND snapshot_scope='anlz-waveforms-artwork-v1'").get()) {
      throw new Error('Unsupported playback library');
    }
    const find = db.prepare(`SELECT t.id,t.album,t.musical_key,t.release_year,t.bpm_x100,t.artwork_id
      FROM v_library_tracks t JOIN song_structures s ON s.track_id=t.id
      WHERE t.title=? AND t.artist=? AND t.duration_ms=? AND s.phrase_sha256=? AND s.phrase_count>0 LIMIT 2`);
    const lighting = db.prepare(`SELECT bank,master_db_id,song_id,user_sha256,macros_sha256
      FROM v_track_lighting WHERE track_id=? AND identity_matches=1`);
    const cover = db.prepare(`SELECT data FROM artwork WHERE id=? AND mime_type='image/jpeg' AND size_bytes<=3145728`);
    const wave = db.prepare(`SELECT data FROM waveforms WHERE track_id=? AND type='PWV5'
      AND samples_per_second=150 AND bytes_per_sample=2 AND sample_count BETWEEN 1 AND 1080000`);

    const threeBand = db.prepare(`SELECT data FROM waveforms WHERE track_id=? AND type='PWV7'
      AND samples_per_second=150 AND bytes_per_sample=3 AND sample_count BETWEEN 1 AND 1080000
      AND length(data)=sample_count*3`);
    function spectrum(id: number) {
      const raw = threeBand.get(id)?.data;
      return raw instanceof Uint8Array ? spectrumFromPwv7(raw) : undefined;
    }

    function resolveOsc({ title, artist, album, duration_ms, base_bpm }: OscIdentity) {
      const identity = { title, artist, album, duration_ms, base_bpm };
      db.exec('BEGIN');
      try {
        const match = identifyTrack(identity, libraryOptions(db, identity.title, identity.artist));
        return match.grade === 'strict' && match.selectedId != null ? spectrum(match.selectedId) : undefined;
      } finally { db.exec('ROLLBACK'); }
    }

    function resolve(identity: LightingLookup): LibraryMatch | null {
      if (!identity.title || !identity.artist || !identity.durationMs || !identity.phrases.length) return null;
      const hash = createHash('sha256').update(JSON.stringify(identity.phrases)).digest('hex');
      db.exec('BEGIN');
      try {
        const rows = find.all(identity.title, identity.artist, identity.durationMs, hash);
        if (rows.length !== 1) return null;
        const t = rows[0];
        const bank = lighting.get(t.id);
        const image = t.artwork_id == null ? null : cover.get(t.artwork_id)?.data;
        const raw = wave.get(t.id)?.data;
        // PWV5 encodes height in bits 2..6 of each big-endian word.
        const waveform = raw instanceof Uint8Array
          ? samplePeaks(raw.length / 2, i => (raw[2 * i + 1] >> 2) & 31) : undefined;
        const library = libraryAssetsSchema.parse({
          spectrum: spectrum(Number(t.id)), album: t.album, keyName: t.musical_key, year: t.release_year,
          tempo: t.bpm_x100 == null ? null : Number(t.bpm_x100) / 100,
          jpg: image instanceof Uint8Array ? Buffer.from(image).toString('base64') : undefined, waveform
        });
        const cachedBank = bank && structureEventSchema.shape.payload.shape.cachedBank.parse({
          bank: bank.bank, origin: 'sqlite', masterDbId: Number(bank.master_db_id), songId: Number(bank.song_id),
          snapshotSha256: bank.user_sha256, macroSnapshotSha256: bank.macros_sha256
        });
        return { library, cachedBank };
      } finally { db.exec('ROLLBACK'); }
    }
    return { resolve, resolveOsc, close: () => db.close() };
  } catch (error) { db.close(); throw error; }
}
