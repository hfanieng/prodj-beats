import { useEffect, useMemo, useState } from 'preact/hooks';
import { observeSession, type SourceStatus } from '../application/event-source';
import { masterDeck, ProDjLinkSession } from '../application/session';
import { DjayOscBrowserSource } from '../infrastructure/event-sources';
import type { TrackArtwork } from '../infrastructure/library/playback';

export default function ArtworkPreview() {
  const session = useMemo(() => new ProDjLinkSession(), []);
  const [snapshot, setSnapshot] = useState(() => session.snapshot());
  const [status, setStatus] = useState<SourceStatus>(import.meta.env.DEV ? 'connecting' : 'offline');
  const [lookup, setLookup] = useState<{ key: string; artwork: TrackArtwork | null }>();

  useEffect(() => {
    if (import.meta.env.DEV) return observeSession(new DjayOscBrowserSource(), session, setSnapshot, setStatus);
  }, [session]);

  const track = status === 'live' ? masterDeck(snapshot)?.track : undefined;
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
  const waiting = status === 'connecting' ? 'Verbinde mit djay Pro OSC …' : 'Kein aktueller Track';

  return <section class="artwork-stage" aria-label="Aktueller Track">
    <div class="artwork-stage__cover">
      {cover ? <img key={key} src={cover} alt="Albumcover" /> : <div class="artwork__fallback" role="status">
        {key && artwork === undefined ? 'Cover wird geladen …' : 'Kein Cover verfügbar'}
      </div>}
    </div>
    <div class="artwork-stage__lower">
      <header class="artwork-stage__track">
        {artist && <p class="artwork-stage__artist">{artist}</p>}
        {title ? <h2>{title}</h2> : <p role="status">{waiting}</p>}
        {album && <p class="artwork-stage__album">{album}</p>}
      </header>
      <div class="artwork-stage__lyrics" />
    </div>
  </section>;
}
