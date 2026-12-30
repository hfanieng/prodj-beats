import { useEffect, useState } from 'preact/hooks';
import { formatTime } from '../domain/playback-time';
import type { CatalogDetailResponse } from '../infrastructure/library/catalog';
import type { OscLibraryPlayback } from '../infrastructure/osc-comparison';

export default function LibraryDetail({ kind, label }: { kind: 'lyrics' | 'lighting'; label: string }) {
  const [detail, setDetail] = useState<CatalogDetailResponse>();
  const [status, setStatus] = useState('Trackdaten werden geladen …');
  useEffect(() => {
    const track = new URLSearchParams(location.search).get('track');
    if (!track || !/^[1-9]\d*$/.test(track)) {
      setStatus('Wähle einen Track in der Library aus.');
      return;
    }
    const request = new AbortController();
    const query = new URLSearchParams({ detail: kind, track });
    void fetch(`/api/library?${query}`, { signal: request.signal }).then(async response => {
      if (response.status === 404) {
        setStatus(`Für diesen Track sind keine ${label}-Daten verfügbar.`);
        return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json() as Partial<CatalogDetailResponse> | null;
      if (!result?.track || !result.data) throw new Error();
      if (!request.signal.aborted) setDetail(result as CatalogDetailResponse);
    }).catch(() => {
      if (!request.signal.aborted) setStatus('Der lokale Library-Import ist nicht verfügbar.');
    });
    return () => request.abort();
  }, [kind, label]);

  if (!detail) return <section><h1>{label}</h1><p role="status">{status}</p></section>;
  const { track, data } = detail;
  return <section aria-label={label}>
    <h1>{track.title || 'Unbekannter Titel'}</h1>
    <p>{[track.artist, track.album].filter(Boolean).join(' · ')}</p>
    {'lines' in data ? <>
      <h2>Lyrics</h2>
      <p>{data.source}</p>
      <ol aria-label="Synchronisierte Lyrics">
        {data.lines.map(({ timeMs, text }, index) => <li key={index}>
          <time>{formatTime(Math.max(0, timeMs))}.{String(Math.max(0, timeMs) % 1000).padStart(3, '0')}</time>
          <span>{text}</span>
        </li>)}
      </ol>
    </> : <div class="library-lighting-columns">
      <section aria-labelledby="library-rekordbox-heading">
        <h2 id="library-rekordbox-heading">rekordbox</h2>
        <dl>
          <dt>BPM</dt><dd>{track.bpm ?? '–'}</dd>
          <dt>Tonart</dt><dd>{track.key ?? '–'}</dd>
          <dt>Beats</dt><dd>{data.beatgrid ? `${data.beatgrid.beats} im Beatgrid` : '–'}</dd>
          <dt>Phrasen</dt><dd>{data.structure?.phraseCount ?? '–'}</dd>
          <dt>Dauer</dt><dd>{formatTime(track.durationMs)}</dd>
          <dt>Erster Beat</dt><dd>{data.beatgrid?.firstMs == null ? '–' : `${data.beatgrid.firstMs} ms`}</dd>
          <dt>Letzter Beat</dt><dd>{data.beatgrid?.lastMs == null ? '–' : `${data.beatgrid.lastMs} ms`}</dd>
          <dt>Mood</dt><dd>{data.structure?.mood ?? '–'}</dd>
          <dt>Lighting-Bank aus PSSI</dt><dd>{data.structure?.bank ?? '–'}</dd>
          <dt>Verknüpfte Lighting-Bank</dt><dd>{data.assignment?.bank ?? '–'}</dd>
          <dt>Makro-ID</dt><dd>{data.assignment?.macroPatternId ?? '–'}</dd>
          <dt>Waveforms</dt><dd>{data.waveforms.map(wave =>
            `${wave.type} (${wave.samples} Samples${wave.sampleRate == null ? '' : `, ${wave.sampleRate}/s`})`).join(' · ') || '–'}</dd>
        </dl>
        {data.phrases.length > 0 && <section>
          <h3>Phrasenpositionen</h3>
          <ol aria-label="Phrasen nach Beatposition">
            {data.phrases.map(phrase => <li key={phrase.startBeat}>
                <span>{phrase.startBeat}–{Number(phrase.endBeatExclusive) - 1}</span>
                <span>{phrase.kind}{typeof phrase.startMs === 'number' && <> · <time>{trackTime(phrase.startMs)}</time></>}</span>
            </li>)}
          </ol>
        </section>}
      </section>
      <section aria-labelledby="library-osc-heading">
        <h2 id="library-osc-heading">djay Pro OSC</h2>
        {detail.oscPlayback?.status === 'ready'
          ? <OscPlaybackDetails playback={detail.oscPlayback} />
          : <p>{oscObservationStatus(detail.oscObservations, detail.oscPlayback)}</p>}
      </section>
    </div>}
  </section>;
}

function oscObservationStatus(observations: CatalogDetailResponse['oscObservations'], playback?: OscLibraryPlayback) {
  if (!observations) return 'Die OSC-Historie ist derzeit nicht verfügbar.';
  if (!observations.length) return 'Für diesen Track liegen keine bestätigten OSC-Beobachtungen vor.';
  if (playback?.status === 'unavailable') return 'Die zugeordnete OSC-Wiedergabe konnte nicht ausgewertet werden.';
  if (playback?.status === 'metadata-only') return 'Nur Track-Metadaten vorhanden. Es ist keine abgeschlossene OSC-Wiedergabe gespeichert.';
  return `Bestätigte OSC-Beobachtungen: ${observations.length}. Details zur Wiedergabe sind derzeit nicht verfügbar.`;
}

const dateTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'medium' });
const decimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const trackTime = (ms: number) => `${formatTime(ms)}.${String(ms % 1000).padStart(3, '0')}`;

