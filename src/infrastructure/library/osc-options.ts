import type { DatabaseSync } from 'node:sqlite';
import type { LibraryOption } from '../../domain/osc-identification';

// Use only the observed artist. A suggested artist would hide competing versions.
export function libraryOptions(db: DatabaseSync, title: string, artist: string | null,
  titleCollation: 'BINARY' | 'NOCASE' = 'BINARY') {
  return db.prepare(`SELECT id,artist,album,bpm_x100,duration_ms,musical_key FROM v_library_tracks
    WHERE title=? COLLATE ${titleCollation} AND (? IS NULL OR artist=? COLLATE BINARY) ORDER BY id`).all(title, artist, artist) as unknown as LibraryOption[];
}
