import { midtrussPreview, observePreview, outputPreview } from '../application/lighting-preview';
import { observeLightingOutput } from '../infrastructure/lighting-status-source';
import { useEffect, useState } from 'preact/hooks';
import { waveformMeter } from '../domain/waveform';
import { lightingFrame, lightingPosition, type LightingSnapshot } from '../domain/lighting';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import { apeLabsPreviewValues, apeLabsSpotPreview, type Rgbw16 } from '../domain/fixture-profile';
import type { ViewSource } from '../domain/live-input';
import { rigPatchStateSchema, type RigPatchState } from '../domain/rig-patch-draft';

const channels = [
  { name: 'Rot', color: '#ff4545' },
  { name: 'Grün', color: '#38df85' },
  { name: 'Blau', color: '#478aff' },
  { name: 'Warmweiß', color: '#ffedd3' }
];
const darkSpot: Rgbw16 = [0, 0, 0, 0];

function SpotLens({ address, levels }: { address: number; levels: readonly number[] }) {
  return (
    <span class="lighting-lens" aria-hidden="true">
      <svg viewBox="0 0 100 100" fill="none" stroke-width="5" focusable="false">
        <g transform="rotate(-90 50 50)">
          {channels.map(({ name, color }, index) => {
            const radius = 47 - index * 7;
            const level = levels[index]!;
            return (
              <g key={name}>
                <circle cx="50" cy="50" r={radius} stroke="var(--color-border)" />
                {level > 0 && (
                  <circle cx="50" cy="50" r={radius} stroke={color} pathLength="1"
                    stroke-dasharray={level < 1 ? `${level} 1` : undefined} />
                )}
              </g>
            );
          })}
        </g>
        <g stroke="#080b0e" stroke-opacity="0.72" stroke-width="0.85">
          {Array.from({ length: 10 }, (_, tick) => (
            <path key={tick} d="M50 0.5 V26.5" transform={`rotate(${tick * 36} 50 50)`} />
          ))}
        </g>
      </svg>
      <span class="lighting-center">{address}</span>
    </span>
  );
}

function LightingSpot({ id, label = id, startAddress, values, showId = true }: {
  id: string; label?: string; startAddress: number; values: Rgbw16; showId?: boolean
}) {
  const { center, levels } = apeLabsSpotPreview(values);
  return (
    <div class="lighting-spot" data-spot={id} data-rgbw={values.join(',')} data-lit={levels.some(level => level > 0) ? 'true' : 'false'}
      style={{ '--spot-color': `rgb(${center.join(',')})` }}>
      <SpotLens address={startAddress} levels={levels} />
      <span class={showId ? undefined : 'sr-only'}>
        {showId && label}<span class={showId ? 'sr-only' : undefined}>
          {showId && ', '}DMX-Startadresse {startAddress}, {channels.map((channel, index) => `${channel.name} ${Math.round(levels[index]! * 100)} Prozent`).join(', ')}
        </span>
      </span>
      <span class="lighting-projection" aria-hidden="true" />
    </div>
  );
}

function WaveformMeter({ lighting, time }: { lighting?: LightingSnapshot; time: number }) {
  const level = lighting?.player != null
    ? waveformMeter(lighting.dynamics?.waveform, lightingPosition(lighting, time))
    : null;
  return (
    <div class="waveform-meter">
      <div class="waveform-meter-heading">
        <strong id="song-energy-label">Song-Energie</strong>
        {level ? <span class="waveform-peak-key">Spitze</span> : <span>Keine Waveform oder Position verfügbar</span>}
      </div>
      <div class="waveform-meter-track">
        {level && <>
          <meter min={0} max={1} value={level.energy} aria-labelledby="song-energy-label"
            aria-valuetext={`${Math.round(level.energy * 100)} Prozent Energie, Spitze ${Math.round(level.peak * 100)} Prozent`} />
          <span class="waveform-peak" aria-hidden="true" style={{ left: `${level.peak * 100}%` }} />
        </>}
      </div>
    </div>
  );
}

function useOutputPreview(enabled: boolean) {
  const [preview, setPreview] = useState(() => outputPreview(undefined));
  const [rigRevision, setRigRevision] = useState<string>();
  useEffect(() => {
    if (!enabled) return;
    return observePreview(observeLightingOutput, setPreview, setRigRevision);
  }, [enabled]);
  return { preview, rigRevision };
}

function useRigLayout(revision: string | undefined) {
  const [rig, setRig] = useState<RigPatchState>();
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let request: AbortController | undefined;
    function refresh() {
      request?.abort();
      const current = request = new AbortController();
      const signal = AbortSignal.any([current.signal, AbortSignal.timeout(3000)]);
      void fetch('/api/rig-patch', { signal }).then(async response => {
        if (!response.ok) return;
        const layout = rigPatchStateSchema.safeParse(await response.json());
        if (!signal.aborted && layout.success) setRig(layout.data);
      }).catch(() => { /* Keep the available output preview when the rig is unavailable. */ });
    }
    function refreshVisible() {
      if (document.visibilityState === 'visible') refresh();
    }
    refresh();
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      request?.abort();
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [revision]);
  return rig;
}

