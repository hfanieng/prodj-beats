import { useEffect, useMemo, useState } from 'preact/hooks';
import { observeSession, type SourceStatus } from '../application/event-source';
import { masterDeck, ProDjLinkSession } from '../application/session';
import type { DeckState } from '../domain/deck';
import { currentLrcText } from '../domain/lrc';
import { DjayOscBrowserSource } from '../infrastructure/event-sources';
import { artworkTrackKey, type ArtworkUpdate } from '../infrastructure/artwork-stream';

export default function ArtworkPreview() {
  const session = useMemo(() => new ProDjLinkSession(), []);
  const [snapshot, setSnapshot] = useState(() => session.snapshot());
  const [status, setStatus] = useState<SourceStatus>(import.meta.env.DEV ? 'connecting' : 'offline');
  const [assets, setAssets] = useState<Record<number, ArtworkUpdate>>({});

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const source = new DjayOscBrowserSource(update => setAssets(previous => {
      const current = previous[update.player];
      return { ...previous, [update.player]: current?.key === update.key ? { ...current, ...update } : update };
    }));
    return observeSession(source, session, setSnapshot, next => {
      if (next !== 'live') setAssets({});
      setStatus(next);
    });
  }, [session]);

  const activeDeck = status === 'live' ? masterDeck(snapshot) : undefined;
  const readyDecks = status === 'live' ? snapshot.decks.filter(deck => deck.device?.active && deck.track?.title?.trim()) : [];
  return <>
    {readyDecks.map(deck => <ArtworkDeck key={deck.player} deck={deck} assets={assets[deck.player]}
      active={deck.player === activeDeck?.player} />)}
    {!activeDeck?.track?.title?.trim() && <ArtworkDeck active waiting={status === 'connecting'
      ? 'Verbinde mit djay Pro OSC …' : activeDeck ? 'Warte auf OSC-Trackdaten …' : 'Kein aktueller Track'} />}
  </>;
}

function ArtworkDeck({ deck, assets, active, waiting }: {
  deck?: DeckState;
  assets?: ArtworkUpdate;
  active: boolean;
  waiting?: string;
}) {
  const [coverSize, setCoverSize] = useState<{ src: string; ratio: number }>();
  const track = deck?.track;
  const key = artworkTrackKey(track);
  const currentAssets = assets?.key === key ? assets : undefined;
  const lyrics = currentAssets?.lyrics;
  const lyricText = active && lyrics?.status === 'matched' ? currentLrcText(lyrics.lines, deck?.positionMs ?? null) : null;
  const artwork = currentAssets?.cover;
  const artist = artwork?.artist ?? track?.artist;
  const title = artwork?.title ?? track?.title;
  const album = artwork?.album ?? track?.album;
  const cover = artwork?.jpg ? `data:image/jpeg;base64,${artwork.jpg}` : null;
  const coverRatio = coverSize && coverSize.src === cover ? coverSize.ratio : 1;
  return <section class="artwork-stage" aria-label="Aktueller Track" hidden={!active}>
    <header class="artwork-stage__track">
      {artist && <p class="artwork-stage__artist">{artist}</p>}
      {title ? <h2>{title}</h2> : <p role="status">{waiting}</p>}
      {album && <p class="artwork-stage__album">{album}</p>}
    </header>
    <div class="artwork-stage__cover">
      <div class="artwork-stage__image" style={{ '--artwork-ratio': coverRatio }}>
        {cover ? <img src={cover} alt="Albumcover" onLoad={({ currentTarget }) => {
          if (currentTarget.naturalHeight) {
            setCoverSize({ src: cover, ratio: currentTarget.naturalWidth / currentTarget.naturalHeight });
          }
        }} /> : <div class="artwork__fallback" role="status">
          {key && artwork === undefined ? 'Cover wird geladen …' : 'Kein Cover verfügbar'}
        </div>}
      </div>
    </div>
    <p class="artwork-stage__lyrics" aria-live="polite" aria-atomic="true">{lyricText}</p>
  </section>;
}
