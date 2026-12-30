import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { catalogLyrics, readCatalogDetail, readLibraryCatalog } from './library/catalog';
import { cacheLyrics } from './lyrics-sqlite';
import { readOscLibraryLinks } from './osc-comparison';

test('library catalog pages filtered tracks and opens only available local details', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'library.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE tracks(id, title, artist, album, duration_ms, bpm_x100, musical_key_id,
      musical_key, is_active, file_path, album_id, disc_number, track_number, genre, source_track_id TEXT);
    CREATE VIEW v_library_tracks AS SELECT * FROM tracks WHERE is_active=1;
    CREATE TABLE musical_keys(id, camelot_number, camelot_letter);
    CREATE TABLE beatgrids(track_id, beat_count, first_beat_ms, last_beat_ms, encoding, data);
    CREATE TABLE song_structures(track_id, phrase_count, mood, lighting_bank, end_beat);
    CREATE TABLE phrases(track_id, position, kind, start_beat, end_beat_exclusive);
    CREATE TABLE waveforms(track_id, type, sample_count, samples_per_second);
    CREATE TABLE audio_properties(track_id, file_path);
    INSERT INTO musical_keys VALUES (1, 8, 'A');
    INSERT INTO song_structures VALUES (28, 1, 'high', 'bank', 9);
    INSERT INTO phrases VALUES (28, 1, 'intro', 1, 9);
    INSERT INTO waveforms VALUES (28, 'PWV5', 100, 150);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<29)
    INSERT INTO tracks SELECT i, 'Track ' || printf('%02d', i),
      CASE WHEN i=28 THEN 'Ähnlich' ELSE 'Beispiel' END, 'Album', 180000, 9000+i*100, 1,
      'Am', i<29, 'private', 1, CASE i WHEN 1 THEN 2 WHEN 2 THEN 1 END,
      CASE i WHEN 1 THEN 1 WHEN 2 THEN 2 WHEN 3 THEN 1 END,
      CASE WHEN i=28 THEN 'Rock' END, CAST(i*100+5 AS TEXT) FROM n;`);
  const grid = Buffer.alloc(8 * 8);
  for (let i = 0; i < 8; i++) {
    grid.writeUInt16BE(i % 4 + 1, i * 8);
    grid.writeUInt16BE(11800, i * 8 + 2);
    grid.writeUInt32BE(500 + i * 500, i * 8 + 4);
  }
  db.prepare("INSERT INTO beatgrids VALUES (28,8,500,4000,'PQTZ-BE-8',?)").run(grid);
  db.close();

  const read = (query: string) => readLibraryCatalog(path, new URLSearchParams(query));
  assert.equal(read('').tracks.length, 25);
  assert.equal(read('page=9').tracks.at(-1)?.title, 'Track 28');
  assert.equal(read('sort=bpm&direction=desc').tracks[0]?.bpm, 118);
  assert.deepEqual(read('album=Alb').tracks.slice(0, 4).map(track => track.id), [3, 2, 1, 4]);
  assert.deepEqual(read('album=Alb').tracks.slice(0, 4).map(track => track.trackNumber), [1, 2, 1, null]);
  assert.equal(read('sort=genre').tracks[0]?.genre, 'Rock');
  assert.deepEqual(read('sort=rekordboxId&direction=desc').tracks.slice(0, 3).map(track => track.rekordboxId),
    ['2805', '2705', '2605']);
  assert.deepEqual(read('album=Alb&sort=title&direction=desc').tracks.slice(0, 3).map(track => track.id), [28, 27, 26]);
  const filtered = read('artist=ähnlich&key=8a');
  assert.deepEqual([filtered.total, filtered.filtered], [28, 1]);
  assert.deepEqual({ ...filtered.tracks[0] }, {
    id: 28, title: 'Track 28', artist: 'Ähnlich', album: 'Album', trackNumber: null, genre: 'Rock', durationMs: 180000, bpm: 118,
    key: '8A', hasBeatgrid: 1, hasPhrases: 1, hasWaveform: 1, rekordboxId: '2805', lrclibId: null,
    hasLyrics: false, hasLighting: true, hasOsc: false,
  });
  assert.equal(read('title=%25').filtered, 0);

  const withLinks = new DatabaseSync(path);
  withLinks.exec('CREATE TABLE track_lyrics_links(track_id, lrclib_id); INSERT INTO track_lyrics_links VALUES (28, 123);');
  withLinks.close();
  assert.equal(read('sort=lrclibId').tracks[0]?.hasLyrics, false);
  assert.equal(read('sort=lrclibId').tracks[0]?.lrclibId, 123);

  const cachePath = join(dir, 'lyrics.sqlite');
  const lines = [{ timeMs: 1500, text: 'Synthetische Testzeile' }];
  cacheLyrics(cachePath, { title: 'Track 28', artist: 'Ähnlich', album: 'Album', durationMs: 180000 }, 'sylt', lines);
  const lyrics = await catalogLyrics({ cachePath, readDirectory: async () => ({ status: 'missing' }) });
  assert.equal(readLibraryCatalog(path, new URLSearchParams('title=Track+28'), lyrics).tracks[0]?.hasLyrics, true);
  assert.deepEqual(readCatalogDetail(path, 28, 'lyrics', lyrics)?.data, { source: 'SQLite · SYLT', lines });
  assert.equal(readCatalogDetail(path, 27, 'lyrics', lyrics), null);
  assert.equal(readCatalogDetail(path, 29, 'lyrics', lyrics), null);
  const lighting = readCatalogDetail(path, 28, 'lighting')?.data;
  assert.ok(lighting && 'phrases' in lighting);
  assert.equal(lighting.phrases[0]?.endBeatExclusive, 9);
  assert.equal(lighting.phrases[0]?.startMs, 500);
  assert.equal(lighting.waveforms[0]?.type, 'PWV5');
  assert.equal(readCatalogDetail(path, 27, 'lighting'), null);

  const history = new DatabaseSync(join(dir, 'djay-osc-analysis.sqlite'));
  history.exec(`CREATE TABLE tracks(id,session_id,origin,player,match_status,library_track_id,
      artist,title,album,duration_ms,base_bpm,song_key);
    INSERT INTO tracks VALUES
      (1,1,'osc',1,'candidate',28,'Ähnlich','Track 28','Album',180000,118,NULL),
      (2,1,'osc',2,'ambiguous',27,'Beispiel','Track 27','Album',180000,117,NULL);`);
  history.close();
  const search = new URLSearchParams('title=Track+2&sort=title&direction=desc');
  const tracks = readLibraryCatalog(path, search, lyrics, readOscLibraryLinks(dir, path)).tracks;
  assert.deepEqual(tracks.slice(0, 3).map(track => [track.id, track.hasOsc]), [[28, true], [27, false], [26, false]]);
  assert.equal(readLibraryCatalog(path, search, lyrics, null).tracks[0]?.hasOsc, null);
});

test('album filters group only matching album slots backed by the same file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-album-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'library.sqlite');
  const firstFile = join(dir, 'first.mp3');
  const alias = join(dir, 'alias.mp3');
  const distinct = join(dir, 'distinct.mp3');
  writeFileSync(firstFile, 'synthetisch');
  linkSync(firstFile, alias);
  writeFileSync(distinct, 'andere Datei');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE v_library_tracks(id,title,artist,album,duration_ms,bpm_x100,musical_key_id,
      musical_key,album_id,disc_number,track_number,genre,source_track_id TEXT);
    CREATE TABLE audio_properties(track_id,file_path);
    CREATE TABLE musical_keys(id,camelot_number,camelot_letter);
    CREATE TABLE beatgrids(track_id);
    CREATE TABLE song_structures(track_id,phrase_count);
    CREATE TABLE waveforms(track_id);
    INSERT INTO v_library_tracks VALUES (1,'Probe','Duo','Album',1000,12000,NULL,'C',1,1,1,'Rock','101'),
      (2,'PROBE','Duo','Album',1000,12000,NULL,'D',1,1,1,'Rock','102'),
      (3,'Probe','Duo','Album',1000,12000,NULL,'E',1,1,1,NULL,'103'),
      (4,'Probe','Duo','Album',1000,12000,NULL,'C',1,1,2,NULL,'104');`);
  const insert = db.prepare('INSERT INTO audio_properties VALUES (?,?)');
  insert.run(1, firstFile);
  insert.run(2, alias);
  insert.run(3, distinct);
  insert.run(4, firstFile);
  db.close();
  const read = (query: string) => readLibraryCatalog(path, new URLSearchParams(query));
  const album = read('album=Alb');
  assert.deepEqual(album.tracks.map(track => track.id), [2, 3, 4]);
  assert.equal(album.filtered, 3);
  assert.equal(album.total, 4);
  assert.deepEqual(read('album=Alb&key=C').tracks.map(track => track.id), [1, 4]);
  assert.equal(read('').filtered, 4);
});
