import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { catalogLyrics, readCatalogDetail, readLibraryCatalog } from './library/catalog';
import { cacheLyrics } from './lyrics-sqlite';

test('library catalog pages filtered tracks and opens only available local details', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'library.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE tracks(id, title, artist, album, duration_ms, bpm_x100, musical_key_id,
      musical_key, is_active, file_path, album_id, disc_number, track_number);
    CREATE VIEW v_library_tracks AS SELECT * FROM tracks WHERE is_active=1;
    CREATE TABLE musical_keys(id, camelot_number, camelot_letter);
    CREATE TABLE beatgrids(track_id, beat_count, first_beat_ms, last_beat_ms);
    CREATE TABLE song_structures(track_id, phrase_count, mood, lighting_bank, end_beat);
    CREATE TABLE phrases(track_id, position, kind, start_beat, end_beat_exclusive);
    CREATE TABLE waveforms(track_id, type, sample_count, samples_per_second);
    INSERT INTO musical_keys VALUES (1, 8, 'A');
    INSERT INTO beatgrids VALUES (28, 8, 0, 4000);
    INSERT INTO song_structures VALUES (28, 1, 'high', 'bank', 9);
    INSERT INTO phrases VALUES (28, 1, 'intro', 1, 9);
    INSERT INTO waveforms VALUES (28, 'PWV5', 100, 150);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<29)
    INSERT INTO tracks SELECT i, 'Track ' || printf('%02d', i),
      CASE WHEN i=28 THEN 'Ähnlich' ELSE 'Beispiel' END, 'Album', 180000, 9000+i*100, 1,
      'Am', i<29, 'private', 1, CASE i WHEN 1 THEN 2 WHEN 2 THEN 1 END,
      CASE i WHEN 1 THEN 1 WHEN 2 THEN 2 WHEN 3 THEN 1 END FROM n;`);
  db.close();

  const read = (query: string) => readLibraryCatalog(path, new URLSearchParams(query));
  assert.equal(read('').tracks.length, 25);
  assert.equal(read('page=9').tracks.at(-1)?.title, 'Track 28');
  assert.equal(read('sort=bpm&direction=desc').tracks[0]?.bpm, 118);
  assert.deepEqual(read('album=Alb').tracks.slice(0, 4).map(track => track.id), [3, 2, 1, 4]);
  assert.deepEqual(read('album=Alb&sort=title&direction=desc').tracks.slice(0, 3).map(track => track.id), [28, 27, 26]);
  const filtered = read('artist=ähnlich&key=8a');
  assert.deepEqual([filtered.total, filtered.filtered], [28, 1]);
  assert.deepEqual({ ...filtered.tracks[0] }, {
    id: 28, title: 'Track 28', artist: 'Ähnlich', album: 'Album', durationMs: 180000, bpm: 118,
    key: '8A', hasBeatgrid: 1, hasPhrases: 1, hasWaveform: 1, lrclibId: null, hasLyrics: false, hasLighting: true,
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
  assert.equal(lighting.waveforms[0]?.type, 'PWV5');
  assert.equal(readCatalogDetail(path, 27, 'lighting'), null);
});
