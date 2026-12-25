import test from 'node:test';
import assert from 'node:assert/strict';
import { describePhrase, phraseTimeline } from './phrase-model';

test('preserves the source vocabulary separately from lighting roles', () => {
  assert.deepEqual(describePhrase('rekordbox', 'verse-2c'),
    { source: 'rekordbox', raw: 'verse-2c', kind: 'verse', role: 'body' });
  for (const [name, role] of Object.entries({
    Intro: 'intro', Outro: 'outro', Verse: 'body', Instrumental: 'body', Groove: 'body',
    'Pre-Chorus': 'build', 'Build Up': 'build', 'Post_Chorus': 'postchorus',
    Chorus: 'peak', Drop: 'peak', Bridge: 'bridge', Break: 'release', Breakdown: 'release'
  })) assert.equal(describePhrase('djay', name).role, role);
  assert.equal(describePhrase('rekordbox', 'up').role, 'build');
  assert.equal(describePhrase('rekordbox', 'down').role, 'release');
  assert.equal(describePhrase('djay', 'Drop').kind, 'drop');
  assert.equal(describePhrase('djay', 'unknown').role, null);
});

test('half-open source boundaries preserve lead once and weight agreement by time', () => {
  const result = phraseTimeline({ start: 10, end: 110, sections: [
    { ms: 10, kind: 'Verse' }, { ms: 30, kind: 'Drop', leadMs: 15 }, { ms: 100, kind: 'Outro' }
  ] }, [
    { start: 0, end: 30, kind: 'verse-1b' }, { start: 30, end: 80, kind: 'chorus' },
    { start: 80, end: 150, kind: 'bridge' }
  ], true);
  assert.equal(result.comparableMs, 100);
  assert.equal(result.sameCategoryPct, 20);
  assert.equal(result.sameRolePct, 70);
  assert.deepEqual(result.timeline.map(t => [t.startMs, t.endMs, t.relation, t.leadMs]), [
    [10, 30, 'same-kind', null], [30, 80, 'same-role', 15],
    [80, 100, 'conflict', null], [100, 110, 'conflict', null]
  ]);
  assert.equal(result.timeline[2].selectedRole, 'peak');
  assert.equal(result.timeline[2].rekordbox.raw, 'bridge');
});

test('fallback only fills missing data and never overwrites trim or unknown labels', () => {
  const passage = { start: 0, end: 100, sections: [
    { ms: 25, kind: 'Trim' }, { ms: 50, kind: 'New label' }, { ms: 75, kind: null }
  ] };
  const phrases = [{ start: 10, end: 95, kind: 'chorus' }];
  const strict = phraseTimeline(passage, phrases, true);
  assert.deepEqual(strict.coverageMs, { djay: 0, rekordbox: 35, unknown: 65 });
  assert.equal(strict.sameRolePct, null);
  assert.equal(strict.sameCategoryPct, null);
  assert.equal(strict.timeline[3].djay.raw, 'New label');
  assert.equal(phraseTimeline(passage, phrases, false).coverageMs.unknown, 100);
  assert.equal(phraseTimeline({ ...passage, sections: [{ ms: 0, kind: 'Intro' }] }, [], false).coverageMs.djay, 100);
  assert.deepEqual(phraseTimeline({ ...passage, end: 0 }, [], false).timeline, []);
});
