import { movingHeadProjection, observePreview, outputPreview, rigPreview, type RigPreviewPosition } from '../application/lighting-preview';
import { observeLightingOutput } from '../infrastructure/lighting-status-source';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { waveformMeter } from '../domain/waveform';
import { lightingFrame, lightingPosition, type LightingSnapshot } from '../domain/lighting';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import { apeLabsPreviewValues, apeLabsSpotPreview, type Rgbw16 } from '../domain/fixture-profile';
import type { ViewSource } from '../domain/live-input';
import { automaticBanks, rigPatchStateSchema, type RigPatchState } from '../domain/rig-patch-draft';

import { darkSpotOneLook, parkedSpotOne, previewSpotOneLook, sameSpotOneAim, SpotOneDimming, type SpotOneLook } from '../domain/purelight-muvy-spotone';

import { SpotOneSweep, sweepAxes, sweepLook, type LightingCue } from '../domain/spot-one-sweep';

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

function LightingSpot({ id, label, startAddress, values, status }: {
  id: string; label: string; startAddress: number; values: Rgbw16; status: RigPreviewPosition['status'];
}) {
  const { center, levels } = apeLabsSpotPreview(values);
  return (
    <div class="lighting-spot" data-spot={id} data-rgbw={values.join(',')} data-lit={levels.some(level => level > 0) ? 'true' : 'false'}
      style={{ '--spot-color': `rgb(${center.join(',')})` }}>
      <SpotLens address={startAddress} levels={levels} />
      <span class="lighting-fixture-name">
        {label}<LayoutLabel status={status} />
        <span class="sr-only">
          {', '}DMX-Startadresse {startAddress}, {channels.map((channel, index) => `${channel.name} ${Math.round(levels[index]! * 100)} Prozent`).join(', ')}
        </span>
      </span>
      <span class="lighting-projection" aria-hidden="true" />
    </div>
  );
}

function BeamFixture({ fixture, look, status }: { fixture: PreviewFixture; look?: SpotOneLook; status: PreviewFixture['status'] }) {
  const { intensity, colorName, color } = previewSpotOneLook(look ?? darkSpotOneLook);
  const dimmer = Math.round(intensity * 100);
  const projection = fixture.frontAim && look ? movingHeadProjection(fixture.frontAim, look) : undefined;
  const localX = projection && `${projection.x}%`;
  const localY = projection && `${projection.y}%`;
  return <div class="lighting-spot lighting-beam-fixture" data-lit={intensity > 0 ? 'true' : 'false'}
    data-gobo={look?.gobo ? 'fixed' : 'open'} data-spot={fixture.outputId}
    data-pan={look?.pan} data-tilt={look?.tilt}
    style={{ '--spot-color': color, '--beam-intensity': Math.sqrt(intensity) }}>
    <span class="lighting-moving-head" aria-hidden="true" style={projection && {
      '--beam-x': localX, '--beam-y': localY, '--beam-shape': projection.beam
    }}>
      {projection && <>
        <span class="lighting-axis-pan">Pan ↔</span>
        <span class="lighting-axis-tilt">Tilt ↕</span>
        <span class="lighting-moving-head-beam" />
        <svg class="lighting-moving-head-target" width="100%" height="100%">
          <circle cx={localX} cy={localY} r="13" stroke="currentColor" fill="none" />
          <circle cx={localX} cy={localY} r="8" stroke={color} stroke-width="8"
            stroke-dasharray={look?.gobo ? '3 3.28' : undefined} opacity={Math.sqrt(intensity)} fill="none" />
          <circle cx={localX} cy={localY} r="2" fill="currentColor" />
        </svg>
      </>}
      <span class="lighting-beam-head" />
    </span>
    <span class="lighting-fixture-name">{fixture.label}<LayoutLabel status={status} /></span>
    <span class="lighting-beam-level">
      {fixture.startAddress}{look ? ` · ${colorName} · ${dimmer} %${look.gobo ? ` · Gobo-DMX ${look.gobo}` : ''}${look.pan === undefined ? '' : ` · Pan ${look.pan}`}${look.tilt === undefined ? '' : ` · Tilt ${look.tilt}`}` : ' · Keine Ausgabe'}
    </span>
  </div>;
}

