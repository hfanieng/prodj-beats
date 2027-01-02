import type { LightingOutputStatus } from '../domain/lighting-output-status';
import type { Rgbw16 } from '../domain/fixture-profile';
import { MONITOR_PATCH, patchForUniverse, type LightingPatch } from '../domain/lighting-patch';
import type { RigPatchState } from '../domain/rig-patch-draft';
import { PURELIGHT_MUVY_SPOTONE_11, PURELIGHT_MUVY_SPOTONE_12, sameSpotOneAim, type SpotOneAim, type SpotOneLook } from '../domain/purelight-muvy-spotone';
import { DEFAULT_RIG, defaultTrussId, isStandardRigPosition, riggingGroups } from '../domain/rig';

// At 30 Hz a second without a new successful send is a stalled preview.
export const previewTimeoutMs = 1000;

const beamOrigin = { x: 50, y: 53 };

export function movingHeadProjection(aim: SpotOneAim, look: SpotOneLook) {
  if (look.pan === undefined || look.tilt === undefined) return;
  const panSpan = Math.abs((aim.panTarget ?? aim.pan) - aim.pan);
  const tiltEnd = aim.lowerTilt ?? aim.panTilt ?? aim.tilt;
  const tiltSpan = Math.max(Math.abs(tiltEnd - aim.tilt), Math.abs((aim.panTilt ?? aim.tilt) - aim.tilt));
  // A schematic view magnifies short calibrated moves. It does not infer a room angle.
  const pan = Math.max(-1, Math.min(1, (look.pan - aim.pan) / (panSpan || 32768)));
  const tiltDirection = Math.sign(tiltEnd - aim.tilt) || -1;
  const tilt = Math.max(-1, Math.min(1, tiltDirection * (look.tilt - aim.tilt) / (tiltSpan || 32768)));
  const x = beamOrigin.x + pan * 34;
  const y = 24 + tilt * (tilt < 0 ? 13 : 57);
  const dx = x - beamOrigin.x;
  const dy = y - beamOrigin.y;
  const beamWidth = 6 / Math.max(1, Math.hypot(dx, dy));
  const edgeX = dy * beamWidth;
  const edgeY = -dx * beamWidth;
  const beam = `polygon(${beamOrigin.x}% ${beamOrigin.y}%, ${x + edgeX}% ${y + edgeY}%, ${x - edgeX}% ${y - edgeY}%)`;
  return { x, y, beam };
}

type Patch = RigPatchState['saved'];
type LayoutStatus = 'shared' | 'draft' | 'active' | 'changed';
type Assignment = { fixtureKey: string; outputId: string; label: string; startAddress: number; universe?: number; frontAim?: SpotOneAim; beam?: true };
type Position = { positionId: string; sourceId: string; fixtures: Assignment[] };

function projectRig(patch: Patch, names: ReadonlyMap<string, string>) {
  return patch.trusses.map(truss => {
    const positions = new Map<string, Position>();
    for (const { positionId, trussId } of DEFAULT_RIG.fixtures) {
      if (trussId === truss.id) positions.set(positionId, { positionId, sourceId: positionId, fixtures: [] });
    }
    for (const { id, sourceId } of truss.positions ?? []) {
      positions.set(id, { positionId: id, sourceId, fixtures: [] });
    }
    for (const row of patch.fixtures) {
      if (row.trussId !== truss.id) continue;
      const { positionId, fixtureId } = row;
      const position = positions.get(positionId) ?? { positionId, sourceId: positionId, fixtures: [] };
      position.fixtures.push({
        fixtureKey: fixtureId ?? positionId,
        outputId: isStandardRigPosition(positionId) ? positionId : fixtureId ?? positionId,
        label: (fixtureId && names.get(fixtureId)) || row.name || positionId,
        startAddress: Number(row.startAddress),
        ...(row.profileId === PURELIGHT_MUVY_SPOTONE_11.id || row.profileId === PURELIGHT_MUVY_SPOTONE_12.id
          ? { beam: true as const } : {}),
        ...(row.universe === undefined ? {} : { universe: row.universe }),
        ...(row.frontAim ? { frontAim: row.frontAim } : {}),
      });
      positions.set(positionId, position);
    }
    return { id: truss.id, name: truss.name, positions };
  });
}

function fallbackRig(patch: LightingPatch): Patch {
  const extraTruss = 'other';
  const positions = new Map(patch.flatMap(({ id, sourceId, positionName }) =>
    sourceId ? [[positionName ?? id, { id: positionName ?? id, sourceId }] as const] : []));
  const fixtures = patch.map(({ id, startAddress, sourceId, positionName, spotOneAim }) => {
    const standard = !sourceId && isStandardRigPosition(id);
    return { fixtureId: id, name: positionName ?? id, positionId: positionName ?? id,
      trussId: standard ? defaultTrussId(id) : extraTruss, startAddress: String(startAddress),
      ...(spotOneAim ? { profileId: PURELIGHT_MUVY_SPOTONE_11.id, frontAim: spotOneAim } : {}) };
  });
  return { fixtures, trusses: [...DEFAULT_RIG.trusses, ...(fixtures.some(row => row.trussId === extraTruss)
    ? [{ id: extraTruss, name: 'Weitere Positionen', positions: [...positions.values()] }] : [])] };
}

