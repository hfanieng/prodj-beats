import { djayKeyLabel, normalizeMusicalKey } from './djay-key.ts';

type FieldSource = 'osc' | 'cache' | 'library' | null;
export type RecordedTrack = {
  artist_source?: FieldSource; album_source?: FieldSource;
  effective_artist?: string | null; effective_album?: string | null;
  supplement_song_key?: number | null; supplement_candidates?: number | null; supplement_library_id?: number | null;
  origin: string; match_status: string; library_track_id: number | null;
  artist: string | null; title: string | null; album: string | null; duration_ms: number | null;
  base_bpm: number | null; song_key: number | null;
};
export type OscIdentity = { title: string; artist: string | null; album: string | null; song_key?: number | null; duration_ms: number; base_bpm: number };
export type LibraryOption = {
  id: number; artist?: string | null; album: string | null; bpm_x100: number | null; duration_ms: number | null; musical_key: string | null;
};

const durationLimitMs = 1000;
const collisionWindowMs = 2000;
const bpmLimit = 0.1;
const positive = (n: number | null): n is number => n != null && Number.isFinite(n) && n > 0;
const present = (v: string | null) => !!v?.trim() && v !== '[redacted]';

type Evidence = Pick<RecordedTrack, 'album' | 'duration_ms' | 'base_bpm'> & { song_key?: number | null };

function sameSongKey(code: number | null | undefined, musicalKey: string | null) {
  const oscKey = djayKeyLabel(code);
  const key = normalizeMusicalKey(musicalKey ?? '');
  return key && oscKey ? oscKey === key.number + key.letter : null;
}

function compareOptions(s: Evidence, rows: LibraryOption[]) {
  return rows.map(r => {
    const sameKey = sameSongKey(s.song_key, r.musical_key);
    const durationDeltaMs = positive(s.duration_ms) && positive(r.duration_ms) ? s.duration_ms - r.duration_ms : null;
    const bpmDelta = positive(s.base_bpm) && positive(r.bpm_x100)
      ? (Math.round(s.base_bpm * 100) - r.bpm_x100) / 100 : null;
    const sameAlbum = present(s.album) && present(r.album) ? s.album === r.album : null;
    const issues: string[] = [];
    if (durationDeltaMs == null) issues.push('duration-missing');
    else if (Math.abs(durationDeltaMs) > durationLimitMs) issues.push('duration');
    if (bpmDelta == null) issues.push('bpm-missing');
    else if (Math.abs(bpmDelta) > bpmLimit) issues.push('bpm');
    if (sameAlbum === false) issues.push('album');
    if (sameKey === false) issues.push('key');
    // Keep the original recorder criterion visible even for rejected alternatives.
    const eligible = durationDeltaMs != null && Math.abs(durationDeltaMs) <= durationLimitMs &&
      sameAlbum !== false && Math.abs(bpmDelta ?? 0) <= bpmLimit;
    return { id: r.id, durationDeltaMs, bpmDelta, sameAlbum, sameKey, eligible, issues };
  });
}

function nearby(c: { durationDeltaMs: number | null }) {
  return c.durationDeltaMs == null || Math.abs(c.durationDeltaMs) <= collisionWindowMs;
}

