import { z } from 'zod';
import type { LrcParseResult } from './lrc';

type ParsedLrc = Extract<LrcParseResult, { status: 'ready' }>;
export interface TrackIdentity {
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  duration?: number | null;
}

export const lrcDurationToleranceMs = 1000;
export const linkedLrcDurationToleranceMs = 2000;
export const normalizeLyricsField = (value: string | null | undefined) =>
  value?.normalize('NFC').trim().replace(/[‘’]/gu, "'").replace(/\s+/gu, ' ').toLowerCase() || '';

function selectedLrc<T>(candidates: readonly T[]) {
  if (candidates.length > 1) return { status: 'ambiguous' } as const;
  const [file] = candidates;
  return file ? { status: 'matched', file } as const : { status: 'not-found' } as const;
}

export function matchLrc<T extends ParsedLrc>(track: TrackIdentity, files: readonly T[]) {
  const title = normalizeLyricsField(track.title);
  const artist = normalizeLyricsField(track.artist);
  if (!title || !artist) return { status: 'waiting' } as const;
  const album = normalizeLyricsField(track.album);
  return selectedLrc(files.filter(({ metadata }) => {
    if (normalizeLyricsField(metadata.title) !== title || normalizeLyricsField(metadata.artist) !== artist) return false;
    const candidateAlbum = normalizeLyricsField(metadata.album);
    if (album && candidateAlbum && album !== candidateAlbum) return false;
    return !track.duration || !metadata.durationMs || Math.abs(track.duration - metadata.durationMs) <= lrcDurationToleranceMs;
  }));
}

/** Match metadata variants only for a Library track with an explicit LRCLIB link. */
export function matchLinkedLrc<T extends ParsedLrc>(track: TrackIdentity, files: readonly T[]) {
  const strict = matchLrc(track, files);
  if (strict.status !== 'not-found') return strict;
  const artist = normalizeLyricsField(track.artist);
  const duration = track.duration;
  const compact = (value: string | null | undefined) => normalizeLyricsField(value).replace(/[^\p{L}\p{N}&]+/gu, '');
  const album = compact(track.album);
  const title = compact(track.title);
  if (!artist || !title || !album || !duration) return strict;

  // Some records omit this suffix. The album must still identify the same release.
  const birthdaySuffix = 'birthdayrerecordings24';
  const baseTitle = title.endsWith(birthdaySuffix) ? title.slice(0, -birthdaySuffix.length) : title;
  return selectedLrc(files.filter(({ metadata }) => {
    const candidateTitle = compact(metadata.title);
    return (candidateTitle === title || candidateTitle === baseTitle)
      && normalizeLyricsField(metadata.artist) === artist && compact(metadata.album) === album
      && !!metadata.durationMs && Math.abs(duration - metadata.durationMs) <= linkedLrcDurationToleranceMs;
  }));
}

const matchContext = z.object({ libraryArtist: z.string().optional() });
export const lyricsFormatSchema = z.enum(['sylt', 'lrc']);
export type LyricsFormat = z.infer<typeof lyricsFormatSchema>;
export const lrcMatchStatusSchema = z.union([
  matchContext.extend({ status: z.literal('matched'), source: z.enum(['sylt', 'sqlite']).optional(), format: lyricsFormatSchema.optional(),
    lines: z.array(z.object({ timeMs: z.number().int(), text: z.string() })).min(1) }),
  matchContext.extend({ status: z.enum(['waiting', 'artist-unresolved', 'ambiguous', 'not-found', 'missing', 'unreadable']) })
]);
export type LrcMatchStatus = z.infer<typeof lrcMatchStatusSchema>;
