import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Transition } from '../domain/osc-transitions';
import { compareTransitions } from './osc-transitions';

test('direction, missing samples, large steps, reversals and beat wrap', () => {
  function analyze(values: number[], interval = 10) {
    const fade = new Transition(2, 1, 0, {
      1: { positionAt: 50, phase: 0.02, section: 'Groove', upcoming: 'Drop' }, 2: { positionAt: 50, phase: 0.98 }
    }, false);
    values.forEach((v, i) => fade.crossfader(i * interval, v));
    fade.stop(values.length * interval);
    return fade.result('closed');
  }
  const curve = Array.from({ length: 11 }, (_, i) => (10 - i) / 10);
  const a = analyze(curve);
  assert.equal(a.quality, 'continuous');
  assert.equal(a.midpointMs, 50);
  assert.equal(a.marks[2].to.currentPhrase.role, 'body');
  assert.equal(a.marks[2].to.upcomingPhrase.role, 'peak');
  assert.equal(a.marks[2].from.currentPhrase.role, null);
  assert.equal(a.midpointPhaseDeltaBeats, 0.04);
  assert.equal(analyze([]).quality, 'missing');
  assert.equal(analyze([1, 0.9, 0.8]).quality, 'partial');
  assert.equal(analyze([1, 0]).quality, 'sparse');
  assert.equal(analyze(curve, 500).coreFadeMs, null);
  assert.equal(analyze([...curve.slice(0, 5), 0.65, 0.6, ...curve.slice(5)]).quality, 'non-monotonic');
});

test('read-only session boundaries, stop tail, gaps, inferred movement, unfinished line and corruption', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'fade-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'djay-osc-analysis.sqlite'), path = join(dir, 'djay-osc.ndjson');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE tracks(id,player,session_id,first_byte,end_byte,observed_ms,first_elapsed_ms);
    CREATE TABLE sessions(id,sender,closed_ms);
    INSERT INTO sessions VALUES(1,'private',2000),(2,'private',NULL)`);
  let log = 'ø\n';
  const size = () => Buffer.byteLength(log);
  function emit(ms: number, address: string, value: number) {
    log += JSON.stringify({ sender: 'private', elapsedMs: ms, receivedAt: new Date(ms).toISOString(),
      messages: [{ address: '/djay/' + address, args: [value] }] }) + '\n';
  }
  const one = 'turntable1/playback/', two = 'turntable2/playback/';
  const first = size();
  emit(0, one + 'playing', 1);
  emit(100, two + 'playing', 1);
  for (let i = 0; i < 20; i++) emit(100 + i * 10, 'mixer/crossfader', i / 20);
  emit(295, one + 'playing', 0);
  emit(310, 'mixer/crossfader', 1);
  emit(700, two + 'playing', 0);
  emit(800, one + 'playing', 1);
  emit(900, two + 'playing', 1);
  const boundary = size();
  emit(0, two + 'time', 1);
  emit(20, two + 'time', 1.02);
  emit(30, one + 'playing', 1);
  db.exec(`INSERT INTO tracks VALUES(1,1,1,${first},${boundary},0,0),(2,2,2,${boundary},NULL,0,0)`);
  db.close();
  writeFileSync(path, log + '{partial');
  const before = readFileSync(dbPath);
  const sessions = await compareTransitions(dir);
  const [a, b] = sessions[0].transitions;
  assert.equal(a.end, 'closed');
  assert.equal(a.overlapMs, 195);
  assert.equal(a.coreFadeMs, 160);
  assert.equal(a.lastAfterStopMs, 15);
  assert.equal(a.samples, 21);
  assert.equal(b.end, 'interrupted');
  assert.equal(sessions[0].gaps[0].gapMs, 100);
  assert.equal(sessions[1].transitions[0].end, 'open');
  assert.equal(sessions[1].transitions[0].inferredOutgoingPlayback, true);
  assert.ok(!JSON.stringify(sessions).includes('private'));
  assert.deepEqual(readFileSync(dbPath), before);
  assert.equal(readFileSync(path, 'utf8'), log + '{partial');
  writeFileSync(path, log.replace('private', 'unknown'));
  await assert.rejects(compareTransitions(dir), /Session mismatch/);
});
