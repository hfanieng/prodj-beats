PRAGMA user_version = 1;

CREATE TABLE libraries (
  id INTEGER PRIMARY KEY, source_type TEXT NOT NULL, source_library_id TEXT NOT NULL,
  name TEXT NOT NULL, source_version TEXT, created_at TEXT NOT NULL, last_synced_at TEXT,
  UNIQUE(source_type, source_library_id)
) STRICT;

CREATE TABLE import_runs (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries,
  started_at TEXT NOT NULL, finished_at TEXT, importer_version TEXT NOT NULL, source_version TEXT,
  snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64), snapshot_scope TEXT NOT NULL,
  status TEXT NOT NULL, tracks_total INTEGER NOT NULL, tracks_imported INTEGER NOT NULL DEFAULT 0,
  tracks_updated INTEGER NOT NULL DEFAULT 0, tracks_inactive INTEGER NOT NULL DEFAULT 0,
  issue_count INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE artwork (
  id INTEGER PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE CHECK(length(sha256)=64), mime_type TEXT NOT NULL,
  width INTEGER, height INTEGER, size_bytes INTEGER NOT NULL, data BLOB NOT NULL CHECK(length(data)=size_bytes)
) STRICT;
CREATE TABLE artists (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries,
  source_artist_id TEXT NOT NULL, name TEXT NOT NULL, sort_name TEXT,
  UNIQUE(library_id, source_artist_id)
) STRICT;
CREATE TABLE albums (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries,
  source_album_id TEXT NOT NULL, title TEXT NOT NULL, artist_id INTEGER REFERENCES artists,
  artwork_id INTEGER REFERENCES artwork, is_compilation INTEGER, UNIQUE(library_id, source_album_id)
) STRICT;
CREATE TABLE genres (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries,
  source_genre_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(library_id, source_genre_id)
) STRICT;
CREATE TABLE musical_keys (
  id INTEGER PRIMARY KEY, source_name TEXT NOT NULL UNIQUE, canonical_name TEXT,
  pitch_class INTEGER CHECK(pitch_class BETWEEN 0 AND 11), mode TEXT CHECK(mode IN ('major','minor')),
  camelot_number INTEGER CHECK(camelot_number BETWEEN 1 AND 12), camelot_letter TEXT CHECK(camelot_letter IN ('A','B'))
) STRICT;
CREATE TABLE tracks (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries,
  source_track_id TEXT NOT NULL, master_song_id TEXT NOT NULL, source_uuid TEXT,
  title TEXT, subtitle TEXT, album_id INTEGER REFERENCES albums, genre_id INTEGER REFERENCES genres,
  musical_key_id INTEGER REFERENCES musical_keys, artwork_id INTEGER REFERENCES artwork,
  duration_ms INTEGER CHECK(duration_ms>0), bpm_x100 INTEGER CHECK(bpm_x100>0),
  release_year INTEGER, release_date TEXT, track_number INTEGER, disc_number INTEGER, label TEXT,
  isrc TEXT, rating INTEGER, color TEXT, comment TEXT, play_count INTEGER, added_at TEXT,
  source_updated_at TEXT, is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  last_import_id INTEGER NOT NULL REFERENCES import_runs,
  UNIQUE(library_id, master_song_id), UNIQUE(library_id, source_track_id)
) STRICT;
CREATE TABLE track_artists (
  track_id INTEGER NOT NULL REFERENCES tracks, artist_id INTEGER NOT NULL REFERENCES artists,
  role TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(track_id, role, position)
) STRICT;
CREATE TABLE audio_properties (
  track_id INTEGER PRIMARY KEY REFERENCES tracks, file_name TEXT, file_path TEXT, file_type INTEGER,
  file_size_bytes INTEGER, bitrate_kbps INTEGER, bit_depth INTEGER, sample_rate_hz INTEGER,
  gain_high INTEGER, gain_low INTEGER, peak_high INTEGER, peak_low INTEGER, service_id TEXT,
  analysis_path TEXT, image_path TEXT
) STRICT;

CREATE TABLE source_files (
  id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks, import_id INTEGER NOT NULL REFERENCES import_runs,
  file_type TEXT NOT NULL, relative_path TEXT NOT NULL, expected_size INTEGER, actual_size INTEGER,
  expected_hash TEXT, expected_hash_algorithm TEXT, actual_source_hash TEXT, sha256 TEXT, modified_at TEXT,
  parser_version TEXT, status TEXT NOT NULL, pqt2_data BLOB
) STRICT;
CREATE TABLE beatgrids (
  track_id INTEGER PRIMARY KEY REFERENCES tracks, beat_count INTEGER NOT NULL CHECK(beat_count>0),
  first_beat_ms INTEGER, last_beat_ms INTEGER, min_bpm_x100 INTEGER, max_bpm_x100 INTEGER,
  encoding TEXT NOT NULL, data BLOB NOT NULL, source_file_id INTEGER NOT NULL REFERENCES source_files
) STRICT;
CREATE TABLE song_structures (
  track_id INTEGER PRIMARY KEY REFERENCES tracks, mood TEXT, lighting_bank TEXT, phrase_count INTEGER NOT NULL,
  end_beat INTEGER NOT NULL, phrase_sha256 TEXT NOT NULL, source_file_id INTEGER NOT NULL REFERENCES source_files
) STRICT;
CREATE TABLE phrases (
  track_id INTEGER NOT NULL REFERENCES song_structures, position INTEGER NOT NULL,
  kind TEXT NOT NULL, start_beat INTEGER NOT NULL CHECK(start_beat>0),
  end_beat_exclusive INTEGER NOT NULL CHECK(end_beat_exclusive>start_beat), source_kind INTEGER,
  PRIMARY KEY(track_id, position)
) STRICT;
CREATE TABLE waveforms (
  track_id INTEGER NOT NULL REFERENCES tracks, type TEXT NOT NULL, sample_count INTEGER NOT NULL,
  samples_per_second INTEGER, bytes_per_sample INTEGER NOT NULL, encoding TEXT NOT NULL,
  data BLOB NOT NULL CHECK(length(data)=sample_count*bytes_per_sample),
  source_file_id INTEGER NOT NULL REFERENCES source_files, PRIMARY KEY(track_id, type)
) STRICT;
CREATE TABLE cue_points (
  id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks, source_cue_id TEXT NOT NULL,
  kind INTEGER NOT NULL, in_ms INTEGER NOT NULL, out_ms INTEGER, color INTEGER, color_index INTEGER,
  comment TEXT, beat_loop_size INTEGER, active_loop INTEGER, UNIQUE(track_id, source_cue_id)
) STRICT;

