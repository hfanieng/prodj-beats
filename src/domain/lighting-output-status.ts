import type { GridStatus } from './live-beatgrid';
import type { OscMatchGrade } from './osc-identification';
import type { Rgbw16 } from './fixture-profile';
import type { DmxControlState } from './dmx-control';
import type { LightingPatch } from './lighting-patch';

import type { SpotOneLook } from './purelight-muvy-spotone';

export interface SentFixture {
  id: string;
  startAddress: number;
  values: Rgbw16;
  spotOne?: SpotOneLook;
}

export interface DjayLightingInput {
  deckLevelsDb: (number | null)[];
  crossfader: number | null;
  deck1: { section: string | null; nextSection: string | null };
  decks?: DjayDeckReadout[];
}

export interface DjayDeckReadout {
  matchGrade?: OscMatchGrade;
  beatgrid?: GridStatus;
  bar: number | null;
  beat: number | null;
  section: string | null;
  nextSection: string | null;
  lineFader: number | null;
  observedSections?: ObservedSongSection[];
}

export interface ObservedSongSection {
  startMs: number;
  endMs: number;
  kind: string;
}

export interface LightingOutputStatus {
  transport: 'art-net' | 'usb';
  device: string;
  address: string | null;
  universe: number;
  secondaryTarget?: { device: string; address: string; universe: number };
  state: 'disabled' | 'ready' | 'sending' | 'error' | 'closed';
  sentFrames: number;
  lastSentMs: number | null;
  frameStale?: boolean;
  rigRevision?: string;
  error: string | null;
  /** Last successful transport payload, not a device acknowledgement or preview values. */
  lastFrame: SentFixture[] | null;
  patch?: LightingPatch;
  djayInput?: DjayLightingInput;
  dmx?: {
    control: DmxControlState;
    loopback: { lastFrame: SentFixture[] | null; failed: boolean };
  };
}
