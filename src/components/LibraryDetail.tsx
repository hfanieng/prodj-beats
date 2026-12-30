import { useEffect, useState } from 'preact/hooks';
import { formatTime } from '../domain/playback-time';
import type { CatalogDetail } from '../infrastructure/library/catalog';

export default function LibraryDetail({ kind, label }: { kind: 'lyrics' | 'lighting'; label: string }) {
  const [detail, setDetail] = useState<CatalogDetail>();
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
      const result = await response.json() as Partial<CatalogDetail> | null;
      if (!result?.track || !result.data) throw new Error();
      if (!request.signal.aborted) setDetail(result as CatalogDetail);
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
    </> : <>
      <h2>Lighting · rekordbox-Import</h2>
      <dl>
        <dt>Dauer</dt><dd>{formatTime(track.durationMs)}</dd>
        <dt>BPM</dt><dd>{track.bpm ?? '–'}</dd>
        <dt>Tonart</dt><dd>{track.key ?? '–'}</dd>
        <dt>Beatgrid</dt><dd>{data.beatgrid ? `${data.beatgrid.beats} Beats` : '–'}</dd>
        <dt>Erster Beat</dt><dd>{data.beatgrid?.firstMs == null ? '–' : `${data.beatgrid.firstMs} ms`}</dd>
        <dt>Letzter Beat</dt><dd>{data.beatgrid?.lastMs == null ? '–' : `${data.beatgrid.lastMs} ms`}</dd>
        <dt>Phrasen</dt><dd>{data.structure?.phraseCount ?? '–'}</dd>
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
            <span>{phrase.startBeat}–{Number(phrase.endBeatExclusive) - 1}</span><span>{phrase.kind}</span>
          </li>)}
        </ol>
      </section>}
    </>}
  </section>;
}
