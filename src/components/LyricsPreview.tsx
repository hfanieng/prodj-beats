import { useEffect, useMemo, useState } from 'preact/hooks';
import { observeSession, type SourceStatus } from '../application/event-source';
import { masterDeck, ProDjLinkSession } from '../application/session';
import { formatTime } from '../domain/playback-time';
import { currentLrcText } from '../domain/lrc';
import { lrcMatchStatusSchema, type LrcMatchStatus } from '../domain/lrc-match';
import { DjayOscBrowserSource } from '../infrastructure/event-sources';

const matchLabels = {
  waiting: 'Für die Lyrics-Zuordnung fehlen Titel oder weitere OSC-Trackdaten.',
  'artist-unresolved': 'Der Interpret fehlt in OSC und lässt sich aus dem lokalen rekordbox-Import nicht eindeutig ergänzen.',
  ambiguous: 'Mehrere lokale Lyrics passen zu diesem Track.',
  'not-found': 'Keine passenden lokalen Lyrics in LRC oder MP3 gefunden.',
  missing: 'Der lokale LRC-Ordner fehlt.',
  unreadable: 'Der lokale LRC-Ordner ist nicht lesbar.',
  failed: 'Die lokale Lyrics-Zuordnung konnte nicht geprüft werden.'
};

export default function LyricsPreview() {
  const session = useMemo(() => new ProDjLinkSession(), []);
  const [snapshot, setSnapshot] = useState(() => session.snapshot());
  const [status, setStatus] = useState<SourceStatus>(import.meta.env.DEV ? 'connecting' : 'offline');
  const [match, setMatch] = useState<{ key: string; result: LrcMatchStatus | { status: 'failed' } }>();

  useEffect(() => {
    if (import.meta.env.DEV) return observeSession(new DjayOscBrowserSource(), session, setSnapshot, setStatus);
  }, [session]);

  const deck = status === 'live' ? masterDeck(snapshot) : undefined;
  const track = deck?.track;
  const trackHeading = track?.title || (track ? 'Warte auf Trackdaten' : 'Kein aktueller Track');
  const player = track?.source.player;
  const trackId = track?.source.id;
  const key = track?.title?.trim() && (track.artist?.trim() || track.duration)
    ? JSON.stringify([player, trackId, track.title, track.artist, track.album, track.duration]) : null;

  useEffect(() => {
    if (!key || player === undefined || trackId === undefined) return;
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3000)]);
    void fetch(`/api/lyrics/match?player=${player}&trackId=${trackId}`, { signal }).then(async response => {
      if (!response.ok) throw new Error('LRC match unavailable');
      const result = lrcMatchStatusSchema.parse(await response.json());
      if (!request.signal.aborted) setMatch({ key, result });
    }).catch(() => {
      if (!request.signal.aborted) setMatch({ key, result: { status: 'failed' } });
    });
    return () => request.abort();
  }, [key, player, trackId]);

  const result = key && match?.key === key ? match.result : undefined;
  const libraryArtist = result && 'libraryArtist' in result ? result.libraryArtist : undefined;
  const artist = track?.artist?.trim() || libraryArtist;
  const positionMs = deck?.positionMs ?? null;
  const text = result?.status === 'matched' ? currentLrcText(result.lines, positionMs) : null;
  const notice = result?.status === 'matched'
    ? positionMs === null ? 'Warte auf die Wiedergabeposition.' : text === null ? 'Warte auf die erste Liedzeile.' : ''
    : result ? matchLabels[result.status] : key ? 'Suche lokale Lyrics …' : matchLabels.waiting;

  return <section class="deck-card lyrics-card" aria-labelledby="lyrics-track">
    <header class="deck-card__header">
      <div>
        <h2 id="lyrics-track">{trackHeading}</h2>
        {artist && <p>{artist}{libraryArtist && <small> · rekordbox</small>}</p>}
      </div>
      <p class="status" role="status">{status === 'live' ? 'djay Pro OSC live' : status === 'connecting'
        ? 'Verbinde mit djay Pro OSC …' : 'djay Pro OSC offline'}</p>
    </header>
    {deck && <dl class="facts">
      <div><dt>Deck</dt><dd>{deck.player}</dd></div>
      <div><dt>Trackposition</dt><dd>{formatTime(positionMs)}</dd></div>
      {result?.status === 'matched' && result.source && <div>
        <dt>Lyrics-Quelle</dt><dd>{result.source === 'sqlite'
          ? `SQLite · ${result.format === 'lrc' ? 'LRC' : 'SYLT'}` : 'MP3 · SYLT'}</dd>
      </div>}
    </dl>}
    {track && notice && <p class="lyrics-card__notice" role="status">{notice}</p>}
    {result?.status === 'matched' && <p class="lyrics-card__line" aria-live="polite" aria-atomic="true">{text}</p>}
  </section>;
}
