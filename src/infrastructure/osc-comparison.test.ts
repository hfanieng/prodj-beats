import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkCandidateGrid, compareBeats, compareSections } from '../domain/osc-comparison';
import { compareHistory, inspectMatches, readOscLibraryLinks, readOscLibraryPlayback } from './osc-comparison';
import { openHistory } from '../../scripts/djay-osc-history.mjs';
import { PassageReader } from './osc-passages';

const beats = (period: number, n = 400) =>
  Array.from({ length: n }, (_, i) => ({ ms: i * period, barBeat: i % 4 + 1 }));

test('fixed anchors, independent drift test and half/double tempo', () => {
  for (const [period, ratio] of [[250, '2:1'], [500, '1:1'], [1000, '1:2']] as const) {
    const points = beats(period, 180000 / period).map(b => ({ ...b, ms: 40 + b.ms * 1.001 }));
    const result = compareBeats(points, beats(500));
    assert.ok('correctedTest' in result && result.correctedTest);
    assert.equal(result.ratio, ratio);
    assert.equal(result.offsetAtAnchorMs, 40);
    assert.equal(result.driftMsPerMinute, 60);
    assert.equal(result.correctedTest.maxMs, 0);
    assert.equal(result.rollingTest.maxMs, 0);
    assert.equal(result.rollingTest.count, result.correctedTest.count);
    assert.equal(result.rollingTest.lastDriftMsPerMinute, 60);
    assert.ok(result.uncorrectedTest!.medianMs > 100);
    assert.ok(result.pairedDownbeats > 0);
  }
  assert.equal(compareBeats([], []).status, 'too-short');
  assert.equal(compareBeats(beats(330), beats(500)).status, 'unsupported-ratio');
  const shifted = beats(500).map(b => ({ ...b, barBeat: b.barBeat % 4 + 1 }));
  const r = compareBeats(shifted, beats(500));
  assert.ok('pairedDownbeats' in r && r.pairedDownbeats === 0);
  assert.ok('rollingTest' in r && r.rollingTest?.pairedDownbeats === null);
});

test('rolling prediction follows a drift reversal with the same held-out pairs as fixed calibration', () => {
  const grid = beats(500);
  const osc = grid.map(b => ({ ...b, ms: b.ms + 25 + b.ms * 0.001 - Math.max(0, b.ms - 80000) * 0.003 }));
  const r = compareBeats(osc, grid);
  assert.ok('rollingTest' in r && r.rollingTest && r.correctedTest);
  assert.equal(r.rollingTest.count, r.correctedTest.count);
  assert.equal(r.rollingTest.count, r.pairs - r.calibrationPairs);
  assert.ok(r.correctedTest.p95Ms > 300);
  assert.equal(r.rollingTest.lastDriftMsPerMinute, -120);
  assert.ok(r.rollingTest.maxMs < 20);
  assert.equal(r.rollingTest.within40Ms, r.rollingTest.count);
  assert.equal(r.rollingTest.pairedDownbeats?.count, 70);
});

test('the current offset is unseen until scored and an outlier cannot shift later predictions', () => {
  const grid = beats(500);
  const osc = beats(500, 300);
  osc[200].ms += 275;
  const r = compareBeats(osc, grid);
  assert.ok('rollingTest' in r && r.rollingTest);
  assert.equal(r.rollingTest.maxMs, 275);
  assert.equal(r.rollingTest.halfIntervalExceeded, 1);
  assert.equal(r.rollingTest.within40Ms, r.rollingTest.count - 1);
  assert.equal(r.rollingTest.pairedDownbeats?.maxMs, 275);
  assert.equal(r.rollingTest.lastPredictedOffsetMs, 0);
  // A new passage has its own short calibration, even after a large previous offset.
  const short = beats(500, 8).map((b, i) => ({ ...b, ms: b.ms + 70 + (i === 7 ? 80 : 0) }));
  const next = compareBeats(short, grid);
  assert.ok('rollingTest' in next && next.rollingTest);
  assert.equal(next.rollingTest.count, 4);
  assert.equal(next.rollingTest.lastPredictedOffsetMs, 70);
  assert.equal(next.rollingTest.maxMs, 80);
});

