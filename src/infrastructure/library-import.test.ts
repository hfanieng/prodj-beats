import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { importLibrary } from './library/import';
import { normalizeMusicalKey } from '../domain/djay-key';

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'library-test-'));
  const source = join(root, 'source.sqlite');
  const db = new DatabaseSync(source);
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE djmdProperty(DBVersion); INSERT INTO djmdProperty VALUES('test');
    CREATE TABLE djmdArtist(ID,Name,rb_local_deleted); INSERT INTO djmdArtist VALUES('1','Example',0);
    CREATE TABLE djmdAlbum(ID,Name,AlbumArtistID,Compilation,rb_local_deleted);
    INSERT INTO djmdAlbum VALUES('2','Album','1',0,0);
    CREATE TABLE djmdKey(ID,ScaleName,rb_local_deleted); INSERT INTO djmdKey VALUES('3','Am',0);
    CREATE TABLE djmdGenre(ID,Name,rb_local_deleted); INSERT INTO djmdGenre VALUES('4','Genre',0);
    CREATE TABLE djmdLabel(ID,Name,rb_local_deleted);
    CREATE TABLE djmdMixerParam(ContentID,GainHigh,GainLow,PeakHigh,PeakLow,rb_local_deleted);
    INSERT INTO djmdMixerParam VALUES('5',0,1,2,3,0);
    CREATE TABLE djmdContent(MasterDBID,MasterSongID,ID,UUID,Title,Subtitle,Length,BPM,ReleaseYear,
      ReleaseDate,TrackNo,DiscNo,ISRC,Rating,ColorID,Commnt,DJPlayCount,StockDate,updated_at,FileNameL,
      FolderPath,FileType,FileSize,BitRate,BitDepth,SampleRate,ServiceID,AnalysisDataPath,ImagePath,
      Lyricist,ArtistID,RemixerID,OrgArtistID,ComposerID,AlbumID,GenreID,KeyID,LabelID,rb_local_deleted);
    INSERT INTO djmdContent(MasterDBID,MasterSongID,ID,Title,Length,BPM,ArtistID,ComposerID,AlbumID,GenreID,KeyID,rb_local_deleted)
    VALUES('17','25','5','Über ''Test''',123,12550,'1','1','2','4','3',0),
      ('17','26','6','Other',12,0,NULL,NULL,NULL,NULL,'3',0),
      ('17','27','7','Deleted',123,12000,NULL,NULL,NULL,NULL,NULL,1);`);
  return { db, root, source, target: join(root, 'library.sqlite') };
}

test('first import reads committed WAL data, retains incomplete tracks, and leaves analysis empty', t => {
  const { root, source, target } = fixture(t);
  const original = readFileSync(source);
  const result = importLibrary(source, root);
  assert.equal(result.tracks, 2);
  assert.equal(result.issues, 2);
  assert.deepEqual(readFileSync(source), original);
  assert.equal(statSync(target).mode & 0o777, 0o600);
  const db = new DatabaseSync(target, { readOnly: true });
  try {
    const row = db.prepare("SELECT * FROM v_library_tracks WHERE source_track_id='5'").get()!;
    assert.equal(row.artist, 'Example');
    assert.equal(row.album, 'Album');
    assert.equal(row.genre, 'Genre');
    assert.equal(row.duration_ms, 123000);
    assert.equal(row.bpm_x100, 12550);
    assert.equal(db.prepare('SELECT peak_low FROM audio_properties WHERE track_id=?').get(row.id)?.peak_low, 3);
    assert.equal(db.prepare('SELECT camelot FROM v_harmonic_mixing LIMIT 1').get()?.camelot, '8A');
    assert.equal(db.prepare('SELECT count(*) n FROM track_artists').get()?.n, 2);
    assert.equal(db.prepare('SELECT count(*) n FROM tracks WHERE bpm_x100 IS NULL').get()?.n, 1);
    assert.equal(db.prepare('SELECT max(open_issues) n FROM v_track_quality').get()?.n, 2);
    assert.equal(db.prepare('SELECT active_tracks FROM v_library_statistics').get()?.active_tracks, 2);
    assert.equal(db.prepare('SELECT sum(waveform_count) n FROM v_track_analysis').get()?.n, 0);
    assert.equal(db.prepare('SELECT status FROM import_runs').get()?.status, 'complete');
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
    for (const table of ['artwork','beatgrids','song_structures','phrases','cue_points','source_files','playlists','tags','histories']) {
      assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get()?.n, 0);
    }
  } finally { db.close(); }
  const bytes = readFileSync(target);
  assert.throws(() => importLibrary(source, root), /already exists/);
  assert.deepEqual(readFileSync(target), bytes);
});

test('duplicate source identity never publishes a partial database', t => {
  const { db, root, source } = fixture(t);
  db.exec("UPDATE djmdContent SET MasterSongID='25'");
  const before = readdirSync(root);
  assert.throws(() => importLibrary(source, root), /UNIQUE/);
  assert.deepEqual(readdirSync(root), before);
});

test('key names share the Camelot mapping while unknown values remain unclassified', () => {
  assert.deepEqual(normalizeMusicalKey('1B'), normalizeMusicalKey('B'));
  assert.deepEqual(normalizeMusicalKey('8A'), normalizeMusicalKey('Am'));
  assert.deepEqual(normalizeMusicalKey('Dbm'), normalizeMusicalKey('C#m'));
  assert.equal(normalizeMusicalKey('unknown'), null);
});
