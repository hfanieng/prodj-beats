import { CircleDot, Pause } from 'lucide-preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { formatTime } from '../domain/playback-time';
import { receptionLabel } from './DeckReception';
import { DjaySectionLabel } from './DjaySectionLabel';
import { PacketLine } from './PacketLine';
import { useInputOverview } from './useInputOverview';

type CapturePlayback = {
  id: number;
  deck: number;
  artist: string | null;
  title: string | null;
  album: string | null;
  libraryCandidateId: number | null;
  durationMs: number | null;
  reachedMs: number | null;
  beats: number;
  sections: number;
  interruptions: number;
  coverage: 'recording' | 'complete' | 'partial' | 'unknown';
};

type CaptureStatus = {
  enabled: boolean;
  startedAt: number | null;
  stoppedAt: number | null;
  pending: number;
  playbacks: CapturePlayback[];
  preview?: CapturePreviewEvent[];
  supplements?: { deck: number; title: string; artist: string | null; album: string | null }[];
};

type CapturePreviewEvent = {
  trackId: number;
  playbackId: number | null;
  receivedMs: number;
  positionMs: number | null;
  kind: string;
  bar: number | null;
  beatInBar: number | null;
  value: string | null;
  deck: number;
  title: string | null;
};

const endpoint = '/api/djay-osc/capture';
const coverageLabel = {
  recording: 'Durchlauf läuft',
  complete: 'Vollständiger Durchlauf',
  partial: 'Teilausschnitt',
  unknown: 'Abdeckung unbekannt'
};

async function readCaptureStatus(signal: AbortSignal): Promise<CaptureStatus> {
  const response = await fetch(endpoint, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Aufnahmestatus nicht verfügbar');
  return response.json();
}

function CaptureProgress({ playback }: { playback: CapturePlayback }) {
  const { deck, reachedMs, durationMs, beats, sections, interruptions } = playback;
  return <>
    {reachedMs != null && durationMs != null && durationMs > 0 &&
      <progress aria-label={`Erfasste Position Deck ${deck}`} value={Math.min(reachedMs, durationMs)} max={durationMs} />}
    <p>{formatTime(reachedMs)} / {formatTime(durationMs)} · {beats} Beats · {sections} Abschnitte
      {interruptions > 0 && ` · ${interruptions} Sprünge oder Lücken`}</p>
    <p>{coverageLabel[playback.coverage]}</p>
  </>;
}

const packetTime = new Intl.DateTimeFormat('de-DE', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3
});
const milliseconds = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

function CapturePreviewRows({ status }: { status: CaptureStatus | null }) {
  const [target, setTarget] = useState<HTMLTableSectionElement | null>(null);
  useEffect(() => setTarget(document.querySelector<HTMLTableSectionElement>('#osc-preview-rows')), []);
  if (!target) return null;
  const rows = status?.preview ?? [];
  const empty = !status ? 'OSC-Vorschau nicht verfügbar'
    : status.enabled ? 'Vorschau pausiert, Aufnahme aktiv'
      : !status.preview ? 'OSC-Vorschau nach einem Dev-Neustart verfügbar'
      : 'Warte auf OSC-Ereignisse. Lade oder spiele einen Track in djay Pro.';
  return createPortal(rows.length ? rows.map((row, index) => <tr key={index}>
    <td>{packetTime.format(row.receivedMs)}</td><td>{row.deck}</td>
    <td>#{row.trackId}{row.title && ` · ${row.title}`}</td>
    <td>{row.playbackId == null ? '–' : `#${row.playbackId}`}</td>
    <td><code>{row.kind}</code></td>
    <td>{row.positionMs == null ? '–' : `${milliseconds.format(row.positionMs)} ms`}</td>
    <td>{row.bar ?? '–'}</td><td>{row.beatInBar ?? '–'}</td>
    <td>{row.kind === 'section' ? <DjaySectionLabel kind={row.value} /> : row.value ?? '–'}</td>
    <td><code>track_events</code></td>
  </tr>) : <tr><td colSpan={10}>{empty}</td></tr>, target);
}

