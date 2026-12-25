import { z } from 'zod';

const ipAddressSchema = z.union([z.ipv4(), z.ipv6()]);

export const payloadEnvelopeSchema = z.object({
  type: z.string(),
  version: z.literal(2),
  restored: z.literal(true).optional(),
  ms: z.number().int().nonnegative(),
  payload: z.unknown()
});

export const deviceEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('device'),
  payload: z.object({
    active: z.boolean(),
    address: ipAddressSchema.nullable().optional(),
    mac: z.mac().optional(),
    name: z.string(),
    player: z.number().int().positive()
  })
});

export const beatEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('beat'),
  payload: z.object({
    // Both positions are 1-based; null means the player cannot report one.
    beatWithinBar: z.number().int().min(1).max(4).nullable(),
    trackBeat: z.number().int().positive().nullable(),
    master: z.boolean().nullable().optional(),
    onAir: z.boolean().nullable().optional(),
    section: z.string().nullable().optional(),
    upcomingSection: z.string().nullable().optional(),
    sectionChangeOffsetMs: z.number().int().min(-40).max(40).optional(),
    previousBeatPeakDb: z.number().optional(),
    player: z.number().int().positive(),
    tempo: z.number().nullable().optional()
  })
});

// beat-link's OnAirListener exposes the channel set, without sender identity.
export const onAirEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('onAir'),
  payload: z.object({
    channels: z.array(z.number().int().min(1).max(6)).refine(channels => new Set(channels).size === channels.length).nullable()
  })
});
export type OnAirEvent = z.infer<typeof onAirEventSchema>;

// Mixer status is distinct from a deck beat and from Beat FX settings.
export const mixerEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('mixer'),
  payload: z.object({
    player: z.number().int().positive(),
    bpm: z.number().positive().nullable(),
    tempo: z.number().positive().nullable(),
    pitchPercent: z.number().nullable(),
    master: z.boolean().nullable(),
    synced: z.boolean().nullable(),
    beatWithinBar: z.number().int().min(1).max(4).nullable(),
    beatMeaningful: z.boolean().nullable(),
    masterHandoff: z.number().int().nonnegative().nullable()
  })
});
export type MixerEvent = z.infer<typeof mixerEventSchema>;

// Optional beat-sampled OSC context. The IDs belong to the two adapter tracks.
const faderLevel = z.number().min(0).max(1);
const djayMixSchema = z.object({
  from: z.union([z.literal(1), z.literal(2)]),
  leftId: z.number().int().positive(), rightId: z.number().int().positive(),
  progress: faderLevel,
  leftFader: faderLevel.optional(),
  rightFader: faderLevel.optional()
});
export type DjayMix = z.infer<typeof djayMixSchema>;

export const masterEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('master'),
  payload: z.object({
    player: z.number().int().positive().nullable(),
    tempo: z.number().positive().nullable(),
    bpm: z.number().positive().nullable(),
    pitchPercent: z.number().nullable(),
    beatWithinBar: z.number().int().min(1).max(4).nullable(),
    synced: z.boolean().nullable(),
    bpmOnlySynced: z.boolean().nullable(),
    handoff: z.number().int().positive().nullable(),
    djayMix: djayMixSchema.optional()
  })
});
export type MasterEvent = z.infer<typeof masterEventSchema>;

export const diagnosticsEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('diagnostics'),
  payload: z.object({
    running: z.boolean(),
    address: ipAddressSchema.nullable(),
    interfaceName: z.string().nullable(),
    interfaceLabel: z.string().nullable(),
    player: z.number().int().positive().nullable(),
    sendingStatus: z.boolean().nullable(),
    interfaces: z.array(z.object({ name: z.string(), label: z.string(), addresses: z.array(ipAddressSchema) })),
    lastPackets: z.array(z.object({ address: ipAddressSchema, receivedAt: z.number().int().nonnegative(),
      kind: z.enum(['Announce', 'Beat', 'Status', 'On-Air']) })).optional(),
    statuses: z.array(z.object({ player: z.number().int().positive(), receivedAt: z.number().int().nonnegative() }))
  })
});
export type DiagnosticsEvent = z.infer<typeof diagnosticsEventSchema>;

export const cueSchema = z.object({
  comment: z.string().default(''),
  ms: z.number().int().nonnegative()
});

export const sourceSchema = z.object({
  id: z.number().int().positive(),
  player: z.number().int().positive(),
  slot: z.string().min(1)
});

