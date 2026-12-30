import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import test from 'node:test';
import { libraryLyricsRefresh } from './library/lyrics-refresh';
import { importSyncedLyricsById } from './lyrics-lrclib-import';
import { getLrclibLrcById } from './lrclib';
import { matchCachedLyrics } from './lyrics-sqlite';

test('refresh imports a missing linked track by ID and logs JSON and timestamps', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-refresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const libraryPath = join(dir, 'library.sqlite');
  const cachePath = join(dir, 'lyrics.sqlite');
  const db = new DatabaseSync(libraryPath);
  db.exec(`CREATE TABLE v_library_tracks(id,title,artist,album,duration_ms);
    INSERT INTO v_library_tracks VALUES (1,'It’s a Test','Duo','Album',180000),
      (2,'It’s a Test (Live)','Duo','Album',180000),(3,'Ohne Link','Duo','Album',180000);
    CREATE TABLE track_lyrics_links(track_id,lrclib_id);
    INSERT INTO track_lyrics_links VALUES (1,123),(2,123);`);
  db.close();
  const logs: string[] = [];
  const payload = {
    id: 123, trackName: "It's a Test", artistName: 'Duo', albumName: 'Album', duration: 180.513,
    syncedLyrics: '[00:01.20]Erste Testzeile\n[00:02.30] \n[00:04.25]Zweite Testzeile',
  };
  let requests = 0;
  const post = libraryLyricsRefresh({
    libraryPath, cachePath, readDirectory: async () => ({ status: 'missing' }),
    log: message => logs.push(message),
    importById: (id, options) => importSyncedLyricsById(id, {
      ...options,
      getLyricsById: (lookup, params) => getLrclibLrcById(lookup, {
        ...params,
        fetch: async url => {
          requests++;
          assert.equal(url, 'https://lrclib.net/api/get/123');
          return Response.json(payload);
        },
      }),
    }),
  });
  async function send(trackId: number, origin = 'http://localhost') {
    const request = Object.assign(Readable.from([JSON.stringify({ trackId, lrclibId: 99 })]), {
      method: 'POST', headers: { origin, host: 'localhost', 'content-type': 'application/json' }, socket: {},
    });
    let status = 0;
    const response = { writeHead(code: number) { status = code; }, end() {} };
    await post(request as unknown as IncomingMessage, response as unknown as ServerResponse);
    return status;
  }
  assert.equal(await send(1, 'http://other.example'), 403);
  assert.equal(await send(3), 409);
  assert.equal(requests, 0);
  assert.equal(await send(2), 409);
  const track = { title: 'It’s a Test', artist: 'Duo', duration: 180000 };
  assert.equal(matchCachedLyrics(cachePath, track).status, 'not-found');
  assert.equal(await send(1), 204);
  assert.equal(await send(1), 204);
  assert.equal(requests, 2);
  assert.ok(logs.some(message => message.endsWith(JSON.stringify(payload))));
  assert.ok(logs.some(message => message.endsWith(` · syncedLyrics\n${payload.syncedLyrics}`)));
  const result = matchCachedLyrics(cachePath, track);
  assert.ok(result.status === 'matched');
  assert.deepEqual(result.file.lines.map(line => line.timeMs), [1200, 2300, 4250]);
});