export default function OscCaptureOverview() {
  const overview = useInputOverview();
  const input = overview?.inputs['djay-osc'];
  const sender = overview?.oscSenders.devices.find(device => device.address === overview.oscSenders.selected);
  const [status, setStatus] = useState<CaptureStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [targets, setTargets] = useState<{ actions: HTMLElement; history: HTMLElement; reception: HTMLElement }>();
  const command = useRef<AbortController>();
  const requested = useRef(0);

  useEffect(() => {
    const actions = document.getElementById('osc-capture-actions');
    const history = document.getElementById('osc-capture-history');
    const reception = document.getElementById('osc-footer-reception');
    if (actions && history && reception) setTargets({ actions, history, reception });
  }, []);

  useEffect(() => {
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const request = requested.current;
      try {
        const next = await readCaptureStatus(AbortSignal.any([lifetime.signal, AbortSignal.timeout(3000)]));
        if (!lifetime.signal.aborted && requested.current === request && !command.current) setStatus(next);
      } catch {
        if (!lifetime.signal.aborted && requested.current === request && !command.current) setStatus(null);
      } finally {
        if (!lifetime.signal.aborted) timer = setTimeout(refresh, 1000);
      }
    }
    void refresh();
    return () => {
      lifetime.abort();
      command.current?.abort();
      clearTimeout(timer);
    };
  }, []);

  async function toggle(enabled: boolean) {
    if (command.current) return;
    const controller = new AbortController();
    command.current = controller;
    requested.current++;
    setPending(true);
    setError('');
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3500)]);
      const response = await fetch(endpoint, { method: 'POST', signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
      if (!response.ok) throw new Error();
      setStatus(await readCaptureStatus(signal));
    } catch {
      if (!controller.signal.aborted) setError('Aufnahmestatus konnte nicht bestätigt werden. Prüfe den Empfänger und versuche es erneut.');
    } finally {
      command.current = undefined;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const playbacks = status?.playbacks ?? [];
  return <>
    <div class="connections-inputs osc-capture-decks">
      {[1, 2].map(deck => {
        const live = input?.decks.find(item => item.player === deck);
        const playback = playbacks.find(item => item.deck === deck);
        const supplement = live?.current && live.title
          ? status?.supplements?.find(row => row.deck === deck && row.title === live.title)
          : undefined;
        const artist = live?.artist ?? (supplement?.artist ? `${supplement.artist} (Library)` : null);
        const album = live?.display?.album ?? (supplement?.album ? `${supplement.album} (Library)` : null);
        const metadata = live?.title ? [artist, album] : [playback?.artist, playback?.album];
        return <section key={deck} class="connections-card" aria-labelledby={`osc-deck-${deck}`}>
          <h2 id={`osc-deck-${deck}`}>Deck {deck}</h2>
          <div class="osc-deck-columns">
            <div>
              <p>{live?.title ?? playback?.title ?? 'Track unbekannt'}</p>
              <p>{metadata.filter(Boolean).join(' · ') || '–'}</p>
              <p class={live?.current ? 'signal-live' : undefined}>
                {live?.paused ? 'Pausiert' : live?.current ? 'Datenempfang aktiv' : 'Warte auf Deckdaten'}
              </p>
            </div>
            <div>
              {live?.current && <p>{live.display?.elapsed ?? '–'} · Beat im Takt {live.beatWithinBar ?? '–'}</p>}
              <p>
                <span class="sr-only">Aktueller Abschnitt · </span>
                <DjaySectionLabel kind={live?.display?.phrase ?? null} appearance="bar" className="osc-section-bar" />
              </p>
              {playback ? <>
                <p>Aufnahme #{playback.id}{playback.title && playback.title !== live?.title ? ` · ${playback.title}` : ''}</p>
                <CaptureProgress playback={playback} />
              </> : <p>Noch kein gespeicherter Durchlauf</p>}
            </div>
          </div>
        </section>;
      })}
    </div>
    {targets && playbacks.length > 0 && createPortal(<div class="data-table compact-table">
      <table>
        <caption>Letzte Durchläufe dieser Aufnahme</caption>
        <thead><tr>{['Wiedergabe', 'Deck', 'Titel', 'Interpret', 'Album', 'Library-Kandidat', 'Beats', 'Abschnitte', 'Abdeckung']
          .map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{playbacks.map(playback => <tr key={playback.id}>
          <td>#{playback.id}</td><td>{playback.deck}</td><td>{playback.title ?? '–'}</td>
          <td>{playback.artist ?? '–'}</td><td>{playback.album ?? '–'}</td>
          <td>{playback.libraryCandidateId == null ? '–' : <a href={`/library/lighting/?track=${playback.libraryCandidateId}`}>
            {playback.libraryCandidateId}</a>}</td>
          <td>{playback.beats}</td><td>{playback.sections}</td><td>{coverageLabel[playback.coverage]}</td>
        </tr>)}</tbody>
      </table>
    </div>, targets.history)}
    {targets && createPortal(<>
      <button type="button" class="button button--primary button--compact button--icon"
        aria-label="Aufnahme starten" title="Aufnahme starten"
        disabled={pending || !status || status.enabled} onClick={() => void toggle(true)}>
        <CircleDot size={16} aria-hidden="true" focusable="false" />
      </button>
      <button type="button" class="button button--secondary button--compact button--icon"
        aria-label="Aufnahme stoppen" title="Aufnahme stoppen"
        disabled={pending || !status?.enabled} onClick={() => void toggle(false)}>
        <Pause size={16} aria-hidden="true" focusable="false" />
      </button>
      <p role="status">{pending ? 'Aufnahmestatus wird übernommen …' : !status ? 'Aufnahmesteuerung nicht verfügbar'
        : status.enabled ? 'Aufnahme aktiv' : 'Aufnahme aus'}
        {!!status?.pending && ` · ${status.pending} Aktualisierungen warten auf SQLite`}</p>
      {error && <p role="alert">{error}</p>}
    </>, targets.actions)}
    {targets && createPortal(<>
      <span>{receptionLabel(input, 'djay-osc')}{sender && ` · ${sender.address}`}</span>
      {sender && <PacketLine packet={{ at: sender.seenAt, direction: 'rx', kind: 'OSC' }} />}
    </>, targets.reception)}
    <CapturePreviewRows status={status} />
  </>;
}