test('segment comparison uses known overlap, actual boundaries and matching cues only', () => {
  const reader = new PassageReader();
  const send = (at: number, fields: Record<string, unknown>) => reader.accept(new Map(Object.entries(fields)), at, true);
  send(0, { time: 0.4, bar: 1, beat: 1, phase: 0.8, 'segment/type': 'Verse', 'segment/upcomingType': 'Chorus' });
  send(120, { 'segment/type': 'Chorus', 'segment/upcomingType': 'Outro' });
  send(200, { time: 0.6, bar: 1, beat: 2, phase: 0.2 });
  send(300, { time: 4, bar: 3, beat: 1 });
  send(400, { time: 0, bar: 1, beat: 1 });
  send(900, { time: 0.5, bar: 1, beat: 2 });
  assert.equal(reader.passages.length, 4);
  const p = reader.passages[0];
  assert.equal(p.beats[0].ms, 500);
  assert.equal(compareSections(p, []).sameCategoryPct, null);
  const f = compareSections(p, [{ start: 410, end: 510, kind: 'verse-1b' }, { start: 510, end: 610, kind: 'chorus' }]);
  assert.equal(f.comparableMs, 190);
  assert.equal(f.sameCategoryPct, 94.74);
  assert.equal(f.transitions[0].deltaMs, 10);
  assert.equal(f.transitions[0].leadMs, 120);
  assert.equal(p.sections[1].trackBeat, 2);
});

test('position-only outro can confirm the end without extending beat coverage', () => {
  const reader = new PassageReader();
  reader.accept(new Map([['time', 9], ['bar', 5], ['beat', 1]]), 0, true);
  for (let i = 1; i <= 6; i++) {
    reader.accept(new Map([['time', 9 + i / 10], ['bar', 0], ['beat', 0]]), i * 100, true);
  }
  assert.equal(reader.observedEndMs, 9600);
  assert.equal(reader.passages[0].end, 9000);
  reader.accept(new Map([['time', 29], ['bar', 0], ['beat', 0]]), 700, true);
  assert.equal(reader.observedEndMs, null);
});

test('positions before the first beat extend the observed start only when continuous', () => {
  for (const [firstBeatAt, expectedStart] of [[320, 11], [600, 600]]) {
    const reader = new PassageReader();
    const position = (ms: number, bar: number, beat: number) =>
      reader.accept(new Map([['time', ms / 1000], ['bar', bar], ['beat', beat]]), ms, true);
    position(11, 0, 0);
    position(100, 0, 0);
    position(200, 0, 0);
    position(firstBeatAt, 1, 1);
    assert.equal(reader.observedStartMs, expectedStart);
    assert.equal(reader.passages[0].start, firstBeatAt);
    assert.equal(reader.passages[0].beats.length, 0);
  }
});

