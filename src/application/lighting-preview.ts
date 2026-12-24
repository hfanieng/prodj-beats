import type { LightingOutputStatus } from '../domain/lighting-output-status';
import type { Rgbw16 } from '../domain/fixture-profile';
import { MONITOR_PATCH } from '../domain/lighting-patch';

// At 30 Hz a second without a new successful send is a stalled preview.
export const previewTimeoutMs = 1000;

export function outputPreview(output: LightingOutputStatus | null | undefined) {
  if (output === undefined) return { source: 'waiting', label: 'Warte auf Senderstatus' } as const;
  if (!output) return { source: 'missing', label: 'Senderstatus fehlt' } as const;
  if (output.state === 'disabled') return { source: 'local', label: 'Lokale Vorschau' } as const;
  if (output.state === 'ready') return { source: 'waiting', label: 'Warte auf ersten DMX-Frame' } as const;
  if (output.state !== 'sending') return { source: 'missing', label: 'Ausgabe unterbrochen' } as const;
  if (output.frameStale) return { source: 'stale', label: 'DMX-Frame veraltet' } as const;
  const frame = output.lastFrame;
  if (!frame || output.lastSentMs == null || !output.sentFrames || frame.length !== MONITOR_PATCH.length) {
    return { source: 'missing', label: 'DMX-Frame fehlt' } as const;
  }
  const values = new Map<string, Rgbw16>();
  for (const { id, startAddress } of MONITOR_PATCH) {
    const spot = frame.find(item => item.startAddress === startAddress);
    if (spot?.id !== id) return { source: 'missing', label: 'DMX-Patch stimmt nicht überein' } as const;
    values.set(id, spot.values);
  }
  return { source: 'sent', label: output.transport === 'art-net' ? 'Art-Net · gesendet' : 'USB · gesendet', values } as const;
}

type Subscribe = (receive: (output: LightingOutputStatus | null) => void) => () => void;

export function observePreview(subscribe: Subscribe, setPreview: (preview: ReturnType<typeof outputPreview>) => void) {
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let lastSentMs: number | null = null;
  const stop = subscribe(output => {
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
