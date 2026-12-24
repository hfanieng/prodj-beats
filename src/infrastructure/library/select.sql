SELECT CAST(c.MasterDBID AS TEXT) AS library, CAST(c.MasterSongID AS TEXT) AS song,
  CAST(c.ID AS TEXT) AS source_id, c.UUID AS uuid, c.Title AS title, c.Subtitle AS subtitle,
  c.Length AS seconds, c.BPM AS tempo, c.ReleaseYear AS year, c.ReleaseDate AS released,
  c.TrackNo AS track_no, c.DiscNo AS disc_no, l.Name AS label, c.ISRC AS isrc,
  c.Rating AS rating, NULLIF(CAST(c.ColorID AS TEXT),'0') AS color, c.Commnt AS comment,
  c.DJPlayCount AS plays, c.StockDate AS added, c.updated_at AS modified,
  c.FileNameL AS filename, c.FolderPath AS path, c.FileType AS file_type, c.FileSize AS bytes,
  c.BitRate AS bitrate, c.BitDepth AS depth, c.SampleRate AS hz, c.ServiceID AS service,
  c.AnalysisDataPath AS analysis_path, c.ImagePath AS image_path,
  m.GainHigh AS gh, m.GainLow AS gl, m.PeakHigh AS ph, m.PeakLow AS pl,
  a.ID AS artist_id, a.Name AS artist, r.ID AS remixer_id, r.Name AS remixer,
  o.ID AS original_artist_id, o.Name AS original_artist, p.ID AS composer_id, p.Name AS composer,
  c.Lyricist AS lyricist, b.ID AS album_id, b.Name AS album, b.Compilation AS compilation,
  aa.ID AS album_artist_id, aa.Name AS album_artist, g.ID AS genre_id, g.Name AS genre,
  k.ScaleName AS key_name, (SELECT DBVersion FROM djmdProperty LIMIT 1) AS db_version
FROM djmdContent c
LEFT JOIN djmdArtist a ON a.ID=c.ArtistID AND a.rb_local_deleted=0
LEFT JOIN djmdArtist r ON r.ID=c.RemixerID AND r.rb_local_deleted=0
LEFT JOIN djmdArtist o ON o.ID=c.OrgArtistID AND o.rb_local_deleted=0
LEFT JOIN djmdArtist p ON p.ID=c.ComposerID AND p.rb_local_deleted=0
LEFT JOIN djmdAlbum b ON b.ID=c.AlbumID AND b.rb_local_deleted=0
LEFT JOIN djmdArtist aa ON aa.ID=b.AlbumArtistID AND aa.rb_local_deleted=0
LEFT JOIN djmdGenre g ON g.ID=c.GenreID AND g.rb_local_deleted=0
LEFT JOIN djmdKey k ON k.ID=c.KeyID AND k.rb_local_deleted=0
LEFT JOIN djmdLabel l ON l.ID=c.LabelID AND l.rb_local_deleted=0
LEFT JOIN djmdMixerParam m ON m.ContentID=c.ID AND m.rb_local_deleted=0
WHERE c.rb_local_deleted=0 ORDER BY c.ID
