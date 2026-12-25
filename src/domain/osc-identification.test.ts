import test from 'node:test';
import assert from 'node:assert/strict';
import { identifyTrack, type LibraryOption, type RecordedTrack } from './osc-identification';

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
