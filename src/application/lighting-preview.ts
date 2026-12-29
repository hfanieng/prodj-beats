import type { LightingOutputStatus } from '../domain/lighting-output-status';
import type { Rgbw16 } from '../domain/fixture-profile';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import type { RigPatchState } from '../domain/rig-patch-draft';

// At 30 Hz a second without a new successful send is a stalled preview.
export const previewTimeoutMs = 1000;

export function midtrussPreview(rig: RigPatchState | undefined) {
  if (!rig) return;
  const isMidtruss = ({ name }: { name: string }) => /^midt?truss$/i.test(name.replace(/[\s-]/g, ''));
  const trusses = [...rig.active.trusses, ...rig.saved.trusses].filter(isMidtruss);
  if (!trusses.length) return;
  const project = (patch: RigPatchState['saved']) => patch.fixtures.flatMap(row => {
    const truss = patch.trusses.find(truss => truss.id === row.trussId && isMidtruss(truss));
    if (!truss) return [];
    const position = truss.positions?.find(item => item.id === row.positionId);
    const id = position ? row.fixtureId ?? row.positionId : row.positionId;
    return [{
      id, sourceId: position?.sourceId ?? id, startAddress: Number(row.startAddress),
      label: rig.catalog?.find(fixture => fixture.id === row.fixtureId)?.name ?? row.name ?? row.positionId
    }];
  });
  const active = project(rig.active);
  const draft = project(rig.saved).filter(spot => !active.some(item =>
    item.id === spot.id && item.startAddress === spot.startAddress && item.sourceId === spot.sourceId));
  return { name: trusses[0]!.name, active, draft };
}

export function outputPreview(output: LightingOutputStatus | null | undefined) {
  if (output === undefined) return { source: 'waiting', label: 'Warte auf Senderstatus' } as const;
  if (!output) return { source: 'missing', label: 'Senderstatus fehlt' } as const;
  const patch = output.patch ?? MONITOR_PATCH;
  if (output.state === 'disabled') return { source: 'local', label: 'Lokale Vorschau', patch } as const;
  if (output.state === 'ready') return { source: 'waiting', label: 'Warte auf ersten DMX-Frame', patch } as const;
  if (output.state !== 'sending') return { source: 'missing', label: 'Ausgabe unterbrochen', patch } as const;
  if (output.frameStale) return { source: 'stale', label: 'DMX-Frame veraltet', patch } as const;
  const frame = output.lastFrame;
  if (!frame || output.lastSentMs == null || !output.sentFrames || frame.length !== patch.length) {
    return { source: 'missing', label: 'DMX-Frame fehlt', patch } as const;
  }
  const values = new Map<string, Rgbw16>();
  for (const { id, startAddress } of patch) {
    const spot = frame.find(item => item.startAddress === startAddress);
    if (spot?.id !== id) return { source: 'missing', label: 'DMX-Patch stimmt nicht überein', patch } as const;
    values.set(id, spot.values);
  }
  return { source: 'sent', label: output.transport === 'art-net' ? 'Art-Net · gesendet' : 'USB · gesendet', values, patch } as const;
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
