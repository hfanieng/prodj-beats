import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { compareBeats, compareSections } from '../domain/osc-comparison';
import { compareHistory } from './osc-comparison';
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
    assert.ok(result.uncorrectedTest!.medianMs > 100);
    assert.ok(result.pairedDownbeats > 0);
  }
  assert.equal(compareBeats([], []).status, 'too-short');
  assert.equal(compareBeats(beats(330), beats(500)).status, 'unsupported-ratio');
  const shifted = beats(500).map(b => ({ ...b, barBeat: b.barBeat % 4 + 1 }));
  const r = compareBeats(shifted, beats(500));
  assert.ok('pairedDownbeats' in r && r.pairedDownbeats === 0);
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
      address: '/djay/turntable1/playback/' + field, args: [value]
    }));
    log += JSON.stringify({ sender: 'private', receivedAt: new Date(ms).toISOString(), elapsedMs: ms, messages }) + '\n';
    return offset;
  }
  const first = append(0, { 'segment/type': 'Intro' });
  const start = append(1, { playing: 1 });
  for (let ms = 100; ms <= 9000; ms += 100) {
    append(ms, { time: ms / 1000, bar: Math.floor(ms / 2000) + 1, beat: Math.floor(ms / 500) % 4 + 1,
      phase: ms % 500 / 500 });
  }
  const end = append(9100, { playing: 0 });
  writeFileSync(path, log + '{unfinished');
  const h = new DatabaseSync(history);
  h.exec(`CREATE TABLE sessions(id,sender);
    INSERT INTO sessions VALUES(1,'private');
    CREATE TABLE tracks(id,session_id,origin,player,first_byte,first_elapsed_ms,observed_ms,match_status,
      library_track_id,artist,title,album,duration_ms,base_bpm,song_key);
    INSERT INTO tracks VALUES(1,1,'osc',1,${first},0,0,'candidate',1,'private','title',NULL,10000,120,0);
    CREATE TABLE playback(id,track_id,started_ms,start_byte,ended_ms,end_byte,end_reason);
    INSERT INTO playback VALUES(1,1,1,${start},9100,${end},'stop'),(2,1,1,${start},NULL,NULL,NULL),
      (3,1,1,${start},9100,${end},'snapshot-end'),(4,1,1,${start},9100,${end+1},'stop')`);
  h.close();
  const files = [history, library, path];
  const before = files.map(f => readFileSync(f));
  const rows = await compareHistory(dir);
  assert.deepEqual(rows.map(r => r.status), ['analyzed', 'open', 'interrupted', 'invalid-input']);
  assert.equal(rows[0].passages?.[0].beats.status, 'ok');
  assert.equal(rows[0].passages?.[0].phrases.comparableMs, 1900);
  assert.equal(JSON.stringify(rows).includes('private'), false);
  assert.deepEqual(files.map(f => readFileSync(f)), before);
  const changed = new DatabaseSync(library);
  changed.exec("INSERT INTO v_library_tracks VALUES(2,'private','title',NULL,10000,12000,'C')");
  changed.close();
  assert.equal((await compareHistory(dir))[0].status, 'unverified');
});
