import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLrc } from './lrc';
import { matchLrc } from './lrc-match';

function file(tags: string) {
  const parsed = parseLrc(`${tags}\n[00:02.500]Testsignal`);
  assert.equal(parsed.status, 'ready');
  return parsed;
}

test('requires OSC title and artist and keeps version suffixes significant', () => {
  const source = file('[ti:Probestück (Extended Mix)]\n[ar:Test Duo]');
  assert.equal(matchLrc({ title: 'Probestück (Extended Mix)' }, [source]).status, 'waiting');
  assert.equal(matchLrc({ title: 'Probestück', artist: 'Test Duo' }, [source]).status, 'not-found');
  assert.deepEqual(matchLrc({ title: '  PROBESTU\u0308CK (Extended Mix)', artist: 'test  duo' }, [source]),
    { status: 'matched', file: source });
});

test('uses album and explicit length to rule out other editions without guessing among duplicates', () => {
  const base = '[ti:Probe]\n[ar:Test Duo]';
  const exact = file(`${base}\n[al:Erste Ausgabe]\n[length:03:00]`);
  const otherAlbum = file(`${base}\n[al:Andere Ausgabe]\n[length:03:00]`);
  const otherLength = file(`${base}\n[al:Erste Ausgabe]\n[length:05:00]`);
  const unknownVersion = file(base);
  const track = { title: 'Probe', artist: 'Test Duo', album: 'Erste Ausgabe', duration: 180_500 };
  assert.deepEqual(matchLrc(track, [otherAlbum, exact, otherLength]), { status: 'matched', file: exact });
  assert.equal(matchLrc({ ...track, duration: 182_000 }, [exact]).status, 'not-found');
  assert.equal(matchLrc(track, [exact, unknownVersion]).status, 'ambiguous');
  assert.equal(matchLrc({ ...track, album: null, duration: null }, [exact, otherAlbum, otherLength]).status, 'ambiguous');
  assert.deepEqual(parseLrc(`${base}\n[length:03:80]\n[00:02]Testsignal`),
    { status: 'invalid', reason: 'length', line: 3 });
});
