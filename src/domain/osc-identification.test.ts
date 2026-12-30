import test from 'node:test';
import assert from 'node:assert/strict';
import { tempoCandidate, identifyTrack, matchRecordedLibraryTrack, supplementMetadata, type LibraryOption, type RecordedTrack } from './osc-identification';

const track: RecordedTrack = {
  title: 'Title', artist: 'Artist', album: 'Release', duration_ms: 100000, base_bpm: 120, song_key: 0,
  origin: 'osc', match_status: 'conflict', library_track_id: null
};
const option: LibraryOption = { id: 1, album: 'Collection', duration_ms: 99000, bpm_x100: 12010, musical_key: 'Dm' };
const stored = { ...track, library_track_id: 1, match_status: 'candidate' };

test('only an isolated album conflict within both limits permits a provisional comparison', () => {
  const match = identifyTrack(track, [option]);
  assert.equal(match.grade, 'provisional');
  assert.equal(match.selectedId, 1);
  assert.deepEqual(match.reasons, ['album', 'key']);
  assert.equal(match.candidates[0].eligible, false);
  for (const change of [{ base_bpm: null }, { base_bpm: 119.99 }, { duration_ms: 100001 },
    { origin: 'cache' }, { album: null }, { match_status: 'unavailable' }]) {
    const r = identifyTrack({ ...track, ...change }, [option]);
    assert.equal(r.grade, 'review');
    assert.equal(r.selectedId, null);
  }
  assert.equal(identifyTrack(track, [{ ...option, bpm_x100: null }]).selectedId, null);
  assert.equal(identifyTrack(track, [{ ...option, duration_ms: null }]).selectedId, null);
  assert.equal(identifyTrack(track, [{ ...option, duration_ms: 97000 }]).grade, 'unmatched');
  assert.equal(identifyTrack({ ...track, title: null }, []).grade, 'incomplete');
  assert.equal(identifyTrack(track, []).grade, 'unmatched');
});

test('near duplicates block both grades even if album or key favors one row', () => {
  const exact = { ...option, album: track.album, musical_key: 'C' };
  const alternative = { ...option, duration_ms: 102000, id: 2 };
  assert.equal(identifyTrack(stored, [exact, alternative]).grade, 'ambiguous');
  assert.equal(identifyTrack(track, [alternative, option]).selectedId, null);
  assert.equal(identifyTrack(track, [option, { ...alternative, duration_ms: null }]).grade, 'ambiguous');
  assert.equal(identifyTrack({ ...track, match_status: 'ambiguous' }, [option]).grade, 'ambiguous');
  const strict = identifyTrack(stored, [exact, { ...alternative, duration_ms: 105000 }]);
  assert.equal(strict.grade, 'strict');
  assert.equal(strict.candidates[0].sameKey, true);
  assert.equal(strict.selectedId, 1);
});

test('never silently rebind stale IDs or turn missing observations into key agreement', () => {
  assert.equal(identifyTrack(stored, []).grade, 'stale');
  assert.equal(identifyTrack(stored, [option]).grade, 'stale');
  assert.equal(identifyTrack(stored, [{ ...option, id: 2, album: 'Release' }]).selectedId, null);
  const r = identifyTrack({ ...stored, origin: 'cache', song_key: null }, [{ ...option, album: null }]);
  assert.equal(r.grade, 'strict');
  assert.equal(r.candidates[0].sameKey, null);
  assert.equal(r.candidates[0].sameAlbum, null);
});