test('bounded offline reads validate identities and end packets without exposing metadata', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'osc-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'djay-osc.ndjson');
  const library = join(dir, 'library.sqlite'), history = join(dir, 'djay-osc-analysis.sqlite');
  const db = new DatabaseSync(library);
  db.exec(`CREATE TABLE v_library_tracks(id,artist,title,album,duration_ms,bpm_x100,musical_key);
    INSERT INTO v_library_tracks VALUES(1,'private','title',NULL,10000,12000,'C');
    CREATE TABLE beatgrids(track_id,encoding,beat_count,data);
    CREATE TABLE phrases(track_id,position,kind,start_beat,end_beat_exclusive);
    INSERT INTO phrases VALUES(1,1,'intro',1,5),(1,2,'verse-1',5,21)`);
  const data = Buffer.alloc(20 * 8);
  beats(500, 20).forEach(({ ms, barBeat }, i) => {
    data.writeUInt16BE(barBeat, i * 8);
    data.writeUInt16BE(12000, i * 8 + 2);
    data.writeUInt32BE(ms, i * 8 + 4);
  });
  db.prepare("INSERT INTO beatgrids VALUES(1,'PQTZ-BE-8',20,?)").run(data);
  db.close();
  let log = 'ø\n';
  function append(ms: number, fields: Record<string, unknown>) {
    const offset = Buffer.byteLength(log);
    const messages = Object.entries(fields).map(([field, value]) => ({
      address: '/djay/turntable1/' + (field.startsWith('song/') ? field : 'playback/' + field), args: [value]
    }));
    log += JSON.stringify({ sender: 'private', receivedAt: new Date(ms).toISOString(), elapsedMs: ms, messages }) + '\n';
    return offset;
  }
  const first = append(0, { 'segment/type': 'Intro', 'song/bpm': 120, 'song/key': 0 });
  const start = append(1, { playing: 1 });
  for (let ms = 100; ms <= 300; ms += 100) append(ms, { time: ms / 1000, bar: 0, beat: 0 });
  for (let ms = 400; ms <= 9000; ms += 100) {
    append(ms, { time: ms / 1000, bar: Math.floor(ms / 2000) + 1, beat: Math.floor(ms / 500) % 4 + 1,
      phase: ms % 500 / 500 });
  }
  for (let ms = 9100; ms <= 9600; ms += 100) append(ms, { time: ms / 1000, bar: 0, beat: 0 });
  const end = append(9700, { playing: 0 });
  writeFileSync(path, log + '{unfinished');
  const h = new DatabaseSync(history);
  h.exec(`CREATE TABLE sessions(id,sender);
    INSERT INTO sessions VALUES(1,'private');
    CREATE TABLE tracks(id,session_id,origin,player,first_byte,first_elapsed_ms,observed_ms,match_status,
      library_track_id,artist,title,album,duration_ms,base_bpm,song_key);
    INSERT INTO tracks VALUES
      (1,1,'osc',1,${first},0,0,'candidate',1,'private','title',NULL,10000,120,0),
      (3,1,'osc',2,0,0,0,'candidate',1,'private','title',NULL,10000,120,0),
      (4,1,'cache',1,0,0,0,'candidate',1,'private','title',NULL,10000,120,0);
    CREATE TABLE playback(id,track_id,started_ms,start_byte,ended_ms,end_byte,end_reason);
    INSERT INTO playback VALUES(1,1,1,${start},9700,${end},'stop'),(2,1,1,${start},NULL,NULL,NULL),
      (3,1,1,${start},9700,${end},'snapshot-end'),(4,1,1,${start},9700,${end+1},'stop')`);
  h.close();
  const files = [history, library, path];
  const before = files.map(f => readFileSync(f));
  assert.deepEqual([...readOscLibraryLinks(dir)], [[1, [
    { observationId: 1, sessionId: 1, deck: 1, grade: 'strict' },
    { observationId: 3, sessionId: 1, deck: 2, grade: 'strict' },
  ]]]);
  const observations = readOscLibraryLinks(dir).get(1)!;
  const playback = await readOscLibraryPlayback(dir, observations);
  assert.equal(playback.status, 'ready');
  if (playback.status !== 'ready') assert.fail('Expected a verified playback');
  assert.equal(playback.coverage, 'partial');
  assert.deepEqual(
    [playback.playbackId, playback.observationId, playback.deck, playback.startedAtMs, playback.endedAtMs,
      playback.bpm, playback.key],
    [1, 1, 1, 1, 9700, 120, '8B'],
  );
  assert.deepEqual(playback.passages, [{
    startMs: 400, endMs: 9000, beatCount: 18, sections: [{ timeMs: 400, kind: 'Intro', trackBeat: 1 }],
  }]);
  assert.ok(!JSON.stringify(playback).includes('private'));
  assert.deepEqual(await readOscLibraryPlayback(dir, [observations[1]]), { status: 'metadata-only' });
  const rows = await compareHistory(dir);
  assert.deepEqual(rows.map(r => r.status), ['analyzed', 'open', 'interrupted', 'invalid-input']);
  assert.equal(rows[0].passages?.[0].beats.status, 'ok');
  assert.equal(rows[0].passages?.[0].phrases.comparableMs, 1600);
  assert.equal(JSON.stringify(rows).includes('private'), false);
  assert.deepEqual(files.map(f => readFileSync(f)), before);
  assert.equal(rows[0].grade, 'strict');
  const laterStart = append(10000, { playing: 1 });
  append(10100, { time: 4, bar: 3, beat: 1 });
  const laterEnd = append(10200, { playing: 0 });
  writeFileSync(path, log);
  const fullRun = new DatabaseSync(history);
  fullRun.exec(`UPDATE tracks SET duration_ms=9600 WHERE id=1;
    INSERT INTO playback VALUES(5,1,10000,${laterStart},10200,${laterEnd},'stop')`);
  assert.deepEqual(await readOscLibraryPlayback(dir, observations), { ...playback, coverage: 'complete' });
  const manualLibrary = new DatabaseSync(library);
  manualLibrary.exec(`ALTER TABLE v_library_tracks ADD COLUMN source_track_id TEXT;
    INSERT INTO v_library_tracks VALUES (2,'private','other title',NULL,9600,12000,'C','rb-2')`);
  fullRun.exec(`CREATE TABLE manual_playback_links(playback_id,observation_id,library_track_id,source_track_id);
    INSERT INTO manual_playback_links VALUES (1,1,2,'rb-2')`);
  const manual = readOscLibraryLinks(dir).get(2)!;
  assert.deepEqual(manual, [{ observationId: 1, sessionId: 1, deck: 1, grade: 'manual', playbackId: 1 }]);
  assert.deepEqual(await readOscLibraryPlayback(dir, manual), { ...playback, coverage: 'complete' });
  fullRun.exec('UPDATE manual_playback_links SET playback_id=5');
  assert.deepEqual(await readOscLibraryPlayback(dir, readOscLibraryLinks(dir).get(2)!), { status: 'unavailable' });
  manualLibrary.exec("UPDATE v_library_tracks SET source_track_id='other-import' WHERE id=2");
  assert.equal(readOscLibraryLinks(dir).has(2), false);
  manualLibrary.exec('DELETE FROM v_library_tracks WHERE id=2');
  manualLibrary.close();
  fullRun.exec('DROP TABLE manual_playback_links; DELETE FROM playback WHERE id=5; UPDATE tracks SET duration_ms=10000 WHERE id=1');
  fullRun.close();
  writeFileSync(path, before[2]);
  const keyConflict = new DatabaseSync(history);
  keyConflict.exec("UPDATE tracks SET artist=NULL, match_status='incomplete', library_track_id=NULL WHERE id=1");
  keyConflict.close();
  const otherKey = new DatabaseSync(library);
  otherKey.exec("UPDATE v_library_tracks SET musical_key='G'");
  const libraryLinks = readOscLibraryLinks(dir).get(1)!;
  assert.equal(libraryLinks.find(link => link.observationId === 1)?.grade, 'metadata-match');
  assert.deepEqual(await readOscLibraryPlayback(dir, libraryLinks), playback);
  const tempoChanged = new DatabaseSync(history);
  tempoChanged.exec('UPDATE tracks SET base_bpm=120.01 WHERE id=1');
  assert.deepEqual(await readOscLibraryPlayback(dir, readOscLibraryLinks(dir).get(1)!), { status: 'unavailable' });
  tempoChanged.exec('UPDATE tracks SET base_bpm=120 WHERE id=1');
  tempoChanged.close();
  otherKey.close();
  const historyUpdate = new DatabaseSync(history);
  historyUpdate.exec(`DELETE FROM tracks WHERE id IN (3,4);
    UPDATE tracks SET artist='private',album='different',match_status='conflict',library_track_id=NULL;
    INSERT INTO tracks VALUES(2,1,'osc',2,0,0,0,'unmatched',NULL,'private','title (Radio Edit)',NULL,10000,120,0)`);
  historyUpdate.close();
  const albumUpdate = new DatabaseSync(library);
  albumUpdate.exec("UPDATE v_library_tracks SET album='original'");
  albumUpdate.close();
  const original = files.map(f => readFileSync(f));
  const matches = inspectMatches(dir);
  assert.deepEqual(matches.map(r => r.grade), ['provisional', 'unmatched']);
  assert.ok(!JSON.stringify(matches).includes('private'));
  const provisional = await compareHistory(dir);
  assert.equal(provisional[0].grade, 'provisional');
  assert.equal(provisional[0].match, 'conflict');
  assert.equal(provisional[0].selectedId, 1);
  assert.equal(readOscLibraryLinks(dir).size, 0);
  assert.deepEqual(provisional.map(r => r.status), ['analyzed', 'open', 'interrupted', 'invalid-input']);
  assert.deepEqual(files.map(f => readFileSync(f)), original);
  const changed = new DatabaseSync(library);
  changed.exec("INSERT INTO v_library_tracks VALUES(2,'private','title',NULL,10000,12000,'C',NULL)");
  changed.close();
  assert.equal((await compareHistory(dir))[0].status, 'unverified');
});