// Preselection only. Callers supply exact full-title rows and confirm the
// original song tempo and key before comparing grids.
export function tempoCandidate(s: RecordedTrack | OscIdentity, rows: LibraryOption[]) {
  if ('match_status' in s && (s.origin !== 'osc' || !['incomplete', 'conflict'].includes(s.match_status) ||
      s.library_track_id != null || s.supplement_candidates != null ||
      (s.artist_source != null && s.artist_source !== 'osc') ||
      (s.album_source != null && s.album_source !== 'osc'))) return;
  if (!present(s.title) || !present(s.album) || !positive(s.base_bpm) || !positive(s.duration_ms)) return;
  const options = rows.filter(r => !present(s.artist) || r.artist === s.artist);
  const near = compareOptions(s, options).filter(nearby);
  if (near.length !== 1) return;
  const c = near[0];
  const row = options.find(r => r.id === c.id)!;
  if (!present(row.artist ?? null) || !row.musical_key || !positive(row.bpm_x100) ||
      c.durationDeltaMs == null || Math.abs(c.durationDeltaMs) > durationLimitMs ||
      c.sameAlbum !== true || c.bpmDelta == null || Math.abs(c.bpmDelta) <= bpmLimit) return;

  // Scale djay into the library's tempo units, independent of the actual grid ratio.
  const bpm = Math.round(s.base_bpm * 100);
  for (const factor of [1, 2, 0.5]) {
    const delta = bpm * factor - row.bpm_x100;
    if (Math.abs(delta) <= 15) return {
      id: c.id, factor, bpmDelta: c.bpmDelta, normalizedDelta: delta / 100,
      confirms: (originalBpm: number | null, originalKey: number | null) =>
        positive(originalBpm) && Math.round(originalBpm * 100) === bpm && sameSongKey(originalKey, row.musical_key) === true
    };
  }
}

// Exact, unabridged title only. Nearby versions can veto a field but cannot grant a match.
export function supplementMetadata(s: Evidence & { title: string; artist: string | null },
  rows: LibraryOption[]) {
  if (!present(s.title) || !positive(s.duration_ms) || !positive(s.base_bpm) ||
      (present(s.artist) && present(s.album))) return null;
  const options = rows.filter(r => !present(s.artist) || r.artist === s.artist);
  const comparisons = compareOptions(s, options);
  if (!comparisons.some(c => c.eligible && c.bpmDelta != null &&
      (!present(s.album) || c.sameAlbum === true) && (s.song_key == null || c.sameKey === true))) return null;
  const near = options.filter((_, i) => nearby(comparisons[i]!));
  function consensus(field: 'artist' | 'album') {
    const value = near[0]?.[field] ?? null;
    return !present(s[field]) && present(value ?? null) && near.every(r => r[field] === value) ? value : null;
  }
  const artist = consensus('artist'), album = consensus('album');
  if (!artist && !album) return null;
  return { artist, album, count: near.length, id: near.length === 1 ? near[0]!.id : null };
}

