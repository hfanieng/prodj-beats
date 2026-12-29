import { z } from 'zod';
import type { LrcParseResult } from './lrc';

type ParsedLrc = Extract<LrcParseResult, { status: 'ready' }>;
interface TrackIdentity {
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  duration?: number | null;
}

const durationToleranceMs = 1000;
const normalize = (value: string | null | undefined) => value?.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase() || '';

export function matchLrc<T extends ParsedLrc>(track: TrackIdentity, files: readonly T[]) {
  const title = normalize(track.title);
  const artist = normalize(track.artist);
  if (!title || !artist) return { status: 'waiting' } as const;
  const album = normalize(track.album);
  const candidates = files.filter(({ metadata }) => {
    if (normalize(metadata.title) !== title || normalize(metadata.artist) !== artist) return false;
    const candidateAlbum = normalize(metadata.album);
    if (album && candidateAlbum && album !== candidateAlbum) return false;
    return !track.duration || !metadata.durationMs || Math.abs(track.duration - metadata.durationMs) <= durationToleranceMs;
  });
  if (candidates.length > 1) return { status: 'ambiguous' } as const;
  const [file] = candidates;
  return file ? { status: 'matched', file } as const : { status: 'not-found' } as const;
}

export const lrcMatchStatusSchema = z.union([
  z.object({ status: z.literal('matched'), lines: z.array(z.object({ timeMs: z.number().int(), text: z.string() })).min(1) }),
  z.object({ status: z.enum(['waiting', 'ambiguous', 'not-found', 'missing', 'unreadable']) })
]);
export type LrcMatchStatus = z.infer<typeof lrcMatchStatusSchema>;
