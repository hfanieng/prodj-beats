import { cacheLyrics } from './lyrics-sqlite';
import { getLrclibLrcById, matchLrclibLrc } from './lrclib';
import { matchLinkedLrc, type TrackIdentity } from '../domain/lrc-match';

type LibraryLyricsTrack = { title: string | null; artist: string | null; album: string | null; duration: number | null };

type ImportOptions = {
  cachePath: string;
  userAgent?: string;
  matchLyrics?: typeof matchLrclibLrc;
  cache?: typeof cacheLyrics;
};

type ImportByIdOptions = {
  cachePath: string;
  userAgent?: string;
  getLyricsById?: typeof getLrclibLrcById;
  cache?: typeof cacheLyrics;
  expectedTrack?: TrackIdentity;
  onJson?: (payload: unknown) => void;
};

export type SyncedLyricsImportSummary = {
  total: number;
  skipped: number;
  matched: number;
  changed: number;
  unchanged: number;
  ambiguous: number;
  notFound: number;
};

export type SyncedLyricsImportByIdResult =
  | {
    status: 'matched';
    id: number;
    changed: boolean;
    timestamps: number;
    track: { title: string; artist: string; album: string; durationMs: number };
  }
  | {
    status: 'not-found' | 'invalid-record' | 'mismatch';
    id: number;
    reason?: string;
  };

function normalize(value: string | null | undefined) {
  return value?.normalize('NFC').trim().replace(/\s+/gu, ' ') || '';
}

function canQuery(track: LibraryLyricsTrack) {
  return normalize(track.title) && normalize(track.artist)
    && Number.isSafeInteger(track.duration) && typeof track.duration === 'number' && track.duration > 0;
}

function uniqueTracks(tracks: Iterable<LibraryLyricsTrack>) {
  const deduplicated = new Map<string, { title: string; artist: string; album: string; durationMs: number }>();
  let skipped = 0;
  for (const track of tracks) {
    if (!canQuery(track)) {
      skipped++;
      continue;
    }
    const title = normalize(track.title);
    const artist = normalize(track.artist);
    const album = normalize(track.album);
    const durationMs = track.duration as number;
    const key = JSON.stringify([title.toLowerCase(), artist.toLowerCase(), album.toLowerCase(), durationMs]);
    deduplicated.set(key, { title, artist, album, durationMs });
  }
  return { tracks: [...deduplicated.values()], skipped };
}

export async function importSyncedLyrics(tracks: Iterable<LibraryLyricsTrack>, options: ImportOptions): Promise<SyncedLyricsImportSummary> {
  const cache = options.cache ?? cacheLyrics;
  const matchLyrics = options.matchLyrics ?? matchLrclibLrc;
  const { tracks: unique, skipped } = uniqueTracks(tracks);
  const summary: SyncedLyricsImportSummary = {
    total: unique.length,
    skipped,
    matched: 0,
    changed: 0,
    unchanged: 0,
    ambiguous: 0,
    notFound: 0
  };

  for (const track of unique) {
    const result = await matchLyrics({
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.durationMs
    }, { userAgent: options.userAgent });
    if (result.status === 'matched') {
      summary.matched++;
      const persisted = cache(options.cachePath, track, 'lrc', result.lines);
      if (persisted.changed) summary.changed++;
      else summary.unchanged++;
      continue;
    }
    if (result.status === 'ambiguous') summary.ambiguous++;
    else summary.notFound++;
  }
  return summary;
}

export async function importSyncedLyricsById(id: number, options: ImportByIdOptions): Promise<SyncedLyricsImportByIdResult> {
  const cache = options.cache ?? cacheLyrics;
  const getLyricsById = options.getLyricsById ?? getLrclibLrcById;
  const result = await getLyricsById(id, { userAgent: options.userAgent, onJson: options.onJson });
  if (result.status !== 'matched') {
    return { status: 'not-found', id };
  }
  if (!result.file.lines.some(line => line.text.trim())) return { status: 'not-found', id };
  if (result.id !== id || (options.expectedTrack && matchLinkedLrc(options.expectedTrack, [result.file], true).status !== 'matched')) {
    return { status: 'mismatch', id };
  }

  const title = normalize(result.file.metadata.title);
  const artist = normalize(result.file.metadata.artist);
  const album = normalize(result.file.metadata.album);
  const durationMs = result.file.metadata.durationMs;
  if (!title || !artist || !Number.isSafeInteger(durationMs) || !durationMs || durationMs <= 0) {
    return { status: 'invalid-record', id: result.id, reason: 'Missing required metadata (title, artist, durationMs)' };
  }

  // A verified Library import uses the same identity for saving and reading the local cache.
  const expected = options.expectedTrack;
  const track = expected ? {
    title: normalize(expected.title) || title,
    artist: normalize(expected.artist) || artist,
    album: normalize(expected.album) || album,
    durationMs: expected.duration || durationMs
  } : { title, artist, album, durationMs };
  const persisted = cache(options.cachePath, track, 'lrc', result.file.lines);
  return {
    status: 'matched',
    id: result.id,
    changed: persisted.changed,
    timestamps: persisted.timestamps,
    track
  };
}
