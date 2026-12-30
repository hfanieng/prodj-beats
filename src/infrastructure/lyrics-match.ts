import type { IncomingMessage, ServerResponse } from 'node:http';
import { matchLrc, type LrcMatchStatus, type TrackIdentity } from '../domain/lrc-match';
import type { DjayOscEventSource } from './djay-osc-source';
import { matchLocalSylt, readLocalLrc } from './local-lrc';
import { matchCachedLyrics } from './lyrics-sqlite';
import { readOscTrackQuery } from './osc-track-query';

type OscTrack = ReturnType<DjayOscEventSource['trackFor']>;
type FindLibraryArtist = (title: string, durationMs: number) => string | undefined;
type ReadEmbeddedLyrics = (track: TrackIdentity) => ReturnType<typeof matchLocalSylt>;
type ReadCachedLyrics = (track: TrackIdentity) => ReturnType<typeof matchCachedLyrics>;

export function matchPlaybackCachedLyrics(path: string, track: TrackIdentity,
  findLinkedTrack?: (track: TrackIdentity) => TrackIdentity | undefined) {
  const cached = matchCachedLyrics(path, track);
  if (cached.status !== 'not-found' || !findLinkedTrack) return cached;
  const linked = findLinkedTrack(track);
  return linked ? matchCachedLyrics(path, linked, true) : cached;
}

function lyricsIdentity(track: OscTrack, findArtist?: FindLibraryArtist) {
  const title = track?.title?.trim();
  if (!title || !track) return;
  const oscArtist = track.artist?.trim();
  if (oscArtist) return { track: { ...track, artist: oscArtist } };
  if (!track.duration || !findArtist) return;
  try {
    const libraryArtist = findArtist(title, track.duration);
    if (libraryArtist) return { track: { ...track, artist: libraryArtist }, libraryArtist };
  } catch { /* A missing library must not interrupt lyrics from OSC metadata. */ }
}

export async function resolveLocalLyrics(trackFor: () => ReturnType<DjayOscEventSource['trackFor']>,
  readDirectory: () => ReturnType<typeof readLocalLrc>, findArtist?: FindLibraryArtist,
  readEmbedded?: ReadEmbeddedLyrics, readCached?: ReadCachedLyrics): Promise<LrcMatchStatus> {
  const initialTrack = trackFor();
  const initialIdentity = lyricsIdentity(initialTrack, findArtist);
  if (!initialIdentity) {
    return { status: initialTrack?.title?.trim() && initialTrack.duration ? 'artist-unresolved' : 'waiting' };
  }
  const cached = readCached?.(initialIdentity.track);
  const initialContext = initialIdentity.libraryArtist ? { libraryArtist: initialIdentity.libraryArtist } : {};
  if (cached?.status === 'matched') {
    return { status: 'matched', source: 'sqlite', format: cached.file.format, lines: [...cached.file.lines], ...initialContext };
  }
  if (cached?.status === 'ambiguous') return { status: 'ambiguous', ...initialContext };

  const directory = await readDirectory();
  const track = trackFor();
  const identity = track === initialTrack ? initialIdentity : lyricsIdentity(track, findArtist);
  if (!identity) return { status: 'waiting' };
  const context = identity.libraryArtist ? { libraryArtist: identity.libraryArtist } : {};
  if (directory.status === 'ready') {
    const matched = matchLrc(identity.track, directory.files.filter(file => file.status === 'ready'));
    if (matched.status === 'matched') return { status: 'matched', lines: [...matched.file.lines], ...context };
    if (matched.status === 'ambiguous') return { ...matched, ...context };
  }
  if (readEmbedded) {
    const embedded = await readEmbedded(identity.track).catch(() => undefined);
    const current = trackFor();
    if (!track || !current || current.title !== track.title || current.artist !== track.artist ||
      current.album !== track.album || current.duration !== track.duration) return { status: 'waiting' };
    if (embedded?.status === 'matched') return { status: 'matched', source: 'sylt', lines: [...embedded.file.lines], ...context };
    if (embedded?.status === 'ambiguous') return { ...embedded, ...context };
  }
  return { status: directory.status === 'ready' ? 'not-found' : directory.status, ...context };
}

export async function handleLyricsMatch(request: IncomingMessage, response: ServerResponse,
  source: DjayOscEventSource, readDirectory: () => ReturnType<typeof readLocalLrc>, findArtist?: FindLibraryArtist,
  readEmbedded?: ReadEmbeddedLyrics, readCached?: ReadCachedLyrics) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    response.writeHead(405).end();
    return;
  }
  const lookup = readOscTrackQuery(request.url);
  if (!lookup.success) {
    response.writeHead(400).end();
    return;
  }
  const { player, trackId } = lookup.data;
  const result = await resolveLocalLyrics(() => source.trackFor(player, trackId), readDirectory, findArtist, readEmbedded, readCached);
  if (response.destroyed) return;
  response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
}
