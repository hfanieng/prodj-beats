import { useEffect, useState } from 'preact/hooks';
import { waveformMeter } from '../domain/waveform';
import { lightingFrame, lightingPosition, type LightingSnapshot } from '../domain/lighting';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import type { DjayLightingInput, LightingOutputStatus } from '../domain/lighting-output-status';
import { apeLabsPreviewValues, apeLabsSpotPreview, type Rgbw16 } from '../domain/fixture-profile';
import type { ViewSource } from '../domain/live-input';
import { observeLightingOutput } from '../infrastructure/lighting-status-source';

const channels = [
  { name: 'Rot', color: '#ff4545' },
  { name: 'Grün', color: '#38df85' },
  { name: 'Blau', color: '#478aff' },
  { name: 'Warmweiß', color: '#ffedd3' }
];
const darkSpot: Rgbw16 = [0, 0, 0, 0];

function SpotLens({ address, values }: { address: number; values: Rgbw16 }) {
  const { center, levels } = apeLabsSpotPreview(values);
  return (
    <span class="lighting-lens" style={{ '--spot-color': `rgb(${center.join(',')})` }} aria-hidden="true">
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

export default function LightingPreview({ lighting, eventMs, timeScale, running, selection }: { lighting?: LightingSnapshot; eventMs: number; timeScale: number; running: boolean; selection: ViewSource | null }) {
  const [time, setTime] = useState(eventMs);
  const [output, setOutput] = useState<LightingOutputStatus | null>(null);
  useEffect(() => {
    if (selection === 'djay-osc') return observeLightingOutput(setOutput);
  }, [selection]);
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
  const rendered = lighting && lightingFrame(lighting, now);
  return (
    <section class="deck-card lighting-panel" aria-labelledby="lighting-heading">
      <h2 id="lighting-heading" class="sr-only">Spots</h2>
      <div class="lighting-rig">
        {Object.entries({ L: 'Left', R: 'Right' }).map(([prefix, side]) => (
          <div class="lighting-bank" key={prefix} role="group" aria-label={`${side} RGBW-Spots`}>
            <h3>{side}</h3>
            <div class="lighting-spots">{MONITOR_PATCH.filter(fixture => fixture.id.startsWith(prefix)).map(({ id, startAddress }) => {
              const spot = rendered?.spots.find(spot => spot.id === id);
              const values = spot ? apeLabsPreviewValues(spot) : darkSpot;
              return (
                <div class="lighting-spot" key={id} data-spot={id} data-lit={values.some(value => value > 0) ? 'true' : 'false'}>
                  <SpotLens address={startAddress} values={values} />
                  <span>{id}<span class="sr-only">, DMX-Startadresse {startAddress}, {channels.map((channel, index) => `${channel.name} ${Math.round(values[index]! / 65535 * 100)} Prozent`).join(', ')}</span></span>
                </div>
              );
            })}</div>
          </div>
        ))}
      </div>
      {selection === 'prodj-link' && <WaveformMeter lighting={lighting} time={now} />}
      {selection === 'djay-osc' && <DjayLightingReadout input={output?.djayInput} />}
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