export default function LightingPreview({ lighting, eventMs, timeScale, running, selection }: { lighting?: LightingSnapshot; eventMs: number; timeScale: number; running: boolean; selection: ViewSource | null }) {
  const [time, setTime] = useState(eventMs);
  useEffect(() => {
    setTime(eventMs);
    if (!running || timeScale === 0) return;
    const start = performance.now();
    let frame: number;
    const tick = () => { setTime(eventMs + (performance.now() - start) * timeScale); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [eventMs, timeScale, running]);
  const now = Math.max(eventMs, time);
  const live = import.meta.env.DEV && selection !== 'replay';
  const { preview: output, rigRevision } = useOutputPreview(import.meta.env.DEV);
  const patch = output.patch ?? MONITOR_PATCH;
  const rig = useRigLayout(rigRevision);
  const midtruss = midtrussPreview(rig);
  const otherSpots = patch.filter(spot => !midtruss?.active.some(item => item.id === spot.id));
  const customPositions = otherSpots.filter(fixture => fixture.sourceId);
  const local = !live || output.source === 'local';
  const label = selection === 'replay' ? 'Replay' : local ? 'Lokale Vorschau' : output.label;
  const rendered = local && lighting ? lightingFrame(lighting, now) : undefined;
  const valuesById = !local && output.source === 'sent' ? output.values
    : new Map(rendered?.spots.map(spot => [spot.id, apeLabsPreviewValues(spot)]));
  return (
    <section class="deck-card lighting-panel" data-preview={live ? output.source : selection === 'replay' ? 'replay' : 'local'} aria-labelledby="lighting-heading">
      <h2 id="lighting-heading" class="sr-only">Lichtvorschau</h2>
      <section aria-labelledby="lighting-front-heading">
        <div class="lighting-preview-heading">
          <h3 id="lighting-front-heading" class="lighting-truss-heading">Front Truss</h3>
          <span role="status">{label}</span>
        </div>
        <div class="lighting-rig">
          {Object.entries({ L: 'Left', R: 'Right' }).map(([prefix, side]) => (
            <div class="lighting-bank" key={prefix} role="group" aria-label={`${side} RGBW-Spots`}>
              <h4>{side}</h4>
              <div class="lighting-spots">
                {otherSpots.filter(fixture => !fixture.sourceId && fixture.id.startsWith(prefix)).map(({ id, startAddress }) => (
                  <LightingSpot key={id} id={id} startAddress={startAddress} values={valuesById.get(id) ?? darkSpot} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
      {midtruss && <section class="lighting-center-truss" aria-labelledby="lighting-midtruss-heading">
        <h3 id="lighting-midtruss-heading" class="lighting-truss-heading">{midtruss.name}
          {!midtruss.active.length && midtruss.draft.length > 0 && <>{' '}<small class="lighting-draft-label">Nur im Entwurf</small></>}
        </h3>
        <div class="lighting-spots">
          {midtruss.active.map(({ id, label, sourceId, startAddress }) => (
            <LightingSpot key={id} id={id} label={label} startAddress={startAddress}
              values={valuesById.get(local ? sourceId : id) ?? darkSpot} />
          ))}
          {midtruss.draft.map(({ id, label, sourceId, startAddress }) => (
            <LightingSpot key={`draft-${id}`} id={`draft-${id}`} label={midtruss.active.length ? `${label} · Nur im Entwurf` : label} startAddress={startAddress}
              values={(local ? valuesById.get(sourceId) : undefined) ?? darkSpot} />
          ))}
        </div>
      </section>}
      <section class="lighting-center-truss" aria-labelledby="lighting-backtruss-heading">
        <h3 id="lighting-backtruss-heading" class="lighting-truss-heading">Backtruss</h3>
        <div class="lighting-spots">
          {otherSpots.filter(fixture => !fixture.sourceId && fixture.id.startsWith('B')).map(({ id, startAddress }) => (
            <LightingSpot key={id} id={id} showId={false} startAddress={startAddress} values={valuesById.get(id) ?? darkSpot} />
          ))}
        </div>
      </section>
      {customPositions.length > 0 && <section aria-labelledby="lighting-custom-heading">
        <h3 id="lighting-custom-heading" class="lighting-truss-heading">Weitere Positionen</h3>
        <div class="lighting-spots">
          {customPositions.map(({ id, sourceId, positionName, startAddress }) => (
            <LightingSpot key={id} id={id} label={positionName} startAddress={startAddress}
              values={valuesById.get(local ? sourceId ?? id : id) ?? darkSpot} />
          ))}
        </div>
      </section>}
      {selection === 'prodj-link' && <WaveformMeter lighting={lighting} time={now} />}
    </section>
  );
}