test('supplements require original tempo, duration and agreement with known release and song key', () => {
  const input = { ...track, title: 'Title', artist: null };
  const row = { ...option, album: 'Release', artist: 'Artist', musical_key: 'C' };
  assert.deepEqual(supplementMetadata(input, [row]), { artist: 'Artist', album: null, id: 1, count: 1 });
  for (const change of [{ title: '' }, { album: 'Other' }, { duration_ms: null }, { duration_ms: 100001 },
    { base_bpm: null }, { base_bpm: 119.99 }, { song_key: 1 }]) {
    assert.equal(supplementMetadata({ ...input, ...change }, [row]), null);
  }
  for (const change of [{ album: null }, { bpm_x100: null }, { musical_key: null }, { artist: '[redacted]' }]) {
    assert.equal(supplementMetadata(input, [{ ...row, ...change }]), null);
  }
});

test('near editions only supply shared fields, never a unique library ID', () => {
  const input = { ...track, title: 'Title', artist: null, album: null };
  const one = { ...option, artist: 'Artist', musical_key: '8B' };
  const two = { ...one, id: 2, album: 'Other', duration_ms: 102000 };
  assert.deepEqual(supplementMetadata(input, [one, two]), { artist: 'Artist', album: null, count: 2, id: null });
  assert.equal(supplementMetadata(input, [one, { ...two, artist: 'Another' }]), null);
  assert.equal(supplementMetadata(input, [one, { ...two, artist: null }]), null);
  assert.deepEqual(supplementMetadata(input, [one, { ...two, duration_ms: 102001 }]),
    { artist: 'Artist', album: 'Collection', count: 1, id: 1 });
});

const partial = { title: 'Title', artist: null, album: null, duration_ms: 100000, base_bpm: 120, song_key: 0 };
const complete = { ...option, artist: 'Artist', musical_key: 'C' };
const recorded: RecordedTrack = {
  ...partial, origin: 'osc', match_status: 'incomplete', library_track_id: null,
  artist_source: 'library', album_source: 'library', effective_artist: 'Artist', effective_album: 'Collection',
  supplement_candidates: 1, supplement_song_key: 0, supplement_library_id: 1
};

test('Library comparison can link unambiguous recorded metadata with a conflicting key', () => {
  const input: RecordedTrack = { ...partial, song_key: 14, origin: 'osc', match_status: 'incomplete', library_track_id: null };
  const match = (s: RecordedTrack, rows: LibraryOption[]) => matchRecordedLibraryTrack(s, identifyTrack(s, rows));
  assert.equal(identifyTrack(input, [complete]).selectedId, null);
  assert.equal(match(input, [complete]), 1);
  for (const change of [{ base_bpm: null }, { base_bpm: 117 }, { duration_ms: 97000 }, { album: 'Different release' },
    { origin: 'cache' }, { library_track_id: 2 }, { supplement_library_id: 2 }, { artist_source: 'cache' as const }]) {
    assert.equal(match({ ...input, ...change }, [complete]), null);
  }
  for (const duration_ms of [101900, null]) {
    assert.equal(match(input, [complete, { ...complete, id: 2, duration_ms }]), null);
  }
});

test('recorded half or double tempo links only with one nearby edition and a matching original key', () => {
  const taking = { ...partial, origin: 'osc', match_status: 'incomplete', library_track_id: null };
  const row = { ...complete, bpm_x100: 6000 };
  const link = (recording: RecordedTrack, rows: LibraryOption[]) =>
    matchRecordedLibraryTrack(recording, identifyTrack(recording, rows));
  assert.equal(link(taking, [row]), row.id);
  assert.equal(link({ ...taking, base_bpm: 30 }, [row]), row.id);
  assert.equal(link({ ...taking, artist: 'Artist', album: 'Collection', match_status: 'conflict' }, [row]), row.id);
  assert.equal(link(taking, [row, { ...row, id: 2, duration_ms: 101500 }]), null);
  for (const change of [{ song_key: null }, { song_key: 1 }, { base_bpm: 119.99 },
    { duration_ms: 100001 }, { album: 'Other album' }]) {
    assert.equal(link({ ...taking, ...change }, [row]), null);
  }
});