export const trackEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('track'),
  payload: z.object({
    album: z.string().nullable().optional(),
    keyName: z.string().nullable().optional(),
    artist: z.string().nullable().optional(),
    cues: z.array(cueSchema).default([]),
    duration: z.number().int().nonnegative().nullable().optional(),
    media: z.string().nullable().optional(),
    player: z.number().int().positive(),
    source: sourceSchema.nullable(),
    tempo: z.number().nullable().optional(),
    title: z.string().nullable().optional(),
    year: z.number().int().nullable().optional()
  })
});

const packedBands = z.number().int().min(0).max(0xffffff);
export const positionEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('position'),
  payload: z.object({
    player: z.number().int().positive(),
    source: sourceSchema,
    positionMs: z.number().int().nonnegative().nullable(),
    spectrumWindow: z.object({ startMs: z.number().int().nonnegative().multipleOf(50), levels: z.array(packedBands).min(1).max(30) }).optional(),
    liveBpm: z.number().positive().nullable().optional(),
    playbackKey: z.number().int().min(0).max(23).nullable().optional(),
    playbackStatus: z.enum(['playing', 'paused', 'cued', 'ended', 'stopped', 'unknown']).optional()
  })
});

export const phraseSchema = z.object({
  startBeat: z.number().int().positive(),
  beats: z.number().int().nonnegative(),
  kind: z.string()
});

const waveformSchema = z.object({ sampleMs: z.literal(50), heights: z.array(z.number().int().min(0).max(31)).min(1).max(144000) });
export const libraryAssetsSchema = trackEventSchema.shape.payload.pick({
  album: true, keyName: true, year: true, tempo: true
}).extend({
  jpg: z.string().max(4 * 1024 * 1024).optional(),
  spectrum: z.object({ sampleMs: z.literal(50), levels: z.array(packedBands).min(1).max(144000) }).optional(),
  waveform: waveformSchema.optional()
});

export const structureEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('structure'),
  payload: z.object({
    source: sourceSchema,
    bank: z.string(),
    library: libraryAssetsSchema.optional(),
    cachedBank: z.object({
      bank: z.enum(['cool', 'natural', 'hot', 'subtle', 'warm', 'vivid', 'club-1', 'club-2']),
      origin: z.literal('sqlite'),
      masterDbId: z.number().int(),
      songId: z.number().int(),
      snapshotSha256: z.string().regex(/^[a-f0-9]{64}$/),
      macroSnapshotSha256: z.string().regex(/^[a-f0-9]{64}$/)
    }).optional(),
    mood: z.string(),
    phrases: z.array(phraseSchema),
    player: z.number().int().positive()
  })
});

export const artEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('art'),
  payload: z.object({
    source: sourceSchema,
    jpg: z.string().nullable(),
    player: z.number().int().positive()
  })
});

export const sysEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('sys'),
  payload: z.object({
    code: z.number().int(),
    msg: z.string()
  })
});

export const errorEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('error'),
  payload: z.object({
    code: z.number().int().optional(),
    error: z.string().optional(),
    message: z.string().optional()
  })
});

export const waveformDataEventSchema = payloadEnvelopeSchema.extend({
  type: z.literal('waveformData'),
  payload: z.object({
    player: z.number().int().positive(), source: sourceSchema,
    data: waveformSchema.nullable()
  })
});

export const ignoredEventSchema = payloadEnvelopeSchema.extend({
  type: z.enum(['waveform', 'grid', 'phrase', 'cue'])
});

export const prodjLinkEventSchema = z.discriminatedUnion('type', [
  deviceEventSchema,
  mixerEventSchema,
  masterEventSchema,
  diagnosticsEventSchema,
  onAirEventSchema,
  beatEventSchema,
  trackEventSchema,
  structureEventSchema,
  artEventSchema,
  positionEventSchema,
  sysEventSchema,
  errorEventSchema,
  waveformDataEventSchema,
  ignoredEventSchema
]);

export type WaveformDataEvent = z.infer<typeof waveformDataEventSchema>;
export type TrackSource = z.infer<typeof sourceSchema>;

export type ProDjLinkEvent = z.infer<typeof prodjLinkEventSchema>;
export type DeviceEvent = z.infer<typeof deviceEventSchema>;
export type BeatEvent = z.infer<typeof beatEventSchema>;
export type TrackEvent = z.infer<typeof trackEventSchema>;
export type StructureEvent = z.infer<typeof structureEventSchema>;
export type PositionEvent = z.infer<typeof positionEventSchema>;
export type ArtEvent = z.infer<typeof artEventSchema>;
export type SysEvent = z.infer<typeof sysEventSchema>;
export type ErrorEvent = z.infer<typeof errorEventSchema>;

export class EventParser {
  parse(input: unknown): ProDjLinkEvent {
    return prodjLinkEventSchema.parse(input);
  }

  parseMany(input: unknown[]): ProDjLinkEvent[] {
    return input.map((event) => this.parse(event));
  }
}
