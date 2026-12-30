import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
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
  const osc = detail.oscPlayback?.status === 'ready' ? detail.oscPlayback : undefined;
  const isLighting = kind === 'lighting';
  const title = track.title || 'Unbekannter Titel';
  const metadata = [track.artist, track.album].filter(Boolean);
  return <section aria-label={label} class={isLighting ? 'library-lighting-detail' : undefined}>
    <h1>{isLighting ? [title, ...metadata].join(' | ') : title}</h1>
    {!isLighting && <p>{metadata.join(' · ')}</p>}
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
      <section class="library-lighting-card" aria-labelledby="library-rekordbox-heading">
        <h2 id="library-rekordbox-heading">rekordbox</h2>
        <div class="library-rekordbox-facts">
          <dl>
            <dt>BPM</dt><dd>{track.bpm ?? '–'}</dd>
            <dt>Tonart</dt><dd>{track.key ?? '–'}</dd>
            <dt>Beats</dt><dd>{data.beatgrid ? `${data.beatgrid.beats} im Beatgrid` : '–'}</dd>
            <dt>Phrasen</dt><dd>{data.structure?.phraseCount ?? '–'}</dd>
            <dt>Dauer</dt><dd>{formatTime(track.durationMs)}</dd>
            <dt>Erster Beat</dt><dd>{data.beatgrid?.firstMs == null ? '–' : `${data.beatgrid.firstMs} ms`}</dd>
            <dt>Letzter Beat</dt><dd>{data.beatgrid?.lastMs == null ? '–' : `${data.beatgrid.lastMs} ms`}</dd>
          </dl>
          <dl>
            <dt>Mood</dt><dd>{data.structure?.mood ?? '–'}</dd>
            <dt>Lighting-Bank aus PSSI</dt><dd>{data.structure?.bank ?? '–'}</dd>
            <dt>Verknüpfte Lighting-Bank</dt><dd>{data.assignment?.bank ?? '–'}</dd>
            <dt>Makro-ID</dt><dd>{data.assignment?.macroPatternId ?? '–'}</dd>
            <dt>Frequenzanalyse (PWV7)</dt>
            <dd>{data.waveforms.some(wave => wave.type === 'PWV7') ? 'Verfügbar' : 'Nicht verfügbar'}</dd>
            <dt>Pegelverlauf (PWV5)</dt>
            <dd>{data.waveforms.some(wave => wave.type === 'PWV5') ? 'Verfügbar' : 'Nicht verfügbar'}</dd>
          </dl>
        </div>
      </section>
      <section class="library-lighting-card" aria-labelledby="library-osc-heading">
        <h2 id="library-osc-heading">djay Pro OSC</h2>
        {osc
          ? <OscPlaybackDetails playback={osc} />
          : <p>{oscObservationStatus(detail.oscObservations, detail.oscPlayback)}</p>}
      </section>
      <section class="library-lighting-card" aria-labelledby="library-rekordbox-phrases" tabIndex={0}>
        <h2 id="library-rekordbox-phrases">rekordbox · Phrasen</h2>
        {data.phrases.length ? <PhraseTable heading="library-rekordbox-phrases" beatLabel="Beats">
          {data.phrases.map(phrase => <tr key={phrase.startBeat}>
            <td>{phrase.startBeat}–{Number(phrase.endBeatExclusive) - 1}</td>
            <td><PhraseLabel source="rekordbox" kind={String(phrase.kind ?? '')} /></td>
            <td>{typeof phrase.startMs === 'number' ? <time>{trackTime(phrase.startMs)}</time> : '–'}</td>
          </tr>)}
        </PhraseTable> : <p>Keine Phrasen im rekordbox-Import vorhanden.</p>}
      </section>
      <section class="library-lighting-card" aria-labelledby="library-osc-phrases" tabIndex={0}>
        <h2 id="library-osc-phrases">djay Pro OSC · Abschnitte
          {osc?.passages.length === 1 && <span class="library-phrase-heading-detail"> | {passageLabel(osc.passages[0])}</span>}
        </h2>
        {osc
          ? <OscPassages playback={osc} />
          : <p>Keine auswertbaren Abschnittsdaten vorhanden.</p>}
      </section>
    </div>}
  </section>;
}

