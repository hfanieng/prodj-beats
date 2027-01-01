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

const compactLyricsField = (value: string | null | undefined) =>
  normalizeLyricsField(value).replace(/[^\p{L}\p{N}&]+/gu, '');

function linkedRelease(value: string | null | undefined) {
  const album = normalizeLyricsField(value);
  const disc = album.match(/(?:^|[^\p{L}\p{N}])(?:cd|dis[ck])\s*(\d+)\]?\)?$/u);
  return {
    name: compactLyricsField((disc ? album.slice(0, disc.index) : album)
      .replace(/\s*\[\d{4}\]$/u, '').replace(/\s*\(special edition\)$/u, '')),
    disc: disc ? Number(disc[1]) : null
  };
}

const creditSeparator = /\s*(?:\b(?:feat(?:uring)?|ft)\.?\s+|[&,])\s*/u;

function compatibleCredits(left: readonly string[], right: readonly string[]) {
  return !left.length || !right.length ||
    (left.length === right.length && left.every(credit => right.includes(credit)));
}

function linkedProviderArtistMatches(expected: string, received: string) {
  const [main, ...guests] = expected.split(creditSeparator).map(compactLyricsField);
  const [providerMain, ...providerGuests] = received.split(creditSeparator).map(compactLyricsField);
  return Boolean(main && main === providerMain && compatibleCredits(guests, providerGuests));
}

function providerTitle(value: string | null | undefined) {
  const credits: string[] = [];
  const withoutCredits = normalizeLyricsField(value).replace(
    /[\[(](?:feat(?:uring)?|ft)\.?\s+([^\])]+)[\])]/gu,
    (_tag, names: string) => {
      credits.push(...names.split(creditSeparator).map(compactLyricsField));
      return '';
    }
  );
  const remaster = /\s*(?:[\[(]|\s[-–—]\s)(?:(\d{4})\s+)?remaster(?:ed)?[\])]?\s*$/u.exec(withoutCredits);
  return { title: compactLyricsField(remaster ? withoutCredits.slice(0, remaster.index) : withoutCredits),
    credits, remasterYear: remaster?.[1] };
}

function linkedProviderTitleMatches(track: string | null | undefined, candidate: string | null | undefined) {
  const expected = providerTitle(track);
  const received = providerTitle(candidate);
  return expected.title === received.title && compatibleCredits(expected.credits, received.credits) &&
    (!expected.remasterYear || !received.remasterYear || expected.remasterYear === received.remasterYear);
}

function withoutArtistPrefix(album: string | null | undefined, artist: string) {
  const value = normalizeLyricsField(album);
  const prefixes = [artist, artist.split(creditSeparator)[0]];
  for (const prefix of prefixes) {
    if (!prefix || !value.startsWith(prefix)) continue;
    const release = /^\s+[-‐–—:]\s*(.+)$/u.exec(value.slice(prefix.length));
    if (release) return release[1];
  }
  return value;
}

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
export function matchLinkedLrc<T extends ParsedLrc>(track: TrackIdentity, files: readonly T[], verifiedProvider = false) {
  const strict = matchLrc(track, files);
  if (strict.status !== 'not-found') return strict;
  const artist = normalizeLyricsField(track.artist);
  const duration = track.duration;
  const album = linkedRelease(track.album);
  const title = compactLyricsField(track.title);
  if (!artist || !title || !album.name || !duration) return strict;

  // Some records omit this suffix. The album must still identify the same release.
  const birthdaySuffix = 'birthdayrerecordings24';
  const baseTitle = title.endsWith(birthdaySuffix) ? title.slice(0, -birthdaySuffix.length) : title;
  return selectedLrc(files.filter(({ metadata }) => {
    const candidateTitle = compactLyricsField(metadata.title);
    const candidateArtist = normalizeLyricsField(metadata.artist);
    const release = linkedRelease(verifiedProvider ? withoutArtistPrefix(metadata.album, candidateArtist) : metadata.album);
    const sameArtist = candidateArtist === artist ||
      (verifiedProvider && linkedProviderArtistMatches(artist, candidateArtist));
    return (candidateTitle === title || candidateTitle === baseTitle ||
        (verifiedProvider && linkedProviderTitleMatches(track.title, metadata.title)))
      && sameArtist && release.name === album.name
      && (album.disc === null || release.disc === null || album.disc === release.disc)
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
