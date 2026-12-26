import { djayKeyLabel, normalizeMusicalKey } from './djay-key.ts';

export type RecordedTrack = {
  origin: string; match_status: string; library_track_id: number | null;
  artist: string | null; title: string | null; album: string | null; duration_ms: number | null;
  base_bpm: number | null; song_key: number | null;
};
export type OscIdentity = { title: string; artist: string; album: string; duration_ms: number; base_bpm: number };
export type LibraryOption = {
  id: number; album: string | null; bpm_x100: number | null; duration_ms: number | null; musical_key: string | null;
};

const durationLimitMs = 1000;
const collisionWindowMs = 2000;
const bpmLimit = 0.1;
const positive = (n: number | null): n is number => n != null && Number.isFinite(n) && n > 0;
const present = (v: string | null) => !!v?.trim() && v !== '[redacted]';

type Evidence = Pick<RecordedTrack, 'album' | 'duration_ms' | 'base_bpm'> & { song_key?: number | null };

function compareOptions(s: Evidence, rows: LibraryOption[]) {
  const oscKey = djayKeyLabel(s.song_key);
  return rows.map(r => {
    const key = normalizeMusicalKey(r.musical_key ?? '');
    const sameKey = key && oscKey ? oscKey === key.number + key.letter : null;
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

// Exact, unabridged title only. Nearby versions can veto a field but cannot grant a match.
export function supplementMetadata(s: Evidence & { title: string; artist: string | null },
  rows: (LibraryOption & { artist: string | null })[]) {
  if (!present(s.title) || !positive(s.duration_ms) || !positive(s.base_bpm) ||
      (present(s.artist) && present(s.album))) return null;
  const options = rows.filter(r => !present(s.artist) || r.artist === s.artist);
  const comparisons = compareOptions(s, options);
  if (!comparisons.some(c => c.eligible && c.bpmDelta != null &&
      (!present(s.album) || c.sameAlbum === true) && (s.song_key == null || c.sameKey === true))) return null;
  const near = options.filter((_, i) => nearby(comparisons[i]!));
  function consensus(field: 'artist' | 'album') {
    const value = near[0]?.[field];
    return !present(s[field]) && present(value ?? null) && near.every(r => r[field] === value) ? value : null;
  }
  const artist = consensus('artist'), album = consensus('album');
  if (!artist && !album) return null;
  return { artist, album, count: near.length, id: near.length === 1 ? near[0]!.id : null };
}

// Rows must already match the complete title and artist. Never strip version qualifiers.
export function identifyTrack(s: RecordedTrack | OscIdentity, rows: LibraryOption[]) {
  const candidates = compareOptions(s, rows);
  type Grade = 'strict' | 'provisional' | 'ambiguous' | 'incomplete' | 'unmatched' | 'review' | 'stale';
  function result(grade: Grade, reasons: string[], selectedId: number | null = null) {
    return { grade, reasons, selectedId, candidates };
  }
  if (!present(s.title) || !present(s.artist) || !positive(s.duration_ms)) return result('incomplete', ['metadata']);
  const live = !('match_status' in s);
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