// Supply every exact full-title match when the OSC artist is missing.
// Never narrow the search using a suggested artist, album or library ID.
export function identifyTrack(s: RecordedTrack | OscIdentity, rows: LibraryOption[]) {
  const live = !('match_status' in s);
  const partial = !present(s.artist) || !present(s.album);
  const evidence = !live && s.supplement_candidates != null
    ? { ...s, song_key: s.supplement_song_key } : s;
  const candidates = compareOptions(evidence, rows);
  type Grade = 'supplemented' | 'strict' | 'provisional' | 'ambiguous' | 'incomplete' | 'unmatched' | 'review' | 'stale';
  function result(grade: Grade, reasons: string[], selectedId: number | null = null) {
    return { grade, reasons, selectedId, candidates };
  }
  if (!present(s.title) || !positive(s.duration_ms)) return result('incomplete', ['metadata']);
  // Legacy histories without field provenance retain their original assessment.
  if (partial && (live || s.artist_source != null || s.album_source != null || s.supplement_candidates != null)) {
    if (!live && (s.origin !== 'osc' || s.artist_source === 'cache' || s.album_source === 'cache')) {
      return result('review', ['cache']);
    }
    const near = candidates.filter(nearby);
    if (near.length > 1 || (!live && (s.match_status === 'ambiguous' || (s.supplement_candidates ?? 0) > 1))) {
      return result('ambiguous', ['multiple-versions']);
    }
    const c = near[0];
    const extra = supplementMetadata({ ...evidence, title: s.title! }, rows);
    if (!live && s.supplement_library_id != null && (extra?.id !== s.supplement_library_id ||
        (s.library_track_id != null && s.library_track_id !== extra.id) ||
        (s.artist ?? extra.artist) !== s.effective_artist || (s.album ?? extra.album) !== s.effective_album)) {
      return result('stale', ['stored-supplement']);
    }
    if (!c || !extra || extra.id == null || !present(s.artist ?? extra.artist) || !present(s.album ?? extra.album)) {
      return result('incomplete', c?.issues.length ? c.issues : ['metadata']);
    }
    if (c.sameKey !== true) return result('incomplete', ['original-key']);
    if (!live && (s.supplement_candidates !== 1 || s.supplement_library_id !== extra.id ||
        s.artist_source !== (s.artist ? 'osc' : 'library') || s.album_source !== (s.album ? 'osc' : 'library') ||
        !['candidate', 'incomplete'].includes(s.match_status))) return result('review', ['provenance']);
    return result('supplemented', [], extra.id);
  }
  if (!present(s.artist)) return result('incomplete', ['metadata']);
  const stored = live ? null : s.library_track_id;
  if (stored != null && !candidates.some(c => c.id === stored)) return result('stale', ['stored-id']);
  if (!candidates.length) return result('unmatched', ['artist-title']);

  // A wider exclusion zone protects against near-duplicate edits. It never grants a match.
  const near = candidates.filter(nearby);
  if (near.length > 1 || (!live && s.match_status === 'ambiguous')) return result('ambiguous', ['multiple-versions']);
  if (!near.length) return result(stored == null ? 'unmatched' : 'stale', ['duration']);
  const c = near[0];
  // Live OSC has no historical association. Require both the release and the
  // original tempo explicitly and never promote a provisional offline match.
  if (live) return c.eligible && c.sameAlbum === true && c.bpmDelta != null
    ? result('strict', c.issues, c.id) : result('review', c.issues);
  if (stored != null && stored !== c.id) return result('stale', ['stored-id']);
  if (c.eligible && stored === c.id && s.match_status === 'candidate') return result('strict', c.issues, c.id);
  if (stored != null || s.match_status === 'candidate') return result('stale', ['stored-match', ...c.issues]);
  if (s.origin !== 'osc') return result('review', ['cache', ...c.issues]);
  if (s.match_status === 'conflict' && c.sameAlbum === false && c.durationDeltaMs != null &&
      Math.abs(c.durationDeltaMs) <= durationLimitMs && c.bpmDelta != null && Math.abs(c.bpmDelta) <= bpmLimit) {
    return result('provisional', c.issues, c.id);
  }
  return result('review', c.issues.length ? c.issues : ['no-stored-match']);
}

export type MetadataGrade = ReturnType<typeof identifyTrack>['grade'];
export type OscMatchGrade = MetadataGrade | 'grid-verified';

// A recording can support a Library comparison without supplying live analysis.
export function matchRecordedLibraryTrack(s: RecordedTrack, match: ReturnType<typeof identifyTrack>) {
  if (s.origin !== 'osc' || s.library_track_id != null || s.supplement_candidates != null || s.supplement_library_id != null ||
      s.artist_source === 'cache' || s.album_source === 'cache' || !present(s.title)) return null;
  const incomplete = s.match_status === 'incomplete' && match.grade === 'incomplete';
  const conflicting = s.match_status === 'conflict' && match.grade === 'review';
  if (!incomplete && !conflicting) return null;
  const near = match.candidates.filter(nearby);
  if (near.length !== 1) return null;
  const candidate = near[0];
  if (incomplete && candidate.eligible && candidate.bpmDelta != null) return candidate.id;
  if (!positive(s.base_bpm) || candidate.bpmDelta == null || candidate.sameKey !== true ||
      candidate.sameAlbum === false || candidate.durationDeltaMs == null ||
      Math.abs(candidate.durationDeltaMs) > durationLimitMs) return null;

  // The original key is required to corroborate a precise half/double-tempo match.
  const originalBpm = Math.round(s.base_bpm * 100);
  const libraryBpm = originalBpm - Math.round(candidate.bpmDelta * 100);
  return libraryBpm > 0 && (originalBpm === libraryBpm * 2 || originalBpm * 2 === libraryBpm) ? candidate.id : null;
}

// Only live matches with a unique, confirmed identity may supply PWV7 and beatgrid data.
export function allowsOscAnalysis(grade: OscMatchGrade) {
  return grade === 'strict' || grade === 'supplemented' || grade === 'grid-verified';
}
