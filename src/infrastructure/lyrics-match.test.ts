import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { DjayOscEventSource } from './djay-osc-source';
import { matchLocalSylt, readLocalLrc } from './local-lrc';
import { handleLyricsMatch, matchPlaybackCachedLyrics, resolveLocalLyrics } from './lyrics-match';
import { cacheLyrics, matchCachedLyrics, migrateLyricsCache } from './lyrics-sqlite';

function loadTrack(source: DjayOscEventSource, title: string, ms: number, artist: string | null = 'Test Duo') {
  const fields = {
    'playback/time': 0, 'playback/playing': 0, 'song/loaded': 1,
    'song/title': title, 'song/artist': artist ?? '', 'song/duration': 180
  };
  source.accept(Object.entries(fields).map(([field, value]) => ({
    address: `/djay/turntable1/${field}`, args: [value]
  })), ms);
}

test('the endpoint returns timed lines for the identified OSC track without file paths or metadata', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-lrc-match-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Probe', 1000);
  writeFileSync(join(directory, 'fixture.lrc'), '[ti:Probe]\n[ar:Test Duo]\n[length:03:00]\n[00:02.500]Testsignal');
  const headers: Record<string, string> = {};
  const response = {
    setHeader(name: string, value: string) { headers[name] = value; },
    writeHead(status: number) { assert.equal(status, 200); return this; },
    end(body: string) { assert.deepEqual(JSON.parse(body), { status: 'matched', lines: [{ timeMs: 2500, text: 'Testsignal' }] }); }
  };
  await handleLyricsMatch({ method: 'GET', url: '/?player=1&trackId=1' } as IncomingMessage,
    response as unknown as ServerResponse, source, () => readLocalLrc({ PRODJ_LRC_DIR: directory }));
  assert.equal(headers['Cache-Control'], 'no-store');
});

test('a unique library artist supplies the local LRC match only when the OSC artist is absent', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-lrc-fallback-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = new DjayOscEventSource(null);
  const readDirectory = () => readLocalLrc({ PRODJ_LRC_DIR: directory });
  const trackFor = () => source.trackFor(1, 1);
  const findArtist = (title: string, duration: number) => {
    assert.equal(title, 'Probe');
    assert.equal(duration, 180000);
    return 'Test Duo';
  };
  loadTrack(source, 'Probe', 1000, null);
  assert.deepEqual(await resolveLocalLyrics(trackFor, readDirectory, () => undefined), { status: 'artist-unresolved' });
  assert.deepEqual(await resolveLocalLyrics(trackFor, readDirectory, findArtist), { status: 'not-found', libraryArtist: 'Test Duo' });
  writeFileSync(join(directory, 'fixture.lrc'), '[ti:Probe]\n[ar:Test Duo]\n[length:03:00]\n[00:02.500]Testsignal');
  assert.deepEqual(await resolveLocalLyrics(trackFor, readDirectory, findArtist), {
    status: 'matched', lines: [{ timeMs: 2500, text: 'Testsignal' }], libraryArtist: 'Test Duo'
  });
  loadTrack(source, 'Probe', 2000, 'Anderer Interpret');
  assert.deepEqual(await resolveLocalLyrics(trackFor, readDirectory, () => assert.fail('OSC artist takes precedence')),
    { status: 'not-found' });
});

test('a replaced OSC track cannot inherit an in-flight match for the previous track', async () => {
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Probe', 1000);
  assert.equal(source.trackFor(1, 1)?.title, 'Probe');
  const result = await resolveLocalLyrics(() => source.trackFor(1, 1), async () => {
    source.accept([{ address: '/djay/turntable1/song/loaded', args: [0] }], 1990);
    loadTrack(source, 'Anderer Track', 2000);
    return { status: 'ready', files: [] };
  });
  assert.deepEqual(result, { status: 'waiting' });
  assert.equal(source.trackFor(1, 1), undefined);
  assert.equal(source.trackFor(1, 2)?.title, 'Anderer Track');
});

test('matches SYLT from a local MP3 without LRC, rejects duplicates, and keeps LRC priority', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-sylt-match-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const frame = (kind: string, value: Buffer) => Buffer.concat([
    Buffer.from(kind), Buffer.from([0, 0, 0, value.length, 0, 0]), value
  ]);
  const sylt = Buffer.concat([
    Buffer.from([3]), Buffer.from('eng'), Buffer.from([2, 1, 0]),
    Buffer.from('Prüfzeile\0'), Buffer.from([0, 0, 9, 196]), Buffer.from([0, 0, 0, 11, 184])
  ]);
  const frames = Buffer.concat([
    frame('TIT2', Buffer.from([3, ...Buffer.from('Probe')])),
    frame('TPE1', Buffer.from([3, ...Buffer.from('Test Duo')])),
    frame('SYLT', sylt)
  ]);
  const mp3 = Buffer.concat([Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, frames.length]), frames]);
  writeFileSync(join(directory, 'audio.mp3'), mp3);
  const env = { PRODJ_LRC_DIR: directory };
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Probe', 1000);
  const readEmbedded = (track: Parameters<typeof matchLocalSylt>[0]) => matchLocalSylt(track, env, directory, () => undefined);
  const resolve = () => resolveLocalLyrics(() => source.trackFor(1, 1), () => readLocalLrc(env), undefined, readEmbedded);
  assert.deepEqual(await resolve(), {
    status: 'matched', source: 'sylt', lines: [{ timeMs: 2500, text: 'Prüfzeile' }, { timeMs: 3000, text: '' }]
  });
  writeFileSync(join(directory, 'duplicate.mp3'), mp3);
  assert.deepEqual(await resolve(), { status: 'ambiguous' });
  writeFileSync(join(directory, 'preferred.lrc'), '[ti:Probe]\n[ar:Test Duo]\n[00:02.500]LRC-Zeile');
  assert.deepEqual(await resolve(), { status: 'matched', lines: [{ timeMs: 2500, text: 'LRC-Zeile' }] });
});