test('recorder evidence is rechecked for both reports without exposing library fields', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'osc-grades-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, 'library.sqlite'));
  db.exec(`CREATE TABLE v_library_tracks(id,artist,title,album,duration_ms,bpm_x100,musical_key);
    INSERT INTO v_library_tracks VALUES (1,'private artist','private title','private album',10000,12000,'C')`);
  assert.equal(readOscLibraryLinks(dir).size, 0);
  const history = openHistory(dir);
  const fields = { 'song/title': 'private title', 'song/duration': 10, 'song/bpm': 120, playing: 1 };
  try {
    history.observe(1, fields, undefined, 'private', 1, 1, 1);
    assert.equal(inspectMatches(dir)[0].grade, 'incomplete');
    history.observe(1, { 'song/key': 0 }, undefined, 'private', 2, 2, 2);
    const match = inspectMatches(dir)[0];
    assert.deepEqual([match.match, match.grade, match.selectedId], ['incomplete', 'supplemented', 1]);
    assert.deepEqual(readOscLibraryLinks(dir).get(1), [
      { observationId: match.track, sessionId: match.session, deck: match.deck, grade: 'supplemented' },
    ]);
    assert.ok(!JSON.stringify(match).includes('private'));
    assert.equal((await compareHistory(dir))[0].grade, 'supplemented');
    db.exec("UPDATE v_library_tracks SET title='Private Title' WHERE id=1");
    assert.equal(inspectMatches(dir)[0].grade, 'supplemented');
    db.exec("INSERT INTO v_library_tracks VALUES (2,'another','private title','other',12000,12000,'Dm')");
    assert.equal(inspectMatches(dir)[0].grade, 'ambiguous');
    assert.equal(readOscLibraryLinks(dir).size, 0);
    db.exec("DELETE FROM v_library_tracks WHERE id=2; UPDATE v_library_tracks SET album='different'");
    assert.equal(inspectMatches(dir)[0].grade, 'stale');
    assert.equal(readOscLibraryLinks(dir).size, 0);
  } finally { await history.close(3, 3); db.close(); }
});

