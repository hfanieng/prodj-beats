import type { LightingOutputStatus } from '../domain/lighting-output-status';
import { z } from 'zod';
import { dmxControlSchema, type DmxCommand } from '../domain/dmx-control';
import { maxRigFixtures, rigFixtureNameLimit } from '../domain/rig-patch-draft';
import { RIG_POSITIONS } from '../domain/rig';
import { spotOneAimSchema, spotOneLookSchema } from '../domain/purelight-muvy-spotone';
import { artNetUniverseSchema } from '../domain/art-net-discovery';

const value16 = z.number().int().min(0).max(65535);
const patchEntry = z.object({ id: z.string().min(1).max(rigFixtureNameLimit), startAddress: z.number().int().min(1).max(505) });
const sentFrame = z.array(patchEntry.extend({ values: z.tuple([value16, value16, value16, value16]), spotOne: spotOneLookSchema.optional() }))
  .max(maxRigFixtures).nullable();
const statusSchema = z.object({
  transport: z.enum(['art-net', 'usb']).default('art-net'),
  device: z.string(), address: z.string().nullable(), universe: z.number().int().min(0).max(32767),
  secondaryTarget: z.object({ device: z.string(), address: z.ipv4(), universe: artNetUniverseSchema }).optional(),
  state: z.enum(['disabled', 'ready', 'sending', 'error', 'closed']),
  sentFrames: z.number().int().nonnegative(), lastSentMs: z.number().nullable(), error: z.string().nullable(),
  lastFrame: sentFrame,
  patch: z.array(patchEntry.extend({
    automaticSlot: z.number().int().min(0).max(7).optional(),
    sourceId: z.enum(RIG_POSITIONS).optional(), positionName: z.string().min(1).max(rigFixtureNameLimit).optional(),
    universe: artNetUniverseSchema.optional(), spotOneAim: spotOneAimSchema.optional()
  })).max(maxRigFixtures).optional(),
  rigRevision: z.uuid().optional(),
  frameStale: z.boolean().optional(),
  dmx: z.object({ control: dmxControlSchema, loopback: z.object({ lastFrame: sentFrame, failed: z.boolean() }) }).optional(),
  djayInput: z.object({
    deckLevelsDb: z.array(z.number().nullable()).length(4),
    crossfader: z.number().min(0).max(1).nullable(),
    deck1: z.object({ section: z.string().nullable(), nextSection: z.string().nullable() }),
    decks: z.array(z.object({
      bar: z.number().int().positive().nullable(), beat: z.number().int().min(1).max(4).nullable(),
      section: z.string().nullable(), nextSection: z.string().nullable(), lineFader: z.number().min(0).max(1).nullable(),
      observedSections: z.array(z.object({
        startMs: z.number().int().nonnegative(), endMs: z.number().int().positive(), kind: z.string()
      }).refine(section => section.endMs > section.startMs)).max(128).optional()
    })).length(4).optional()
  }).optional()
});

export async function readLightingOutput(signal: AbortSignal): Promise<LightingOutputStatus> {
  const response = await fetch('/api/lighting-output', { signal });
  if (!response.ok) throw new Error('Lighting output status unavailable');
  return statusSchema.parse(await response.json());
}

/** Browser EventSource owns reconnection for the sender's shared status. */
export function observeLightingOutput(update: (status: LightingOutputStatus | null) => void,
  create = (url: string) => new EventSource(url)): () => void {
  const source = create('/api/lighting-output/events');
  let stopped = false;
  source.onmessage = event => {
    if (stopped) return;
    try {
      const status = statusSchema.parse(JSON.parse(event.data));
      update(status);
    } catch { update(null); }
  };
  source.onerror = () => { if (!stopped) update(null); };
  return () => { stopped = true; source.onmessage = null; source.onerror = null; source.close(); };
}

export async function sendDmxCommand(command: DmxCommand): Promise<void> {
  const response = await fetch('/api/lighting-output/control', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command), signal: AbortSignal.timeout(3000)
  }).catch(() => { throw new Error('DMX-Sender nicht erreichbar. Prüfe die Verbindung.'); });
  if (response.status === 409) throw new Error('Wähle „Manuell“, um Spot- und Gruppenregler zu bedienen.');
  if (!response.ok) throw new Error('Änderung konnte nicht übernommen werden.');
}
