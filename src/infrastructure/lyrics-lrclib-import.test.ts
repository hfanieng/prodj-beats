import assert from 'node:assert/strict';
import test from 'node:test';
import { importSyncedLyrics, importSyncedLyricsById } from './lyrics-lrclib-import';

test('imports matched syncedLyrics into sqlite cache and deduplicates tracks', async () => {
  const rows = [
    { title: 'Still Alive', artist: 'Lisa Miskovsky', album: 'Mirror’s Edge', duration: 201_000 },
    { title: ' Still   Alive ', artist: ' Lisa Miskovsky ', album: 'Mirror’s Edge', duration: 201_000 },
    { title: 'Unknown', artist: 'Nobody', album: null, duration: 180_000 },
    { title: null, artist: 'Missing', album: null, duration: 180_000 }
  ];
  const calls: string[] = [];
  const saved: Array<{ title: string; artist: string; album: string; durationMs: number }> = [];

  const summary = await importSyncedLyrics(rows, {
    cachePath: '/tmp/lyrics.sqlite',
    userAgent: 'MyApp v1.0 (https://example.com)',
    matchLyrics: async (track, options) => {
      calls.push(`${track.title}|${track.artist}|${options?.userAgent}`);
      if (track.title === 'Still Alive') return { status: 'matched', lines: [{ timeMs: 1000, text: 'line' }] };
      return { status: 'not-found' };
    },
    cache: (_path, track, _format, lines) => {
      saved.push(track);
      assert.deepEqual(lines, [{ timeMs: 1000, text: 'line' }]);
      return { changed: true, timestamps: lines.length };
    }
  });

  assert.equal(calls.length, 2);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0], {
    title: 'Still Alive', artist: 'Lisa Miskovsky', album: 'Mirror’s Edge', durationMs: 201_000
  });
  assert.deepEqual(summary, {
    total: 2,
    skipped: 1,
    matched: 1,
    changed: 1,
    unchanged: 0,
    ambiguous: 0,
    notFound: 1
  });
});

test('counts ambiguous and unchanged writes', async () => {
  const summary = await importSyncedLyrics([{ title: 'Probe', artist: 'Test Duo', album: 'Album', duration: 180_000 }], {
    cachePath: '/tmp/lyrics.sqlite',
    matchLyrics: async () => ({ status: 'ambiguous' }),
    cache: () => assert.fail('cache must not be called for ambiguous matches')
  });

  assert.deepEqual(summary, {
    total: 1,
    skipped: 0,
    matched: 0,
    changed: 0,
    unchanged: 0,
    ambiguous: 1,
    notFound: 0
  });
});

test('imports syncedLyrics for one LRCLIB id into sqlite cache', async () => {
  const saved: Array<{ title: string; artist: string; album: string; durationMs: number }> = [];

  const result = await importSyncedLyricsById(3396226, {
    cachePath: '/tmp/lyrics.sqlite',
    userAgent: 'MyApp v1.0 (https://example.com)',
    getLyricsById: async (id, options) => {
      assert.equal(id, 3396226);
      assert.equal(options?.userAgent, 'MyApp v1.0 (https://example.com)');
      return {
        status: 'matched',
        id: 3396226,
        file: {
          status: 'ready',
          metadata: {
            title: 'I Want to Live',
            artist: 'Borislav Slavov',
            album: "Baldur's Gate 3 (Original Game Soundtrack)",
            durationMs: 233000
          },
          lines: [{ timeMs: 17120, text: 'I feel your breath upon my neck' }]
        }
      };
    },
    cache: (_path, track, _format, lines) => {
      saved.push(track);
      assert.deepEqual(lines, [{ timeMs: 17120, text: 'I feel your breath upon my neck' }]);
      return { changed: true, timestamps: lines.length };
    }
  });

  assert.deepEqual(saved, [{
    title: 'I Want to Live',
    artist: 'Borislav Slavov',
    album: "Baldur's Gate 3 (Original Game Soundtrack)",
    durationMs: 233000
  }]);
  assert.deepEqual(result, {
    status: 'matched',
    id: 3396226,
    changed: true,
    timestamps: 1,
    track: {
      title: 'I Want to Live',
      artist: 'Borislav Slavov',
      album: "Baldur's Gate 3 (Original Game Soundtrack)",
      durationMs: 233000
    }
  });
});

test('returns invalid-record for LRCLIB ids without required cache metadata', async () => {
  const result = await importSyncedLyricsById(42, {
    cachePath: '/tmp/lyrics.sqlite',
    getLyricsById: async () => ({
      status: 'matched',
      id: 42,
      file: {
        status: 'ready',
        metadata: {
          title: 'Unknown',
          artist: 'Unknown',
          album: '',
          durationMs: undefined
        },
        lines: [{ timeMs: 1000, text: 'line' }]
      }
    }),
    cache: () => assert.fail('cache must not be called for invalid metadata')
  });

  assert.deepEqual(result, {
    status: 'invalid-record',
    id: 42,
    reason: 'Missing required metadata (title, artist, durationMs)'
  });
});

test('verified ID imports accept abbreviated credits and an artist prefix on the release', async () => {
  const expected = { title: 'Probe', artist: 'Solo & Haus-Orchester', album: 'Sammlung (Special Edition)', duration: 180000 };
  const variations = [
    { artist: 'Solo', album: 'Sammlung CD 1', status: 'matched' },
    { artist: 'Solo feat. Hausorchester', album: 'Sammlung (Special Edition)', status: 'matched' },
    { artist: 'Solo, Haus-Orchester', album: 'Solo - Sammlung (Special Edition)', status: 'matched' },
    { artist: 'Solo & Anderes Orchester', album: 'Sammlung CD 1', status: 'mismatch' },
    { artist: 'Solo', album: 'Anderes Album', status: 'mismatch' },
    { artist: 'Solo', album: 'Sammlung CD 1', durationMs: 183000, status: 'mismatch' },
    { artist: 'Solo', album: 'Sammlung CD 1', title: 'Probe (Feat. Haus-Orchester)', status: 'matched' },
    { artist: 'Solo', album: 'Sammlung CD 1', title: 'Probe (2013 Remaster)', status: 'matched' },
    { artist: 'Solo', album: 'Sammlung CD 1', title: 'Probe (Live)', status: 'mismatch' }
  ] as const;
  for (const variation of variations) {
    let writes = 0;
    const result = await importSyncedLyricsById(43, {
      cachePath: '/tmp/lyrics.sqlite',
      expectedTrack: expected,
      getLyricsById: async () => ({
        status: 'matched',
        id: 43,
        file: { status: 'ready', metadata: { title: 'title' in variation ? variation.title : 'Probe', artist: variation.artist, album: variation.album,
          durationMs: 'durationMs' in variation ? variation.durationMs : 181000 },
        lines: [{ timeMs: 1000, text: 'Testzeile' }] }
      }),
      cache: (_path, track, _format, lines) => {
        writes++;
        assert.deepEqual(track, { title: expected.title, artist: expected.artist, album: expected.album, durationMs: expected.duration });
        return { changed: true, timestamps: lines.length };
      }
    });
    assert.equal(result.status, variation.status);
    assert.equal(writes, Number(variation.status === 'matched'));
  }
});
