-- A first import builds a fresh database with one library and one import run.
INSERT INTO artists(library_id,source_artist_id,name)
SELECT 1,ref,name FROM (
  SELECT artist_id AS ref, artist AS name FROM src
  UNION SELECT remixer_id,remixer FROM src
  UNION SELECT original_artist_id,original_artist FROM src
  UNION SELECT composer_id,composer FROM src
  UNION SELECT album_artist_id,album_artist FROM src
  UNION SELECT 'lyricist:'||lyricist,lyricist FROM src
) WHERE ref IS NOT NULL AND length(trim(name))>0;

INSERT INTO albums(library_id,source_album_id,title,artist_id,is_compilation)
SELECT DISTINCT 1,s.album_id,s.album,a.id,s.compilation FROM src s
LEFT JOIN artists a ON a.source_artist_id=s.album_artist_id AND a.library_id=1
WHERE s.album_id IS NOT NULL AND length(trim(s.album))>0;
INSERT INTO genres(library_id,source_genre_id,name)
SELECT DISTINCT 1,genre_id,genre FROM src WHERE genre_id IS NOT NULL AND length(trim(genre))>0;

INSERT INTO tracks(library_id,source_track_id,master_song_id,source_uuid,title,subtitle,
  album_id,genre_id,musical_key_id,duration_ms,bpm_x100,release_year,release_date,
  track_number,disc_number,label,isrc,rating,color,comment,play_count,added_at,source_updated_at,last_import_id)
SELECT 1,s.source_id,s.song,s.uuid,s.title,s.subtitle,b.id,g.id,k.id,
  CASE WHEN seconds>0 THEN seconds*1000 END, CASE WHEN tempo>0 THEN tempo END,
  nullif(year,0),nullif(released,''),nullif(track_no,0),nullif(disc_no,0),s.label,nullif(s.isrc,''),
  s.rating,s.color,s.comment,s.plays,s.added,s.modified,1
FROM src s
LEFT JOIN albums b ON b.library_id=1 AND b.source_album_id=s.album_id
LEFT JOIN genres g ON g.library_id=1 AND g.source_genre_id=s.genre_id
LEFT JOIN musical_keys k ON k.source_name=s.key_name
ORDER BY s.source_id;

INSERT INTO track_artists(track_id,artist_id,role,position)
SELECT t.id,a.id,r.role,1 FROM (
  SELECT source_id,artist_id AS ref,'artist' AS role FROM src
  UNION ALL SELECT source_id,remixer_id,'remixer' FROM src
  UNION ALL SELECT source_id,original_artist_id,'original_artist' FROM src
  UNION ALL SELECT source_id,composer_id,'composer' FROM src
  UNION ALL SELECT source_id,'lyricist:'||lyricist,'lyricist' FROM src
) r JOIN tracks t ON t.library_id=1 AND t.source_track_id=r.source_id
JOIN artists a ON a.library_id=1 AND a.source_artist_id=r.ref;

INSERT INTO audio_properties(track_id,file_name,file_path,file_type,file_size_bytes,bitrate_kbps,
  bit_depth,sample_rate_hz,gain_high,gain_low,peak_high,peak_low,service_id,analysis_path,image_path)
SELECT t.id,s.filename,s.path,s.file_type,nullif(s.bytes,0),nullif(s.bitrate,0),nullif(s.depth,0),
  nullif(s.hz,0),s.gh,s.gl,s.ph,s.pl,nullif(s.service,'0'),s.analysis_path,s.image_path
FROM src s JOIN tracks t ON t.library_id=1 AND t.source_track_id=s.source_id;

INSERT INTO validation_issues(import_id,track_id,component,code,severity,detected_at)
SELECT 1,id,'metadata',code,'warning',datetime('now') FROM (
  SELECT id,'ARTIST_MISSING' AS code FROM v_library_tracks WHERE artist IS NULL
  UNION ALL SELECT id,'BPM_MISSING' FROM tracks WHERE bpm_x100 IS NULL
  UNION ALL SELECT track_id,'KEY_UNKNOWN' FROM v_harmonic_mixing WHERE camelot IS NULL
);
