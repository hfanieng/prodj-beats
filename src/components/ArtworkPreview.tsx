import { useEffect, useMemo, useState } from 'preact/hooks';
import { observeSession, type SourceStatus } from '../application/event-source';
import { masterDeck, ProDjLinkSession } from '../application/session';
import { currentLrcText } from '../domain/lrc';
import { DjayOscBrowserSource } from '../infrastructure/event-sources';
import type { TrackArtwork } from '../infrastructure/library/playback';
import { useTrackLyrics } from './useTrackLyrics';

export default function ArtworkPreview() {
  const session = useMemo(() => new ProDjLinkSession(), []);
  const [snapshot, setSnapshot] = useState(() => session.snapshot());
  const [status, setStatus] = useState<SourceStatus>(import.meta.env.DEV ? 'connecting' : 'offline');
  const [lookup, setLookup] = useState<{ key: string; artwork: TrackArtwork | null }>();
  const [coverSize, setCoverSize] = useState<{ src: string; ratio: number }>();

  useEffect(() => {
    if (import.meta.env.DEV) return observeSession(new DjayOscBrowserSource(), session, setSnapshot, setStatus);
  }, [session]);

  const deck = status === 'live' ? masterDeck(snapshot) : undefined;
  const track = deck?.track;
  const lyrics = useTrackLyrics(track);
  const lyricText = lyrics?.status === 'matched' ? currentLrcText(lyrics.lines, deck?.positionMs ?? null) : null;
  const player = track?.source.player;
  const trackId = track?.source.id;
  const key = track?.title?.trim() && track.duration
    ? JSON.stringify([player, trackId, track.title, track.artist, track.album, track.duration])
    : null;

  useEffect(() => {
    if (!key || player === undefined || trackId === undefined) return;
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3000)]);
    void fetch(`/api/artwork/track?player=${player}&trackId=${trackId}`, { signal }).then(async response => {
      const artwork: TrackArtwork | null = response.ok ? await response.json() : null;
      if (!request.signal.aborted) setLookup({ key, artwork });
    }).catch(() => {
      if (!request.signal.aborted) setLookup({ key, artwork: null });
    });
    return () => request.abort();
  }, [key, player, trackId]);

  const artwork = lookup?.key === key ? lookup.artwork : undefined;
  const artist = artwork?.artist ?? track?.artist;
  const title = artwork?.title ?? track?.title;
  const album = artwork?.album ?? track?.album;
  const cover = artwork?.jpg ? `data:image/jpeg;base64,${artwork.jpg}` : null;
  const coverRatio = coverSize && coverSize.src === cover ? coverSize.ratio : 1;
  const waiting = status === 'connecting' ? 'Verbinde mit djay Pro OSC …' : 'Kein aktueller Track';

  return <section class="artwork-stage" aria-label="Aktueller Track">
    <div class="artwork-stage__cover">
      <div class="artwork-stage__image" style={{ '--artwork-ratio': coverRatio }}>
        {cover ? <img src={cover} alt="Albumcover" onLoad={({ currentTarget }) => {
          if (currentTarget.naturalHeight) {
            setCoverSize({ src: cover, ratio: currentTarget.naturalWidth / currentTarget.naturalHeight });
          }
        }} /> : <div class="artwork__fallback" role="status">
          {key && artwork === undefined ? 'Cover wird geladen …' : 'Kein Cover verfügbar'}
        </div>}
        <div class="artwork-stage__lyrics" aria-live="polite" aria-atomic="true"
          style={{ '--lyric-lines': lyricText?.split('\n').length ?? 1 }}>{lyricText}</div>
      </div>
    </div>
    <div class="artwork-stage__lower">
      <header class="artwork-stage__track">
        {artist && <p class="artwork-stage__artist">{artist}</p>}
        {title ? <h2>{title}</h2> : <p role="status">{waiting}</p>}
        {album && <p class="artwork-stage__album">{album}</p>}
      </header>
    </div>
  </section>;
}