test('candidate grids require continuous evidence and reject phase slips, unstable bars and jitter', () => {
  const grid = beats(500);
  assert.equal(checkCandidateGrid(beats(500, 31), grid).passed, false);
  assert.equal(checkCandidateGrid(beats(500, 32), grid).passed, true);
  for (const period of [250, 1000]) {
    const check = checkCandidateGrid(beats(period, 80), grid);
    assert.ok(check.passed && 'ratio' in check);
    assert.equal(check.barOffsetBeats, null);
  }
  const drift = beats(501, 350);
  assert.equal(checkCandidateGrid(drift, grid).status, 'phase-slip');
  const shifted = beats(500, 64);
  shifted[20].barBeat = 2;
  assert.equal(checkCandidateGrid(shifted, grid).status, 'bar-conflict');
  const noisy = beats(500, 80).map((b, i) => ({ ...b, ms: b.ms + (i % 5 === 0 ? 50 : 0) }));
  assert.equal(checkCandidateGrid(noisy, grid).status, 'timing-error');
});

test('extended tempo report checks recorded song fields before stop and verifies only this playback', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'osc-tempo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(join(dir, 'library.sqlite'));
  const grid = Buffer.alloc(80 * 8);
  beats(500, 80).forEach(({ ms, barBeat }, i) => {
    grid.writeUInt16BE(barBeat, i * 8);
    grid.writeUInt16BE(12000, i * 8 + 2);
    grid.writeUInt32BE(ms, i * 8 + 4);
  });
  db.exec(`CREATE TABLE v_library_tracks(id,artist,title,album,duration_ms,bpm_x100,musical_key);
    INSERT INTO v_library_tracks VALUES (1,'private','title','album',40000,12000,'C');
    CREATE TABLE beatgrids(track_id,encoding,beat_count,data)`);
  db.prepare("INSERT INTO beatgrids VALUES(1,'PQTZ-BE-8',80,?)").run(grid);
  db.close();
  const history = openHistory(dir);
  const path = join(dir, 'djay-osc.ndjson');
  let log = '';
  function append(ms: number, fields: Record<string, number>) {
    const offset = Buffer.byteLength(log);
    const messages = Object.entries(fields).map(([field, value]) => ({
      address: '/djay/turntable2/' + field, args: [value]
    }));
    log += JSON.stringify({ sender: 'private', receivedAt: new Date(ms).toISOString(), elapsedMs: ms, messages }) + '\n';
    return offset;
  }
  const first = append(0, { 'song/key': 0, 'song/bpm': 60 });
  history.observe(2, { 'song/title': 'title', 'song/album': 'album', 'song/duration': 40,
    'song/key': 0, 'song/bpm': 60 }, undefined, 'private', 0, 0, first);
  const start = append(1, { 'playback/playing': 1 });
  history.observe(2, { playing: 1 }, undefined, 'private', 1, 1, start);
  for (let ms = 100; ms <= 20000; ms += 100) {
    append(ms, { 'playback/time': ms / 1000, 'playback/bar': Math.floor(ms / 2000) + 1,
      'playback/beat': Math.floor(ms / 500) % 4 + 1, 'playback/key': 1 });
  }
  const end = append(20100, { 'playback/playing': 0 });
  history.observe(2, { playing: 0 }, undefined, 'private', 20100, 20100, end);
  history.observe(2, { 'song/key': 1 }, undefined, 'private', 20101, 20101, end + 1);
  await history.close(20200, end + 2);
  writeFileSync(path, log);
  const [r] = await compareHistory(dir);
  assert.deepEqual([r.status, r.grade, r.selectedId], ['grid-verified', 'grid-verified', 1]);
  assert.equal(r.tempoCheck?.factor, 2);
  assert.equal(r.tempoCheck?.passed, true);
  assert.equal(JSON.stringify(r).includes('private'), false);
  writeFileSync(path, log.replace('"args":[0]', '"args":[1]'));
  const [failed] = await compareHistory(dir);
  assert.equal(failed.tempoCheck?.reason, 'song-evidence');
  assert.equal(failed.selectedId, null);
  assert.equal(failed.grade, 'incomplete');
});