function layoutStatus(saved: unknown, active: unknown, changed = false): LayoutStatus {
  return !saved ? 'active' : !active ? 'draft' : changed ? 'changed' : 'shared';
}

function mergePositions(positionId: string, saved: Position | undefined, active: Position | undefined) {
  const sameSignal = saved?.sourceId === active?.sourceId;
  const savedFixtures = saved?.fixtures ?? [];
  const activeFixtures = active?.fixtures ?? [];
  const matches = (first: Assignment, second: Assignment) => sameSignal &&
    first.fixtureKey === second.fixtureKey && first.startAddress === second.startAddress && first.universe === second.universe
    && sameSpotOneAim(first.frontAim, second.frontAim);
  return {
    positionId,
    status: layoutStatus(saved, active, !sameSignal),
    fixtures: [
      ...(saved?.fixtures.map(fixture => ({ ...fixture, sourceId: saved.sourceId,
        status: activeFixtures.some(other => matches(fixture, other)) ? 'shared' as const : 'draft' as const })) ?? []),
      ...(active?.fixtures.filter(fixture => !savedFixtures.some(other => matches(fixture, other)))
        .map(fixture => ({ ...fixture, sourceId: active.sourceId, status: 'active' as const })) ?? []),
    ],
  };
}

export function rigPreview(rig: RigPatchState | undefined, patch: LightingPatch = MONITOR_PATCH) {
  const names = new Map(rig?.catalog?.map(({ id, name }) => [id, name]));
  const saved = projectRig(rig?.saved ?? fallbackRig(patch), names);
  const active = rig ? projectRig(rig.active, names) : saved;
  const ids = [...new Set([...saved, ...active].map(truss => truss.id))];
  // Keep the stage view ordered front, custom trusses, back.
  const ordered = ['front', ...ids.filter(id => id !== 'front' && id !== 'back'), 'back'];
  return ordered.filter(id => ids.includes(id)).map(id => {
    const draft = saved.find(truss => truss.id === id);
    const current = active.find(truss => truss.id === id);
    const positions = new Set([...(draft?.positions.keys() ?? []), ...(current?.positions.keys() ?? [])]);
    return {
      id, name: (draft ?? current)!.name,
      status: layoutStatus(draft, current, draft?.name !== current?.name),
      ...riggingGroups(id, [...positions].map(position => mergePositions(position, draft?.positions.get(position), current?.positions.get(position)))),
    };
  });
}

export type RigPreviewPosition = ReturnType<typeof mergePositions>;

export function outputPreview(output: LightingOutputStatus | null | undefined) {
  if (output === undefined) return { source: 'waiting', label: 'Warte auf Senderstatus' } as const;
  if (!output) return { source: 'missing', label: 'Senderstatus fehlt' } as const;
  const active = output.patch ?? MONITOR_PATCH;
  if (output.state === 'disabled') return { source: 'local', label: 'Lokale Vorschau', patch: active } as const;
  const primary = patchForUniverse(active, output.transport === 'art-net' ? output.universe : undefined, true);
  const patch = output.secondaryTarget ? [...primary, ...patchForUniverse(active, output.secondaryTarget.universe, false)] : primary;
  if (output.state === 'ready') return { source: 'waiting', label: 'Warte auf ersten DMX-Frame', patch } as const;
  if (output.state !== 'sending') return { source: 'missing', label: 'Ausgabe unterbrochen', patch } as const;
  if (output.frameStale) return { source: 'stale', label: 'DMX-Frame veraltet', patch } as const;
  const frame = output.lastFrame;
  if (!frame || output.lastSentMs == null || !output.sentFrames || frame.length !== patch.length) {
    return { source: 'missing', label: 'DMX-Frame fehlt', patch } as const;
  }
  const values = new Map<string, Rgbw16>();
  const spotOnes = new Map<string, SpotOneLook>();
  for (const { id, startAddress } of patch) {
    const spot = frame.find(item => item.id === id && item.startAddress === startAddress);
    if (!spot) return { source: 'missing', label: 'DMX-Patch stimmt nicht überein', patch } as const;
    values.set(id, spot.values);
    if (spot.spotOne) spotOnes.set(id, spot.spotOne);
  }
  return { source: 'sent', label: output.transport === 'art-net' ? 'Art-Net · gesendet' : 'USB · gesendet', values, spotOnes, patch } as const;
}

type Subscribe = (receive: (output: LightingOutputStatus | null) => void) => () => void;

export function observePreview(subscribe: Subscribe, setPreview: (preview: ReturnType<typeof outputPreview>) => void,
  onRigRevision?: (revision: string) => void) {
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let lastSentMs: number | null = null;
  let lastRigRevision: string | undefined;
  const stop = subscribe(output => {
    if (output?.rigRevision && lastRigRevision !== output.rigRevision) {
      lastRigRevision = output.rigRevision;
      onRigRevision?.(lastRigRevision);
    }
    const next = outputPreview(output);
    // Repeated snapshots (e.g. OSC updates) must not extend a frozen frame.
    if (next.source === 'sent' && output && output.lastSentMs === lastSentMs) return;
    clearTimeout(expiry);
    lastSentMs = null;
    if (next.source === 'sent' && output) {
      lastSentMs = output.lastSentMs;
      expiry = setTimeout(() => setPreview(outputPreview({ ...output, frameStale: true })), previewTimeoutMs);
    }
    setPreview(next);
  });
  return () => { clearTimeout(expiry); stop(); };
}