test('supplemented requires independent original key, tempo and duration even for a single edition', () => {
  for (const input of [partial, { ...partial, artist: 'Artist' }, { ...partial, album: 'Collection' }, recorded]) {
    const m = identifyTrack(input, [complete]);
    assert.equal(m.grade, 'supplemented');
    assert.equal(m.selectedId, 1);
    assert.equal(m.candidates[0].sameAlbum, input.album ? true : null);
  }
  for (const change of [{ song_key: null }, { song_key: 1 }, { base_bpm: 119.99 }, { duration_ms: 100001 },
    { album: 'Other' }, { artist: 'Other' }]) {
    assert.equal(identifyTrack({ ...partial, ...change }, [complete]).selectedId, null);
  }
  for (const change of [{ musical_key: null }, { bpm_x100: null }, { album: null }, { artist: null }]) {
    assert.equal(identifyTrack(partial, [{ ...complete, ...change }]).selectedId, null);
  }
});

test('recorded evidence cannot rebind, confirm itself or bypass the collision window', () => {
  for (const change of [{ origin: 'cache' }, { artist_source: 'cache' as const }, { supplement_song_key: null },
    { supplement_candidates: 2 }, { supplement_library_id: null }, { match_status: 'conflict' }]) {
    assert.equal(identifyTrack({ ...recorded, ...change }, [complete]).selectedId, null);
  }
  for (const change of [{ id: 2 }, { artist: 'Other' }, { album: 'Other' }]) {
    assert.equal(identifyTrack(recorded, [{ ...complete, ...change }]).grade, 'stale');
  }
  for (const duration_ms of [null, 102000]) {
    const other = { ...complete, id: 2, artist: 'Other', musical_key: 'Dm', duration_ms };
    assert.equal(identifyTrack(recorded, [complete, other]).grade, 'ambiguous');
  }
  // An unload can reset the raw key. Only the recorder's validated pre-reset key counts.
  assert.equal(identifyTrack({ ...recorded, song_key: 1 }, [complete]).grade, 'supplemented');
});

test('offline BPM extension preserves the normal limit and compares in library tempo units', () => {
  const row = { ...complete, album: 'Release', bpm_x100: 12000 };
  for (const [base_bpm, factor, delta] of [[120.15, 1, 0.15], [119.89, 1, -0.11],
    [60.07, 2, 0.14], [239.7, 0.5, -0.15]]) {
    const input = { ...track, base_bpm };
    const c = tempoCandidate(input, [row]);
    assert.ok(c);
    assert.deepEqual([c.factor, c.normalizedDelta], [factor, delta]);
    assert.ok(c.confirms(base_bpm, 0));
    assert.ok(!c.confirms(base_bpm, 1));
    assert.ok(!c.confirms(base_bpm, null));
    assert.ok(!c.confirms(base_bpm + 1, 0));
    assert.equal(identifyTrack(input, [row]).selectedId, null);
  }
  for (const base_bpm of [120.1, 120.16, 59.92, 240.31, null, 0]) {
    assert.equal(tempoCandidate({ ...track, base_bpm }, [row]), undefined);
  }
});

test('album, origin, duration and nearby editions veto an extended candidate before grid scoring', () => {
  const row = { ...complete, album: 'Release', bpm_x100: 12011 };
  const input = { ...track, artist: null, match_status: 'incomplete' };
  assert.ok(tempoCandidate(input, [row]));
  for (const change of [{ album: null }, { album: 'Other' }, { origin: 'cache' }, { duration_ms: 100001 },
    { album_source: 'library' as const }, { artist_source: 'cache' as const }, { match_status: 'ambiguous' },
    { library_track_id: 1 }, { artist: 'Other' }]) {
    assert.equal(tempoCandidate({ ...input, ...change }, [row]), undefined);
  }
  for (const duration_ms of [null, 102000]) {
    assert.equal(tempoCandidate(input, [row, { ...row, artist: 'Other', id: 2, duration_ms }]), undefined);
  }
});