test('a SQLite hit resolves without reading LRC or MP3', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-lyrics-sqlite-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'lyrics.sqlite');
  const identity = { title: 'Probe', artist: 'Test Duo', album: 'Album', durationMs: 180_000 };
  const lines = [{ timeMs: 2500, text: 'Testsignal' }];
  assert.deepEqual(cacheLyrics(path, identity, 'sylt', lines), { changed: true, timestamps: 1 });
  assert.deepEqual(cacheLyrics(path, identity, 'sylt', lines), { changed: false, timestamps: 1 });
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Probe', 1000, null);
  const result = await resolveLocalLyrics(() => source.trackFor(1, 1),
    () => assert.fail('LRC must not be read'), () => 'Test Duo', () => assert.fail('MP3 must not be read'),
    track => matchCachedLyrics(path, track));
  assert.deepEqual(result, { status: 'matched', source: 'sqlite', format: 'sylt', libraryArtist: 'Test Duo', lines });
  assert.equal(matchCachedLyrics(path, { ...identity, duration: 181_001 }).status, 'not-found');
});

test('live lyrics reuse a linked Library release when OSC duration and cached tags differ', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-live-linked-lyrics-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'lyrics.sqlite');
  const lines = [{ timeMs: 1200, text: 'Erste Testzeile' }];
  cacheLyrics(path, { title: 'Probe', artist: 'Test Duo', album: 'Album – 2024', durationMs: 178500 }, 'lrc', lines);
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Probe', 1000, null);
  const trackFor = () => source.trackFor(1, 1);
  const readDirectory = async () => ({ status: 'missing' } as const);
  const linked = { title: 'Probe', artist: 'Test Duo', album: 'Album - 2024', duration: 179000 };
  const read = (findLinked?: () => typeof linked | undefined) => resolveLocalLyrics(trackFor, readDirectory,
    () => 'Test Duo', undefined, track => matchPlaybackCachedLyrics(path, track, findLinked));
  assert.deepEqual(await read(), { status: 'missing', libraryArtist: 'Test Duo' });
  assert.deepEqual(await read(() => linked),
    { status: 'matched', source: 'sqlite', format: 'lrc', libraryArtist: 'Test Duo', lines });
  assert.deepEqual(await read(() => ({ ...linked, album: 'Other release' })), { status: 'missing', libraryArtist: 'Test Duo' });
});

test('migrates existing SYLT and LRCLIB references and reads LRC from the same cache', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-lyrics-migration-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'lyrics.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE sylt_tracks (title TEXT,artist TEXT,album TEXT,duration_ms INTEGER,cues TEXT);
    INSERT INTO sylt_tracks VALUES('Alt','Test Duo','Album',180000,'[{"timeMs":2500,"text":"SYLT-Zeile"}]');
    CREATE TABLE lrclib_track_matches (lrclib_id INTEGER);
    INSERT INTO lrclib_track_matches VALUES(123)`);
  old.close();
  const identity = { title: 'Alt', artist: 'Test Duo', album: 'Album', duration: 180_000 };
  assert.equal(matchCachedLyrics(path, identity).status, 'matched');
  migrateLyricsCache(path);
  migrateLyricsCache(path);
  const migrated = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(migrated.prepare('SELECT lrclib_id FROM lrclib_track_matches').get()?.lrclib_id, 123);
    assert.equal(migrated.prepare('SELECT format FROM lyrics_tracks').get()?.format, 'sylt');
    assert.equal(migrated.prepare('SELECT count(*) n FROM sylt_tracks').get()?.n, 1);
  } finally { migrated.close(); }
  const lines = [{ timeMs: -500, text: 'LRC-Zeile' }];
  assert.deepEqual(cacheLyrics(path, { ...identity, title: 'Neu', durationMs: 180_000 }, 'lrc', lines),
    { changed: true, timestamps: 1 });
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Neu', 1000);
  const result = await resolveLocalLyrics(() => source.trackFor(1, 1), () => assert.fail('LRC folder must not be read'),
    undefined, () => assert.fail('MP3 must not be read'), track => matchCachedLyrics(path, track));
  assert.deepEqual(result, { status: 'matched', source: 'sqlite', format: 'lrc', lines });
});