function LayoutLabel({ status }: { status: RigPreviewPosition['status'] }) {
  if (status === 'shared') return null;
  const labels = { draft: 'Nur im Entwurf', active: 'Nur im aktiven Patch', changed: 'Änderung im Entwurf' };
  return <small class="lighting-draft-label">{' · '}{labels[status]}</small>;
}

type PreviewFixture = RigPreviewPosition['fixtures'][number];

function LightingPositions({ positions, parentStatus, valuesFor, beamFor }: {
  positions: readonly RigPreviewPosition[]; parentStatus: RigPreviewPosition['status']; valuesFor: (fixture: PreviewFixture) => Rgbw16;
  beamFor: (fixture: PreviewFixture) => SpotOneLook | undefined;
}) {
  if (!positions.length) return <p class="lighting-empty-position">Keine Lichtpositionen angelegt.</p>;
  const occupiedPositions = positions.filter(position => position.fixtures.length > 0);
  if (!occupiedPositions.length) return <p class="lighting-empty-position">Keine Fixtures zugeordnet</p>;
  return <div class="lighting-spots">
    {occupiedPositions.map(position => (
      <div key={position.positionId} class="lighting-position" role="group" aria-label={position.positionId}>
        <strong class="lighting-position-name">{position.positionId}
          <LayoutLabel status={position.status === parentStatus ? 'shared' : position.status} />
        </strong>
        <div class="lighting-position-fixtures">
          {position.fixtures.map(fixture => {
            const key = `${fixture.status}-${fixture.fixtureKey}`;
            const status = fixture.status === position.status || fixture.status === parentStatus ? 'shared' : fixture.status;
            return fixture.beam
              ? <BeamFixture key={key} fixture={fixture} look={beamFor(fixture)} status={status} />
              : <LightingSpot key={key} id={fixture.status === 'draft' ? `draft-${fixture.fixtureKey}` : fixture.outputId}
                  label={fixture.label} startAddress={fixture.startAddress} values={valuesFor(fixture)} status={status} />;
          })}
        </div>
      </div>
    ))}
  </div>;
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
  const trusses = useMemo(() => rigPreview(rig, patch), [rig, patch]);
  const local = !live || output.source === 'local';
  const label = selection === 'replay' ? 'Replay' : local ? 'Lokale Vorschau' : output.label;
  const rendered = useMemo(() => local && lighting ? lightingFrame(lighting, now) : undefined, [local, lighting, now]);
  const dimming = useRef<SpotOneDimming>(new SpotOneDimming());
  const sweep = useRef<SpotOneSweep>(new SpotOneSweep());
  const [cue, setCue] = useState<LightingCue>({ gain: 1 });
  const localSweep = cue.sweep;
  const { pan: panEnabled, tilt: tiltEnabled } = sweepAxes(patch.map(spot => spot.spotOneAim));
  const [localBeams, setLocalBeams] = useState<ReadonlyMap<string, SpotOneLook>>();
  useEffect(() => {
    dimming.current.reset();
    sweep.current.reset();
  }, [local, selection, panEnabled, tiltEnabled]);
  useEffect(() => {
    if (!rendered) {
      setLocalBeams(undefined);
      setCue({ gain: 1 });
      return;
    }
    setLocalBeams(dimming.current.sample(rendered, now));
    setCue(sweep.current.sample(rendered, now, { pan: panEnabled, tilt: tiltEnabled }));
  }, [rendered, now, panEnabled, tiltEnabled]);
  const savedSlots = useMemo(() => rig && automaticBanks(rig.saved), [rig]);
  const localLights = new Map(rendered?.spots.map(spot => [spot.id, spot]));
  const sentPatch = useMemo(() => new Map(patch.map(spot => [spot.id, spot])), [patch]);

  function matchesSentPatch(fixture: PreviewFixture) {
    if (fixture.status === 'draft') return false;
    const sent = sentPatch.get(fixture.outputId);
    // The layout and the sender status can arrive at different times during an apply.
    return sent?.startAddress === fixture.startAddress && sent.universe === fixture.universe
      && (sent.sourceId ?? sent.id) === fixture.sourceId && sameSpotOneAim(sent.spotOneAim, fixture.frontAim);
  }

  function valuesFor(fixture: PreviewFixture) {
    if (local) {
      const slot = fixture.status === 'active' ? sentPatch.get(fixture.outputId)?.automaticSlot
        : savedSlots?.get(fixture.outputId) ?? sentPatch.get(fixture.outputId)?.automaticSlot;
      const light = slot === undefined ? localLights.get(fixture.sourceId) : rendered?.banks?.[slot];
      return light ? apeLabsPreviewValues({ ...light, intensity: light.intensity * cue.gain }) : darkSpot;
    }
    return output.source === 'sent' && matchesSentPatch(fixture) ? output.values.get(fixture.outputId) ?? darkSpot : darkSpot;
  }

  function beamFor(fixture: PreviewFixture) {
    if (!fixture.frontAim) return;
    if (local) {
      if (localSweep !== undefined && fixture.status !== 'draft') {
        return sweepLook(fixture.frontAim, localSweep, 1, rendered?.status === 'synced');
      }
      if (fixture.status === 'draft') return;
      if (parkedSpotOne(fixture.frontAim)) {
        return { ...darkSpotOneLook, pan: fixture.frontAim.pan, tilt: fixture.frontAim.tilt };
      }
      const look = localBeams?.get(fixture.sourceId);
      return look && { ...look, dimmer: Math.round(look.dimmer * cue.gain), pan: fixture.frontAim.pan, tilt: fixture.frontAim.tilt };
    }
    if (output.source !== 'sent' || !matchesSentPatch(fixture)) return;
    const sentLook = output.spotOnes.get(fixture.outputId);
    if (sentLook) return sentLook;
    // The previous sender only reports the white dimmer level until restarted.
    const values = output.values.get(fixture.outputId);
    if (values) return { ...darkSpotOneLook, dimmer: Math.round(values[3] / 257) };
  }

  return (
    <section class="deck-card lighting-panel" data-preview={live ? output.source : selection === 'replay' ? 'replay' : 'local'} aria-labelledby="lighting-heading">
      <div class="lighting-preview-heading">
        <h2 id="lighting-heading" class="sr-only">Lichtvorschau</h2>
        <span role="status">{label}</span>
      </div>
      {trusses.map(truss => {
        const fixtures = truss.direct.flatMap(position => position.fixtures);
        const beamTruss = !truss.areas.length && fixtures.length > 0 && fixtures.every(fixture => fixture.beam);
        return <section key={truss.id} class={beamTruss ? 'lighting-beam-truss' : truss.areas.length ? undefined : 'lighting-center-truss'}
          aria-labelledby={`lighting-truss-${truss.id}`}>
          <h3 id={`lighting-truss-${truss.id}`} class="lighting-truss-heading">
            {truss.name}<LayoutLabel status={truss.status} />
          </h3>
          {truss.areas.length > 0 && <div class="lighting-rig">
            {truss.areas.map(area => (
              <div class="lighting-bank" key={area.label} role="group" aria-label={area.label}>
                <h4>{area.label}</h4>
                <LightingPositions positions={area.fixtures} parentStatus={truss.status} valuesFor={valuesFor} beamFor={beamFor} />
              </div>
            ))}
          </div>}
          {(truss.direct.length > 0 || !truss.areas.length) &&
            <LightingPositions positions={truss.direct} parentStatus={truss.status} valuesFor={valuesFor} beamFor={beamFor} />}
        </section>;
      })}
      {selection === 'prodj-link' && <WaveformMeter lighting={lighting} time={now} />}
    </section>
  );
}