// djay colors from the supplied dark-mode screenshot and the manual's remaining swatches.
// rekordbox color families follow the Phrase Edit operation guide.
const phraseColors: Record<'djay' | 'rekordbox', Readonly<Record<string, string>>> = {
  djay: {
    intro: '#3887ff', outro: '#3887ff', verse: '#24e789', prechorus: '#c16401',
    chorus: '#fb4384', postchorus: '#b457ab', bridge: '#9956ff', buildup: '#e27d0e',
    drop: '#6a4dff', break: '#718294', breakdown: '#8a805f', groove: '#01a7a6',
    instrumental: '#18a0be', trim: '#7d8086',
  },
  rekordbox: {
    intro: '#ff6269', up: '#a974ff', down: '#d29465', chorus: '#4cdb75',
    bridge: '#f1d45a', verse: '#b6a4ed', outro: '#5d9eff',
  },
};

function PhraseLabel({ source, kind }: { source: 'djay' | 'rekordbox'; kind: string | null }) {
  const token = kind?.trim().toLowerCase().replace(/[-_\s]+/g, '')
    .replace(/^(intro|up|down|chorus|bridge|verse|outro)\d+[a-z]?$/, '$1') ?? '';
  const palette = phraseColors[source];
  return <span class="library-phrase-label" style={{ color: Object.hasOwn(palette, token) ? palette[token] : undefined }}>
    {kind || 'Unbekannter Abschnitt'}
  </span>;
}

function PhraseTable({ heading, caption, beatLabel, children }: {
  heading: string; caption?: string; beatLabel: string; children: ComponentChildren;
}) {
  return <div class="data-table library-phrase-table">
    <table aria-labelledby={caption ? undefined : heading}>
      {caption && <caption>{caption}</caption>}
      <thead><tr><th scope="col">{beatLabel}</th><th scope="col">Phrase</th><th scope="col">Zeit</th></tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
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
type RecordedPassage = Extract<OscLibraryPlayback, { status: 'ready' }>['passages'][number];
const passageLabel = (passage: RecordedPassage) =>
  `${trackTime(passage.startMs)}–${trackTime(passage.endMs)} · ${passage.beatCount} Beats`;

function OscPlaybackDetails({ playback }: { playback: Extract<OscLibraryPlayback, { status: 'ready' }> }) {
  const { passages } = playback;
  const beats = passages.reduce((sum, passage) => sum + passage.beatCount, 0);
  const sections = passages.reduce((sum, passage) => sum + passage.sections.filter(section => section.kind !== null).length, 0);
  const coverage = {
    complete: 'Vollständiger Durchlauf',
    partial: 'Teilausschnitt · vollständiger Durchlauf fehlt',
    unknown: 'Vollständigkeit nicht bestimmbar',
  }[playback.coverage ?? 'unknown'];
  return <dl>
      <dt>BPM</dt><dd>{playback.bpm === null ? '–' : decimal.format(playback.bpm)}</dd>
      <dt>Tonart</dt><dd>{playback.key ?? '–'}</dd>
      <dt>Beats</dt><dd>{passages.length ? `${beats} beobachtet` : '–'}</dd>
      <dt>Abschnitte</dt><dd>{sections ? `${sections} beobachtet` : '–'}</dd>
      <dt>Wiedergabe</dt><dd>#{playback.playbackId} · Session {playback.sessionId} · Deck {playback.deck}</dd>
      <dt>Aufnahmezeitraum</dt><dd>{dateTime.formatRange(playback.startedAtMs, playback.endedAtMs)}</dd>
      <dt>Track-Abdeckung</dt><dd>{coverage}</dd>
  </dl>;
}

function OscPassages({ playback }: { playback: Extract<OscLibraryPlayback, { status: 'ready' }> }) {
  const { passages } = playback;
  if (!passages.length) return <p>Nur Track-Metadaten vorhanden. Die Aufnahme enthält keine verwertbaren Positions- und Beatdaten.</p>;
  return <>
    {passages.length > 1 && <p>Die Bereiche sind durch Sprünge, Unterbrechungen oder Lücken in den OSC-Daten getrennt.</p>}
    {passages.map((passage, index) => {
      const caption = passages.length > 1 ? passageLabel(passage) : undefined;
      return passage.sections.length
        ? <PhraseTable key={index} heading="library-osc-phrases" caption={caption} beatLabel="Startbeat">
          {passage.sections.map(({ timeMs, kind, trackBeat }, sectionIndex) => <tr key={sectionIndex}>
            <td>{trackBeat ?? '–'}</td><td><PhraseLabel source="djay" kind={kind} /></td><td><time>{trackTime(timeMs)}</time></td>
          </tr>)}
        </PhraseTable>
        : <p key={index}>{caption && `${caption} · `}Keine Abschnittsdaten</p>;
    })}
  </>;
}
