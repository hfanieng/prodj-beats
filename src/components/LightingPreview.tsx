import { useEffect, useState } from 'preact/hooks';
import { lightingFrame, type LightingSnapshot } from '../domain/lighting';
import type { DjayLightingInput, LightingOutputStatus } from '../domain/lighting-output-status';
import { apeLabsPreviewRgb } from '../domain/fixture-profile';
import { observeLightingOutput } from '../infrastructure/lighting-status-source';

export default function LightingPreview({ lighting, eventMs, timeScale, running, replay = false, leadDeck = null }: { lighting?: LightingSnapshot; eventMs: number; timeScale: number; running: boolean; replay?: boolean; leadDeck?: number | null }) {
  const [time, setTime] = useState(eventMs);
  const [output, setOutput] = useState<LightingOutputStatus | null>(null);
  useEffect(() => observeLightingOutput(setOutput), []);
  useEffect(() => {
    setTime(eventMs);
    if (!running || timeScale === 0) return;
    const start = performance.now();
    let frame: number;
    const tick = () => { setTime(eventMs + (performance.now() - start) * timeScale); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [eventMs, timeScale, running]);
  const rendered = lighting && lightingFrame(lighting, Math.max(eventMs, time));
  const label = lighting?.status === 'synced' ? 'Synced' : lighting?.status === 'paused' ? 'Paused' : 'Waiting for sync';
  const tempoSource = leadDeck !== null ? `djay OSC · Deck ${leadDeck}`
    : lighting?.player != null ? `Player ${lighting.player}` : 'No tempo master';
  const outputDevice = output?.device ?? import.meta.env.PUBLIC_LIGHTING_DEVICE?.trim();
  const outputAddress = output?.address ?? import.meta.env.PUBLIC_LIGHTING_ADDRESS?.trim();
  const control = output?.dmx?.control;
  const outputLabel = output ? output.state === 'sending' && (output.lastSentMs == null || Date.now() - output.lastSentMs > 5000)
    ? 'Keine aktuellen UDP-Frames' : ({ disabled: 'Ausgabe deaktiviert', ready: 'Sender bereit', sending: 'UDP gesendet · Geräteempfang unbestätigt', error: 'Senderfehler · Ausgabe gestoppt', closed: 'Sender beendet' }[output.state] ?? 'Status unbekannt') : 'Senderstatus nicht verfügbar';
  return (
    <section class="deck-card lighting-panel" aria-label="Lighting-Vorschau">
      <header class="deck-card__header">
        <div>
          <p class="mixer-note">Software Analyse | Hardware-Output: {outputDevice || 'Kein Gerät konfiguriert'}{outputAddress ? ` · ${outputAddress}` : ''}</p>
          {outputDevice && <p class="mixer-note">Port 1: Output · Universe {output?.universe ?? 1} | Port 2: Input</p>}
          <p class="mixer-note"><span role="status">{outputLabel}</span>{output?.sentFrames ? ` · ${output.sentFrames} Frames` : ''}</p>
          {output?.error && <p class="mixer-note">{output.error}</p>}
          {control && <p class="mixer-note">Art-Net · {control.mode === 'manual' ? 'Manuell' : 'Automatik'}
            {control.blackout ? ' · Blackout aktiv' : ''}</p>}
          {replay && <p class="mixer-note">Replay-Vorschau · Art-Net-Ausgabe läuft separat</p>}
        </div>
        <span class={`status ${lighting?.status === 'synced' ? 'status--active' : ''}`}>{label}</span>
      </header>
      <p class="lighting-source">{tempoSource} · {lighting?.tempo == null ? 'BPM unknown' : `${lighting.tempo.toFixed(2)} BPM`} · {lighting?.phrase ?? 'Default palette'} · {{ fan: 'Fanning', groups: 'Group exchange', all: 'All spots', wash: 'Soft wash', buildup: 'Buildup' }[lighting?.pattern ?? 'fan']}</p>
      {leadDeck !== null && !replay && <DjayLightingReadout input={output?.djayInput} />}
      <div class="lighting-rig">
        {(['left', 'right'] as const).map(side => (
          <div class="lighting-bank" key={side} role="group" aria-label={`${side === 'left' ? 'Left' : 'Right'} RGB-PAR spots`}>
            <h3>{side === 'left' ? 'Left' : 'Right'}</h3>
            <div class="lighting-spots">{rendered?.spots.filter(spot => spot.side === side).map(spot => {
              const color = apeLabsPreviewRgb(spot);
              const lit = spot.intensity > 0;
              return (
              <div class="lighting-spot" key={spot.id} data-spot={spot.id} data-lit={lit ? 'true' : 'false'}>
                <span class="lighting-lens" style={{ '--spot-color': `rgb(${color.join(',')})` }} aria-hidden="true" />
                <span>{spot.id}</span>
                <span class="sr-only">{lit ? `RGBW ${spot.color.map(channel => Math.round(channel * 100)).join(', ')}%, ${Math.round(spot.intensity * 100)}%` : 'Aus'}</span>
              </div>
            ); })}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function DjayLightingReadout({ input }: { input?: DjayLightingInput }) {
  const crossfader = input?.crossfader;
  const percent = crossfader == null ? null : Math.round(crossfader * 100);
  return (
    <div class="lighting-input">
      <div>
        <h3>Live-Pegel vor dem Fader</h3>
        <dl class="lighting-levels">
          {[1, 2, 3, 4].map(deck => {
            const level = input?.deckLevelsDb[deck - 1];
            return <div key={deck}>
              <dt>Deck {deck}</dt>
              <dd><DjayDeckLevel level={level} /></dd>
            </div>;
          })}
        </dl>
      </div>
      <div>
        <h3>Crossfader</h3>
        <p>{percent == null ? '–' : `${percent} %`}</p>
        <div class="lighting-crossfader" aria-hidden="true">
          <span>L</span>
          <div>{percent !== null && <span style={{ left: `${percent}%` }} />}</div>
          <span>R</span>
        </div>
      </div>
      <div>
        <h3>Abschnitte · Deck 1</h3>
        <dl class="lighting-sections">
          <div><dt>Aktuell</dt><dd>{input?.deck1.section ?? '–'}</dd></div>
          <div><dt>Danach</dt><dd>{input?.deck1.nextSection ?? '–'}</dd></div>
        </dl>
      </div>
    </div>
  );
}

export function DjayDeckLevel({ level }: { level: number | null | undefined }) {
  return level == null ? '–' : <span class="djay-deck-level">
    <meter aria-hidden="true" min={-60} max={24} low={-30} high={0} optimum={-15} value={Math.max(-60, Math.min(24, level))} />
    <span>{level.toFixed(1)} dB</span>
  </span>;
}