CREATE TABLE playlists (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries, source_playlist_id TEXT NOT NULL,
  parent_id INTEGER REFERENCES playlists, name TEXT, position INTEGER, type TEXT, smart_list TEXT,
  UNIQUE(library_id, source_playlist_id)
) STRICT;
CREATE TABLE playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES playlists, track_id INTEGER NOT NULL REFERENCES tracks,
  position INTEGER NOT NULL, PRIMARY KEY(playlist_id, position)
) STRICT;
CREATE TABLE histories (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries, source_history_id TEXT NOT NULL,
  parent_id INTEGER REFERENCES histories, name TEXT, created_at TEXT, UNIQUE(library_id, source_history_id)
) STRICT;
CREATE TABLE history_tracks (
  history_id INTEGER NOT NULL REFERENCES histories, track_id INTEGER NOT NULL REFERENCES tracks,
  position INTEGER NOT NULL, PRIMARY KEY(history_id, position)
) STRICT;
CREATE TABLE tags (
  id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries, source_tag_id TEXT NOT NULL,
  parent_id INTEGER REFERENCES tags, name TEXT, position INTEGER, UNIQUE(library_id, source_tag_id)
) STRICT;
CREATE TABLE track_tags (
  track_id INTEGER NOT NULL REFERENCES tracks, tag_id INTEGER NOT NULL REFERENCES tags,
  PRIMARY KEY(track_id, tag_id)
) STRICT;
CREATE TABLE validation_issues (
  id INTEGER PRIMARY KEY, import_id INTEGER NOT NULL REFERENCES import_runs, track_id INTEGER REFERENCES tracks,
  source_file_id INTEGER REFERENCES source_files, component TEXT NOT NULL, code TEXT NOT NULL,
  severity TEXT NOT NULL, details TEXT, detected_at TEXT NOT NULL, resolved_at TEXT
) STRICT;

CREATE INDEX tracks_uuid ON tracks(source_uuid);
CREATE INDEX tracks_title ON tracks(title);
CREATE INDEX tracks_tempo ON tracks(bpm_x100);
CREATE INDEX tracks_harmonic ON tracks(musical_key_id, bpm_x100);
CREATE INDEX tracks_genre ON tracks(genre_id);
CREATE INDEX artist_tracks ON track_artists(artist_id, track_id);
CREATE INDEX phrase_beat ON phrases(track_id, start_beat);
CREATE INDEX cue_time ON cue_points(track_id, in_ms);
CREATE INDEX track_files ON source_files(track_id, file_type);
CREATE INDEX track_issues ON validation_issues(track_id, resolved_at);

CREATE VIEW v_library_tracks AS
SELECT t.*, a.name AS artist, b.title AS album, g.name AS genre, k.source_name AS musical_key
FROM tracks t LEFT JOIN track_artists ta ON ta.track_id=t.id AND ta.role='artist' AND ta.position=1
LEFT JOIN artists a ON a.id=ta.artist_id LEFT JOIN albums b ON b.id=t.album_id
LEFT JOIN genres g ON g.id=t.genre_id LEFT JOIN musical_keys k ON k.id=t.musical_key_id
WHERE t.is_active=1;

CREATE VIEW v_track_analysis AS
SELECT t.id AS track_id, b.beat_count, s.phrase_count,
  (SELECT count(*) FROM waveforms w WHERE w.track_id=t.id) AS waveform_count,
  (SELECT count(*) FROM cue_points c WHERE c.track_id=t.id) AS cue_count
FROM tracks t LEFT JOIN beatgrids b ON b.track_id=t.id LEFT JOIN song_structures s ON s.track_id=t.id;

CREATE VIEW v_harmonic_mixing AS
SELECT t.id AS track_id, t.bpm_x100, k.source_name, k.canonical_name,
  k.camelot_number || k.camelot_letter AS camelot
FROM tracks t LEFT JOIN musical_keys k ON k.id=t.musical_key_id WHERE t.is_active=1;

CREATE VIEW v_track_quality AS
SELECT t.id AS track_id, count(i.id) AS open_issues, group_concat(i.code) AS codes
FROM tracks t LEFT JOIN validation_issues i ON i.track_id=t.id AND i.resolved_at IS NULL GROUP BY t.id;

CREATE VIEW v_library_statistics AS
SELECT library_id, count(*) AS tracks_total, sum(is_active) AS active_tracks,
  sum(CASE WHEN is_active=1 THEN duration_ms END) AS active_duration_ms
FROM tracks GROUP BY library_id;