function OscPlaybackDetails({ playback }: { playback: Extract<OscLibraryPlayback, { status: 'ready' }> }) {
  const { passages } = playback;
  const beats = passages.reduce((sum, passage) => sum + passage.beatCount, 0);
  const sections = passages.reduce((sum, passage) => sum + passage.sections.filter(section => section.kind !== null).length, 0);
  const coverage = {
    complete: 'Vollständiger Durchlauf',
    partial: 'Teilausschnitt · vollständiger Durchlauf fehlt',
    unknown: 'Vollständigkeit nicht bestimmbar',
  }[playback.coverage ?? 'unknown'];
  return <>
    <dl>
      <dt>BPM</dt><dd>{playback.bpm === null ? '–' : decimal.format(playback.bpm)}</dd>
      <dt>Tonart</dt><dd>{playback.key ?? '–'}</dd>
      <dt>Beats</dt><dd>{passages.length ? `${beats} beobachtet` : '–'}</dd>
      <dt>Abschnitte</dt><dd>{sections ? `${sections} beobachtet` : '–'}</dd>
      <dt>Wiedergabe</dt><dd>#{playback.playbackId} · Session {playback.sessionId} · Deck {playback.deck}</dd>
      <dt>Aufnahmezeitraum</dt><dd>{dateTime.formatRange(playback.startedAtMs, playback.endedAtMs)}</dd>
      <dt>Track-Abdeckung</dt><dd>{coverage}</dd>
    </dl>
    {!passages.length ? <p>Nur Track-Metadaten vorhanden. Die Aufnahme enthält keine verwertbaren Positions- und Beatdaten.</p>
      : <section aria-label="Beobachtete Bereiche im Track">
        <h3>Beobachtete Bereiche im Track</h3>
        {passages.length > 1 && <p>Die Bereiche sind einzeln aufgeführt. Dazwischen kann die Wiedergabe unterbrochen worden sein, gesprungen sein oder es fehlen OSC-Daten.</p>}
        {passages.map((passage, index) => <section key={index}>
          <h4>{trackTime(passage.startMs)}–{trackTime(passage.endMs)} · {passage.beatCount} Beats</h4>
          {passage.sections.length ? <ol aria-label="Beobachtete Abschnitte nach Trackposition">
            {passage.sections.map(({ timeMs, kind }, sectionIndex) => <li key={sectionIndex}>
              <time>{trackTime(timeMs)}</time><span>{kind ?? 'Unbekannter Abschnitt'}</span>
            </li>)}
          </ol> : <p>Keine Abschnittsdaten in diesem Bereich.</p>}
        </section>)}
      </section>}
  </>;
}
