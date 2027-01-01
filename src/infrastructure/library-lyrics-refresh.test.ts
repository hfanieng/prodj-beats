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
import { cacheLyrics, matchCachedLyrics } from './lyrics-sqlite';
import { catalogLyrics } from './library/catalog';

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
    syncedLyrics: '[al:Altes Tag]\n[00:01.20]Erste Testzeile\n[00:02.30] \n[00:04.25]Zweite Testzeile',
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
  assert.ok(logs.some(message => message.endsWith('3 Zeitmarken lokal verfügbar')));
  const result = matchCachedLyrics(cachePath, track);
  assert.ok(result.status === 'matched');
  assert.deepEqual(result.file.lines.map(line => line.timeMs), [1200, 2300, 4250]);
});

test('a linked track resolves CLI cache or import despite punctuation differences in the same release', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-refresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const libraryPath = join(dir, 'library.sqlite');
  const cachePath = join(dir, 'lyrics.sqlite');
  const db = new DatabaseSync(libraryPath);
  db.exec(`CREATE TABLE v_library_tracks(id,title,artist,album,duration_ms);
    INSERT INTO v_library_tracks VALUES (1,'Testlauf (Go!)','Duo','Best of Duo - 2024',206000),
      (2,'Testlauf (Go!)','Duo','Live - 2024',206000),
      (3,'Testlauf (Go!)','Duo','Best of Duo - 2024',208000),
      (4,'Archivaufnahme','Duo','Sammlung (Special Edition)',150000),
      (5,'Archivaufnahme','Duo','Sammlung CD 2',150000);
    CREATE TABLE track_lyrics_links(track_id,lrclib_id);
    INSERT INTO track_lyrics_links VALUES (1,123),(2,123),(3,123),(4,124),(5,124);`);
  db.close();
  const cachedTrack = { title: 'testlauf ( go ! )', artist: 'duo', album: 'best of duo–2024', durationMs: 205000 };
  const lines = [{ timeMs: 1200, text: 'Erste Testzeile' }];
  const sources = { cachePath, readDirectory: async () => ({ status: 'missing' } as const) };
  let requests = 0;
  const post = libraryLyricsRefresh({
    libraryPath, ...sources, log: () => undefined,
    importById: (id, options) => importSyncedLyricsById(id, {
      ...options,
      getLyricsById: async () => {
        requests++;
        const metadata = id === 124
          ? { title: 'Archivaufnahme', artist: 'Duo', album: 'Sammlung [2024] CD 1', durationMs: 151500 }
          : cachedTrack;
        return { status: 'matched', id, file: { status: 'ready', metadata, lines } };
      },
    }),
  });
  async function send(trackId: number) {
    const request = Object.assign(Readable.from([JSON.stringify({ trackId })]), {
      method: 'POST', headers: { 'content-type': 'application/json' }, socket: {},
    });
    let status = 0;
    const response = { writeHead(code: number) { status = code; }, end() {} };
    await post(request as unknown as IncomingMessage, response as unknown as ServerResponse);
    return status;
  }
  cacheLyrics(cachePath, cachedTrack, 'lrc', lines);
  assert.equal(await send(1), 204);
  assert.equal(requests, 0);
  const read = await catalogLyrics(sources);
  const track = { title: 'Testlauf (Go!)', artist: 'Duo', album: 'Best of Duo - 2024', duration: 206000 };
  assert.deepEqual(read({ ...track, lrclibId: 123 }), { source: 'SQLite · LRC', lines });
  assert.equal(read(track), null);
  rmSync(cachePath);
  assert.equal(await send(2), 409);
  assert.equal(await send(3), 409);
  assert.equal(await send(1), 204);
  assert.equal(requests, 3);
  assert.equal(await send(5), 409);
  assert.equal(await send(4), 204);
  assert.equal(await send(4), 204);
  assert.equal(requests, 5);
  const archive = { title: 'Archivaufnahme', artist: 'Duo', album: 'Sammlung (Special Edition)', duration: 150000 };
  assert.deepEqual(read({ ...archive, lrclibId: 124 }), { source: 'SQLite · LRC', lines });
  assert.equal(matchCachedLyrics(cachePath, archive).status, 'matched');
  assert.deepEqual(read({ ...track, lrclibId: 123 }), { source: 'SQLite · LRC', lines });
});
