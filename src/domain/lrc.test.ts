import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLrc } from './lrc';

test('reads UTF-8 metadata and sorts multiple timestamps with millisecond precision', () => {
  const parsed = parseLrc([
    '\uFEFF[ti:Testsignal]', '[ar:Regie]', '[al:Probe]', '[re:Editor]',
    '[01:02.30][00:01.005]Blau', '[00:01.005]Grün', '[00:02] ', '[00:03.4]Weiß'
  ].join('\r\n'));
  assert.deepEqual(parsed, {
    status: 'ready',
    metadata: { title: 'Testsignal', artist: 'Regie', album: 'Probe' },
    lines: [
      { timeMs: 1005, text: 'Blau' },
      { timeMs: 1005, text: 'Grün' },
      { timeMs: 2000, text: '' },
      { timeMs: 3400, text: 'Weiß' },
      { timeMs: 62300, text: 'Blau' }
    ]
  });
});

test('applies the signed offset to all lines regardless of tag placement', () => {
  assert.deepEqual(parseLrc('[00:00.10]Start\n[offset:+250]'), {
    status: 'ready', metadata: {}, lines: [{ timeMs: -150, text: 'Start' }]
  });
  assert.deepEqual(parseLrc('[offset:-125]\n[00:02]Start'), {
    status: 'ready', metadata: {}, lines: [{ timeMs: 2125, text: 'Start' }]
  });
});

test('distinguishes missing line timestamps from malformed timestamps and offsets', () => {
  assert.deepEqual(parseLrc('[ti:Testsignal]\nText'), { status: 'invalid', reason: 'no-timestamps' });
  assert.deepEqual(parseLrc('[00:02]Start\n[00:62]Stopp'), { status: 'invalid', reason: 'timestamp', line: 2 });
  assert.deepEqual(parseLrc('[00:02][00:03.1234]Start'), { status: 'invalid', reason: 'timestamp', line: 1 });
  assert.deepEqual(parseLrc('[offset:1.5]\n[00:02]Start'), { status: 'invalid', reason: 'offset', line: 1 });
});
