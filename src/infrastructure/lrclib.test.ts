import assert from 'node:assert/strict';
import test from 'node:test';
import { getLrclibLrcById, matchLrclibId, matchLrclibLrc } from './lrclib';

test('metadata search returns only a unique ID for an exact release and duration', async () => {
  const track = { title: 'Probe', artist: 'Example', album: 'Gold Greatest Hits', duration: 231000 };
  const exact = { id: 123, trackName: 'Probe', artistName: 'example', albumName: 'Gold ∶ Greatest Hits', duration: 231 };
  let requested: URL | undefined;
  const result = await matchLrclibId(track, { fetch: async input => {
    requested = new URL(String(input));
    return Response.json([
      { ...exact, id: 1, duration: 230 },
      { ...exact, id: 2, duration: 232 },
      { ...exact, id: 3, albumName: 'Gold: Greatest Hits (40th Anniversary Edition)' },
      exact,
    ]);
  } });
  assert.equal(requested?.pathname, '/api/v2/search');
  assert.deepEqual(Object.fromEntries(requested?.searchParams ?? []),
    { track_name: 'Probe', artist_name: 'Example', album_name: 'Gold Greatest Hits' });
  assert.deepEqual(result, { status: 'matched', id: 123 });
  assert.deepEqual(await matchLrclibId(track, { fetch: async () => Response.json([exact, { ...exact, id: 456 }]) }),
    { status: 'ambiguous' });
  assert.deepEqual(await matchLrclibId(track, {
    fetch: async () => new Response(null, { status: 429, headers: { 'Retry-After': '8' } }),
  }), { status: 'unavailable', retryAfterMs: 8000 });
});

test('metadata lookup falls back to one unique ID within one second', async () => {
  const track = { title: 'Probe', artist: 'Example', album: 'Album', duration: 231000 };
  const nearby = { id: 123, trackName: 'Probe', artistName: 'Example', albumName: 'Album', duration: 232 };
  const lookup = (...rows: (typeof nearby)[]) => matchLrclibId(track, { fetch: async () => Response.json(rows) });
  assert.deepEqual(await lookup(nearby, { ...nearby, id: 2, duration: 229.999 },
    { ...nearby, id: 3, albumName: 'Album (Live)' }), { status: 'matched', id: 123 });
  assert.deepEqual(await lookup({ ...nearby, duration: 230 }), { status: 'matched', id: 123 });
  assert.deepEqual(await lookup(nearby, { ...nearby, id: 2, duration: 230.8 }), { status: 'ambiguous' });
  assert.deepEqual(await lookup({ ...nearby, duration: 232.001 }), { status: 'not-found' });
});

test('queries LRCLIB with User-Agent and matches synced lyrics', async () => {
  let url = '';
  let userAgent = '';
  const result = await matchLrclibLrc({ title: 'Still Alive', artist: 'Lisa Miskovsky', duration: 201_000 }, {
    fetch: async (input, init) => {
      url = String(input);
      userAgent = String((init?.headers as Record<string, string>)['User-Agent']);
      return new Response(JSON.stringify([{ trackName: 'Still Alive', artistName: 'Lisa Miskovsky', duration: 201,
        syncedLyrics: '[00:10.000]This is a line\n[00:20.000]Second line' }]), { status: 200 });
    },
    userAgent: 'MyApp v1.0 (https://example.com)'
  });

  assert.equal(url, 'https://lrclib.net/api/search?q=Still%20Alive%20Lisa%20Miskovsky');
  assert.equal(userAgent, 'MyApp v1.0 (https://example.com)');
  assert.deepEqual(result, { status: 'matched', lines: [{ timeMs: 10000, text: 'This is a line' }, { timeMs: 20000, text: 'Second line' }] });
});

test('returns ambiguous when multiple LRCLIB candidates match', async () => {
  const result = await matchLrclibLrc({ title: 'Probe', artist: 'Test Duo', duration: 180_000 }, {
    fetch: async () => new Response(JSON.stringify([
      { syncedLyrics: '[00:02.500]Zeile A', trackName: 'Probe', artistName: 'Test Duo', duration: 180 },
      { syncedLyrics: '[00:02.500]Zeile B', trackName: 'Probe', artistName: 'Test Duo', duration: 180 }
    ]), { status: 200 })
  });
  assert.deepEqual(result, { status: 'ambiguous' });
});

test('returns not-found for invalid or unavailable LRCLIB payloads', async () => {
  const invalid = await matchLrclibLrc({ title: 'Probe', artist: 'Test Duo', duration: 180_000 }, {
    fetch: async () => new Response(JSON.stringify([{ syncedLyrics: '[ar:Other]\nline without timestamp' }]), { status: 200 })
  });
  assert.deepEqual(invalid, { status: 'not-found' });

  const unavailable = await matchLrclibLrc({ title: 'Probe', artist: 'Test Duo', duration: 180_000 }, {
    fetch: async () => new Response('fail', { status: 500 })
  });
  assert.deepEqual(unavailable, { status: 'not-found' });
});

test('loads synced lyrics by LRCLIB id via /api/get/{id}', async () => {
  let url = '';
  let userAgent = '';
  const result = await getLrclibLrcById(3396226, {
    fetch: async (input, init) => {
      url = String(input);
      userAgent = String((init?.headers as Record<string, string>)['User-Agent']);
      return new Response(JSON.stringify({
        id: 3396226,
        trackName: 'I Want to Live',
        artistName: 'Borislav Slavov',
        albumName: "Baldur's Gate 3 (Original Game Soundtrack)",
        duration: 233,
        syncedLyrics: '[00:17.120]I feel your breath upon my neck'
      }), { status: 200 });
    },
    userAgent: 'MyApp v1.0 (https://example.com)'
  });

  assert.equal(url, 'https://lrclib.net/api/get/3396226');
  assert.equal(userAgent, 'MyApp v1.0 (https://example.com)');
  assert.deepEqual(result, {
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
  });
});

test('returns not-found when LRCLIB id has no usable syncedLyrics', async () => {
  const result = await getLrclibLrcById(3396226, {
    fetch: async () => new Response(JSON.stringify({ id: 3396226, syncedLyrics: null }), { status: 200 })
  });

  assert.deepEqual(result, { status: 'not-found' });
});
