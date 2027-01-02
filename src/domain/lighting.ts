import { frequencyGain, playingBands, type PlayingSpectrum } from './frequency';
import { waveformBrightness, waveformEnergy } from './waveform';
import { phrasePalette, phraseColors, lightingBankStyle, fadeSpotColor, switchesWhite, WARM_WHITE } from './lighting-color';
import { musicalEnergy, type MusicalDeck, type MusicalMix } from './lighting-music';
import type { DjayMix, ProDjLinkEvent } from './events';

import { BACKTRUSS_SPOT_IDS, FRONTTRUSS_SPOT_IDS, type LightOutput, type RGBW } from './light-output';
export interface ParSpot extends LightOutput {
  id: string;
  side: 'left' | 'right' | 'back';
}
export type LightingPattern = 'fan' | 'groups' | 'all' | 'wash' | 'buildup';
export interface LightingProfile { stepBeats: number; fadeFraction: number; pulseStrength: number }
type TrussGains = readonly [front: number, back: number];
interface TrussFade { from: TrussGains; to: TrussGains; at: number; duration: number }

export function lightingProfile(mood: string | null, phrase: string | null, bank: string | null = null): LightingProfile {
  const calm = phrase?.startsWith('intro') || phrase?.startsWith('outro');
  const breakPhrase = phrase?.startsWith('break');
  const verse = phrase?.startsWith('verse') || phrase?.startsWith('bridge') || phrase === 'groove' || phrase === 'instrumental';
  const base = breakPhrase ? 4 : calm || verse ? 2 : 1;
  // Mood is a structural category, not an audio energy measurement.
  const category = mood?.toLowerCase();
  const multiplier = category === 'low' ? 2 : category === 'high' ? 0.5 : 1;
  const style = lightingBankStyle(bank);
  return { stepBeats: Math.max(1, Math.min(8, base * multiplier * style.stepMultiplier)),
    fadeFraction: Math.max(style.minFade, breakPhrase || calm ? 0.85 : verse ? 0.7 : 0.45),
    pulseStrength: (breakPhrase ? 0.08 : calm ? 0.25 : verse ? 0.55 : 1) * style.pulse };
}
export interface LightingSnapshot {
  dynamics?: MusicalDeck['dynamics'];
  spectrum?: PlayingSpectrum;
  channels?: Pick<DjayMix, 'from' | 'progress' | 'leftFader' | 'rightFader'>;
  crossfade?: {
    partnerCamelot?: string | null; partnerSpectrum?: PlayingSpectrum; from: number; to: number;
    progress: number; partnerColors: RGBW[]; partnerGains: TrussGains;
  };
  beatBrightness?: number;
  sectionCue?: boolean;
  whitePair?: number | null;
  profile: LightingProfile;
  phraseLevel: number;
  preparation?: {
    target: string;
    remaining: number | null;
    startBeat: number | null;
    fadeBeats: number;
    colors?: RGBW[];
  };
  pattern: LightingPattern;
  status: 'waiting' | 'synced' | 'paused';
  player: number | null;
  tempo: number | null;
  phrase: string | null;
  beatWithinBar: number | null;
  spots: ParSpot[];
  banks?: LightOutput[];
  headIntensity?: number;
  bankLevels?: number[];
  animation: {
    from: number[];
    bankFrom?: number[];
    colorFade?: { from: RGBW[]; at: number; duration: number };
    trussFade?: TrussFade;
    at: number;
    duration: number;
    frozenAt: number | null;
    transitionAt: number;
    transitionDuration: number;
  };
}

const DARK: RGBW = [0, 0, 0, 0];
const FRONT_TRUSS: TrussGains = [1, 0];
const BACK_ONLY: TrussGains = [0, 1];
const BACKTRUSS: TrussGains = [0.2, 1];
const BOTH_TRUSSES: TrussGains = [1, 1];

function trussTarget(phrase: string | null, relativeEnergy: number | null, current: TrussGains): TrussGains {
  // A drop brings both trusses in together even after an energy-based solo.
  if (phrase === 'drop') return BOTH_TRUSSES;
  // Retain the last solo inside a dead band to avoid toggling on small fluctuations.
  if (relativeEnergy !== null) {
    if (relativeEnergy <= -0.05) return BACK_ONLY;
    if (relativeEnergy >= 0.05) return FRONT_TRUSS;
    if (current === BACK_ONLY || current === FRONT_TRUSS) return current;
    return relativeEnergy < 0 ? BACK_ONLY : FRONT_TRUSS;
  }
  const kind = phrase?.toLowerCase().replace(/[-_\s]+/g, '');
  if (kind?.startsWith('chorus')) return BOTH_TRUSSES;
  if (kind?.startsWith('break') || kind?.startsWith('prechorus') || kind === 'buildup') return BACKTRUSS;
  return FRONT_TRUSS;
}

function trussGains(transition: TrussFade | undefined, now: number): TrussGains {
  if (!transition) return FRONT_TRUSS;
  const blend = fade(now - transition.at, transition.duration);
  const mix = (index: 0 | 1) => transition.from[index] * (1 - blend) + transition.to[index] * blend;
  return [mix(0), mix(1)];
}

// Phrase-driven looks; without structure, rotate every four bars using only
// observed beat positions. No random choices or additional timing source.
function selectPattern(phrase: string | null, step: number, beat: number): LightingPattern {
  if (phrase?.startsWith('intro') || phrase?.startsWith('outro')) return 'fan';
  if (phrase?.startsWith('break')) return 'wash';
  if (phrase === 'buildup' || phrase === 'prechorus') return 'buildup';
  if (phrase === 'drop') return 'all';
  if (phrase?.startsWith('chorus')) return beat % 2 === 1 ? 'all' : 'groups';
  if (phrase?.startsWith('verse') || phrase?.startsWith('bridge') || phrase === 'groove' || phrase === 'instrumental') return 'groups';
  return (['fan', 'groups', 'all'] as const)[Math.floor(step / 16) % 3]!;
}

function frontIntensity(pattern: LightingPattern, phrase: string | null, side: 'left' | 'right', index: number, step: number): number {
  if (pattern === 'all') return 1;
  if (pattern === 'wash') return 0.55;
  if (pattern === 'buildup') {
    const distanceFromCenter = side === 'left' ? 3 - index : index;
    // Open once, then keep the fan open while the rear chase doubles.
    return distanceFromCenter <= step ? 0.4 + 0.6 * Math.min(step / 7, 1) : 0;
  }
  if (pattern === 'groups') {
    // Alternate whole banks, then inner/outer pairs in the following bar.
    const active = Math.floor(step / 4) % 2 === 0
      ? (side === 'left' ? step % 2 === 0 : step % 2 === 1)
      : (index === 1 || index === 2) === (step % 2 === 0);
    return active ? 1 : 0;
  }
  const fan = [0, 1, 2, 3, 2, 1][step % 6]!;
  const outro = phrase?.startsWith('outro');
  const position = outro ? 3 - fan : fan;
  if (index !== (side === 'left' ? position : 3 - position)) return 0;
  return outro ? 0.45 : phrase?.startsWith('intro') ? 0.6 : 1;
}

function backtrussIntensity(pattern: LightingPattern, phrase: string | null, index: number, step: number): number {
  if (pattern === 'wash') return 0.3;
  const inner = index === 1 || index === 2;
  if (phrase === 'drop') return step % 4 === 0 ? 1 : 0.75;
  if (phrase?.startsWith('chorus') && pattern === 'groups') {
    // Answer the front accents with alternating centre and outside pairs.
    return inner === (step % 4 === 1) ? 0.85 : 0.2;
  }
  const chase = step % BACKTRUSS_SPOT_IDS.length;
  if (pattern === 'buildup' && step >= 4) {
    return index === chase || index === BACKTRUSS_SPOT_IDS.length - 1 - chase ? 0.85 : 0;
  }
  const level = phrase?.startsWith('outro') ? 0.35 : phrase?.startsWith('intro') ? 0.45 : 0.65;
  return pattern === 'all' || index === chase ? level : 0;
}

function rigColors(phrase: string | null, palette: readonly [RGBW, RGBW], energy?: number): RGBW[] {
  return [
    ...phraseColors(phrase, palette, energy),
    ...BACKTRUSS_SPOT_IDS.map((_, index) => phrase?.startsWith('break') ? WARM_WHITE : palette[index % 2]!)
  ];
}

// A djay announcement supplies a target but no reliable countdown. Only
// a contiguous rekordbox boundary can shape the outgoing bar.
function preparePhrase(music: MusicalDeck, energy: number, previous: LightingSnapshot['preparation']): LightingSnapshot['preparation'] {
  const { current, upcoming, upcomingPattern: target, remainingBeats: remaining } = music;
  if (!current?.role || !upcoming?.role || !target || current.kind === upcoming.kind ||
      music.restored || music.paused) return;
  const fadeBeats = upcoming.role === 'peak' ? 1 : upcoming.role === 'build' ? 1.5
    : upcoming.role === 'release' || upcoming.role === 'outro' ? 3 : 2;
  if (upcoming.source === 'djay') return { target, remaining: null, startBeat: null, fadeBeats };
  if (music.trackBeat === null || remaining === null || remaining < 1 || remaining > 4) return;
  const startBeat = music.trackBeat + remaining;
  // Respect the same downbeat latch as the main palette, including key changes.
  if (music.beatWithinBar !== 1) {
    const colors = previous?.startBeat === startBeat && previous.target === target ? previous.colors : undefined;
    return { target, remaining, startBeat, fadeBeats, colors };
  }
  const palette = phrasePalette(target, energy, music.bank, music.mood, music.playbackCamelot ?? music.originalCamelot, startBeat - 1);
  return { target, remaining, startBeat, fadeBeats, colors: rigColors(target, palette, energy) };
}

// Logical preview only. No clocks, network, DMX channels or hardware dependencies.
export class LightingPreview {
  private player: number | null = null;
  private source: string | null = null;
  private since = 0;
  private beatAt = -1;
  private beatKey: string | null = null;
  private beat: number | null = null;
  private from: number[] = [];
  private bankFrom: number[] = [];
  private duration = 500;
  private previousInterval: number | null = null;
  private frozenAt: number | null = null;
  private step = 0;
  private profile = lightingProfile(null, null);
  private activePhrase: string | null = null;
  private phraseLevel = 1;
  private preparation: LightingSnapshot['preparation'];
  private transitionAt = -1;
  private transitionDuration = 225;
  private effectStep = -1;
  private profileOrigin = 0;
  private pattern: LightingPattern = 'fan';
  private colors = rigColors(null, phrasePalette(null));
  private colorFade: LightingSnapshot['animation']['colorFade'];
  private trussFade: TrussFade | undefined;
  private beatBrightness: number | undefined;
  private sectionCue = false;
  private channels: LightingSnapshot['channels'];
  private crossfade: LightingSnapshot['crossfade'];
  private state: LightingSnapshot = this.render(null);

  apply(event: ProDjLinkEvent, music: MusicalDeck | null, mix: MusicalMix): void {
    const player = music?.player ?? null;
    const source = music?.source ? JSON.stringify(music.source) : null;
    // The adapter publishes master immediately before its confirmed downbeat.
    // Keep the outgoing frame until that beat instead of emitting a dark frame.
    const handoff = mix && this.player === mix.partner.player && this.source === JSON.stringify(mix.partner.source);
    if (handoff && !(event.type === 'beat' && event.payload.player === player)) return;
    if (!mix) {
      this.channels = undefined;
      this.crossfade = undefined;
    }
    if (player !== this.player || source !== this.source) {
      this.player = player;
      this.source = source;
      this.since = event.ms;
      this.beatAt = -1;
      this.beatKey = null;
      this.beat = null;
      this.from = [];
      this.bankFrom = [];
      this.channels = undefined;
      this.crossfade = undefined;
      this.step = 0;
      this.pattern = 'fan';
      this.profile = lightingProfile(null, null);
      this.activePhrase = null;
      this.phraseLevel = 1;
      this.preparation = undefined;
      this.effectStep = -1;
      this.profileOrigin = 0;
      this.frozenAt = null;
      this.colors = rigColors(null, phrasePalette(null));
      this.colorFade = undefined;
      this.trussFade = undefined;
      this.beatBrightness = undefined;
      this.sectionCue = false;
    }
    const paused = music?.paused ?? false;
    if (event.type === 'structure' && event.payload.player === player && this.preparation &&
        (this.preparation.target !== music?.upcomingPattern || this.preparation.remaining !== music?.remainingBeats)) {
      this.preparation = undefined;
      this.phraseLevel = 1;
    }
    if (paused && this.frozenAt === null) {
      this.frozenAt = event.ms;
      // Preserve the visible tint while paused, discard untimed announcements.
      if (this.preparation?.remaining === null) this.preparation = undefined;
      this.sectionCue = false;
    }
    // Resume waits for the next real beat; it never invents chase steps.
    if (music && event.type === 'beat' && (!paused || music.beatWithinBar === null) && event.payload.player === player &&
        event.ms >= this.since && event.ms > this.beatAt && music.beatAt === event.ms) {
      const beat = music.beatWithinBar;
      const key = `${beat}:${music.trackBeat}`;
      if (beat === null) {
        this.beat = null;
        this.preparation = undefined;
        this.phraseLevel = 1;
        this.effectStep = -1;
        this.channels = undefined;
        this.crossfade = undefined;
        this.beatKey = null;
        this.beatAt = event.ms;
        this.beatBrightness = undefined;
        this.sectionCue = false;
        this.trussFade = undefined;
      } else if (key !== this.beatKey) {
        if (this.trussFade && this.frozenAt !== null) {
          this.trussFade = { ...this.trussFade, at: this.trussFade.at + event.ms - this.frozenAt };
        }
        const peak = music.previousBeatPeakDb;
        // Use the previous beat over a limited dB range, then smooth beat-to-beat.
        const level = peak === null ? undefined : 0.2 + 0.8 * Math.max(0, Math.min(1, (peak + 48) / 42));
        this.beatBrightness = level === undefined || this.beatBrightness === undefined ? level : (this.beatBrightness + level) / 2;
        this.sectionCue = false;
        // Without BPM, use two consistent, consecutive intervals for animation only.
        // Never advance the sequence or publish an inferred tempo.
        const tempo = music.beatTempo;
        const interval = event.ms - this.beatAt;
        const consecutive = this.beat !== null && beat === this.beat % 4 + 1 &&
          (music.trackBeat === null || music.trackBeat === this.step + 2);
        const measured = !tempo && !music.restored && this.frozenAt === null && consecutive &&
          interval >= 250 && interval <= 1000 ? interval : null;
        const previous = this.previousInterval;
        this.previousInterval = measured;
        this.duration = tempo != null && tempo > 0 ? 60000 / tempo
          : measured !== null && previous !== null && Math.abs(measured - previous) <= previous * 0.1
            ? (measured + previous) / 2 : 500;
        this.step = music.trackBeat === null ? (this.beat === null ? beat - 1 : this.step + 1) : music.trackBeat - 1;
        const prepared = this.frozenAt === null ? this.preparation : undefined;
        const confirmed = prepared && prepared.target === music.patternKey && !music.restored &&
          (prepared.startBeat === null
            ? music.current?.source === 'djay' && music.sectionChangeOffsetMs !== null
            : music.current?.source === 'rekordbox' && prepared.startBeat === music.trackBeat && prepared.remaining === 1);
        const oldProfile = this.profile;
        const oldPhrase = this.activePhrase;
        let trussChanged = false;
        let energy = 0.5;
        if (beat === 1) {
          this.activePhrase = music.patternKey;
          const sample = musicalEnergy(music, event.ms);
          energy = sample.energy ?? 0.5;
          const current = this.trussFade?.to ?? FRONT_TRUSS;
          const target = trussTarget(this.activePhrase, sample.relative, current);
          if (target !== current) {
            trussChanged = true;
            this.trussFade = {
              from: trussGains(this.trussFade, event.ms), to: target, at: event.ms, duration: this.duration
            };
          }
          this.profile = lightingProfile(music.mood, this.activePhrase, music.bank);
          const palette = phrasePalette(this.activePhrase, energy,
            music.bank, music.mood, music.playbackCamelot ?? music.originalCamelot, this.step);
          const colors = rigColors(this.activePhrase, palette, energy);
          // Keep the colour fade running across movement steps, even for temporarily dark spots.
          if (colors.some((color, i) => color.some((value, c) => value !== this.colors[i]![c]))) {
            this.colorFade = this.beat === null ? undefined : {
              from: lightingFrame(this.state, event.ms).spots.map(spot => spot.color),
              at: event.ms, duration: this.duration * (confirmed ? prepared.fadeBeats : 2)
            };
            this.colors = colors;
          }
          this.sectionCue = music.sectionChangeOffsetMs !== null;
        }
        this.preparation = preparePhrase(music, energy, prepared);
        const remaining = this.preparation?.remaining;
        this.phraseLevel = remaining == null ? 1 : music.upcoming?.role === 'build'
          ? [1, 0.85, 0.9, 1][4 - remaining]!
          : 0.7 + 0.3 * (remaining - 1) / 3;
        // Only the lead beat samples the partner. Never borrow its transient cue,
        // pulse or white accent. Unknown sections have no invented palette.
        // Level information remains useful even when one phrase is unknown.
        this.channels = mix && (mix.leftFader != null || mix.rightFader != null)
          ? { from: mix.from, progress: mix.progress, leftFader: mix.leftFader, rightFader: mix.rightFader }
          : undefined;
        const partner = mix?.partner;
        // Latch the partner on entry and then only on the leader's downbeat.
        const partnerCamelot = beat !== 1 && this.crossfade
          ? this.crossfade.partnerCamelot : partner?.playbackCamelot ?? partner?.originalCamelot;
        this.crossfade = mix && mix.progress >= 0.1 && music.current?.role && partner?.current?.role &&
          partner.beatWithinBar != null && partner.beatAt != null && Math.abs(event.ms - partner.beatAt) < 2000
          ? { from: mix.from, to: mix.from === 1 ? 2 : 1, progress: mix.progress,
              partnerCamelot,
              partnerColors: rigColors(partner.patternKey, phrasePalette(partner.patternKey,
                musicalEnergy(partner, event.ms).energy ?? 0.5, partner.bank, partner.mood, partnerCamelot, (partner.trackBeat ?? 1) - 1)),
              partnerGains: trussTarget(partner.patternKey, null, FRONT_TRUSS) }
          : undefined;
        const profileChanged = oldPhrase !== this.activePhrase || JSON.stringify(oldProfile) !== JSON.stringify(this.profile);
        if (profileChanged || (this.effectStep < 0 && this.activePhrase !== null)) this.profileOrigin = this.step;
        const effectStep = Math.max(0, Math.floor((this.step - this.profileOrigin) / this.profile.stepBeats));
        if (effectStep !== this.effectStep || profileChanged) {
          this.bankFrom = this.effectStep < 0 ? [] : this.state.bankLevels ?? [];
          this.from = this.effectStep < 0 ? [] : this.state.spots.map(spot => spot.intensity);
          this.effectStep = effectStep;
          this.transitionAt = event.ms;
          const movementBeats = this.profile.stepBeats * this.profile.fadeFraction;
          this.transitionDuration = this.duration * (trussChanged ? Math.min(1, movementBeats) : movementBeats);
          this.pattern = selectPattern(this.activePhrase, this.step, effectStep % 4 + 1);
        }
        this.frozenAt = null;
        this.beat = beat;
        this.beatKey = key;
        this.beatAt = event.ms;
      }
    }
    if (this.crossfade) this.crossfade.partnerSpectrum = mix?.partner.spectrum;
    this.state = this.render(music);
  }

  snapshot(): LightingSnapshot {
    const { dynamics, ...state } = this.state;
    return { ...structuredClone(state), dynamics: dynamics ? { ...dynamics } : null };
  }

  private render(music: MusicalDeck | null): LightingSnapshot {
    const player = music?.player ?? null;
    const paused = music?.paused ?? false;
    const phrase = music?.patternKey ?? null;
    // On beats one and three, move the accent one mirrored pair outwards.
    const highlight = this.activePhrase?.startsWith('chorus') || this.activePhrase === 'drop';
    const bar = Math.floor(Math.max(0, this.step - this.profileOrigin) / 4);
    const whitePair = highlight && (this.beat === 1 || this.beat === 3)
      ? 3 - ((bar % 2) * 2 + (this.beat === 3 ? 1 : 0)) : null;
    const synced = player !== null && this.beat !== null;
    const step = Math.max(0, this.effectStep);
    const front: ParSpot[] = (['left', 'right'] as const).flatMap(side => FRONTTRUSS_SPOT_IDS[side].map((id, index) => ({
      id, side,
      color: this.colors[(side === 'left' ? 0 : 4) + index]!,
      intensity: synced ? frontIntensity(this.pattern, this.activePhrase, side, index, step) : 0
    })));
    return {
      ...(music?.spectrum ? { spectrum: music.spectrum } : {}),
      ...(this.channels ? { channels: this.channels } : {}),
      ...(this.crossfade ? { crossfade: this.crossfade } : {}),
      dynamics: music?.dynamics ? { ...music.dynamics } : null,
      beatBrightness: this.beatBrightness,
      sectionCue: this.sectionCue,
      whitePair,
      profile: this.profile,
      phraseLevel: this.phraseLevel,
      ...(this.preparation ? { preparation: this.preparation } : {}),
      pattern: this.pattern,
      status: !synced ? 'waiting' : paused ? 'paused' : 'synced',
      player,
      tempo: music?.masterTempo ?? null,
      phrase,
      beatWithinBar: this.beat,
      // Midtruss alternates paired accents, the second rear bank runs in reverse.
      bankLevels: Array.from({ length: 8 }, (_, slot) => {
        if (!synced) return 0;
        const mid = slot < 4;
        if (this.pattern === 'wash') return mid ? 0.22 : 0.35;
        const accent = mid ? (slot === 1 || slot === 2) === (step % 2 === 0) : slot - 4 === 3 - step % 4;
        return accent ? (mid ? 0.65 : 0.75) : 0;
      }),
      animation: { bankFrom: this.bankFrom, from: this.from, colorFade: this.colorFade, trussFade: this.trussFade, at: this.beatAt, duration: this.duration, frozenAt: this.frozenAt, transitionAt: this.transitionAt, transitionDuration: this.transitionDuration },
      spots: [...front, ...BACKTRUSS_SPOT_IDS.map((id, index): ParSpot => ({
        id, side: 'back', color: this.colors[front.length + index]!,
        intensity: synced ? backtrussIntensity(this.pattern, this.activePhrase, index, step) : 0
      }))]
    };
  }
}

// Musical accents follow the reported bar position, not detected drums.
export function barAccent(phrase: string | null, beat: number | null): number {
  if (beat === null || beat < 1 || beat > 4) return 1;
  const kind = phrase?.toLowerCase();
  const levels = kind?.startsWith('break') || kind?.startsWith('intro') || kind?.startsWith('outro')
    ? [1, 0.94, 0.97, 0.94]
    : kind?.startsWith('verse') || kind?.startsWith('bridge')
      ? [1, 0.85, 0.93, 0.85]
      : kind?.startsWith('chorus') ? [1, 0.82, 0.95, 0.82] : [1, 0.8, 0.8, 0.8];
  return levels[beat - 1]!;
}

function fade(elapsed: number, duration: number): number {
  const t = Math.max(0, Math.min(1, elapsed / duration));
  return t * t * (3 - 2 * t);
}

// Scale both contributions before normalizing the visual blend. Retain the
// sum as a dimmer so lowering both channels cannot brighten the scene.
function channelBlend(amount: number, from: number, to: number) {
  if (from === to) return { amount, level: from };
  const incoming = amount * to;
  const level = (1 - amount) * from + incoming;
  return { amount: level > 0 ? incoming / level : amount, level };
}

export function lightingPosition(state: LightingSnapshot, timeMs: number): number | null {
  const track = state.dynamics;
  if (!track) return null;
  const elapsed = Math.max(0, (state.animation.frozenAt ?? timeMs) - track.at);
  return track.positionMs + (track.playing ? elapsed * track.rate : 0);
}

// Pure event-time sampling shared by live and replay. A missing next beat fades
// the last pulse out; it cannot advance the fan or synthesize beats.
export function lightingFrame(state: LightingSnapshot, timeMs: number): LightingSnapshot {
  if (state.status === 'waiting') return { ...state, banks: [], headIntensity: 0, spots: state.spots.map(spot => ({ ...spot, color: DARK, intensity: 0 })) };
  const { from, colorFade, at, duration, frozenAt, transitionAt, transitionDuration } = state.animation;
  const now = frozenAt ?? timeMs;
  const [frontGain, backGain] = trussGains(state.animation.trussFade, now);
  const phase = Math.max(0, (now - at) / duration);
  const smooth = fade(now - transitionAt, transitionDuration);
  const colorBlend = colorFade ? fade(now - colorFade.at, colorFade.duration) : 1;
  const pulse = (1 - state.profile.pulseStrength * Math.min(1, phase)) * Math.max(0, Math.min(1, 2 - phase));
  const dynamics = state.dynamics;
  const position = lightingPosition(state, timeMs);
  const dynamicsLevel = state.beatBrightness ?? (dynamics && position !== null
    ? waveformBrightness(dynamics.waveform, position) * (0.8 + 0.2 * waveformEnergy(dynamics.waveform, position))
    : 1);
  const bands = playingBands(state.spectrum, now);
  const mix = state.crossfade;
  const partnerBands = playingBands(mix?.partnerSpectrum, now);
  const channels = state.channels;
  const fromLevel = (channels?.from === 1 ? channels.leftFader : channels?.rightFader) ?? 1;
  const toLevel = (channels?.from === 1 ? channels.rightFader : channels?.leftFader) ?? 1;
  const progress = channels?.progress ?? mix?.progress ?? 0;
  const blend = channelBlend(fade(progress - 0.25, 0.65), fromLevel, toLevel);
  const accent = barAccent(state.phrase, state.beatWithinBar);
  // Keep the quiet wash and the opening build clear of full-rig flashes.
  const cueStrength = state.sectionCue && state.pattern !== 'wash' && state.pattern !== 'buildup' ? Math.max(0, 1 - phase * 2) : 0;
  const white = state.whitePair != null ? fade(phase, 0.16) * (1 - fade(phase - 0.8, 0.2)) : 0;
  const banks: LightOutput[] = [];
  const spots = state.spots.map((target, index) => {
    let intensity = ((from[index] ?? 0) * (1 - smooth) + target.intensity * smooth) * pulse * accent;
    const back = target.side === 'back';
    const pair = back ? index - 8 : Math.min(index, 7 - index);
    let color = target.color;
    if (colorFade && colorBlend < 1) {
      const previous = colorFade.from[index] ?? color;
      // Stagger emitter changes from the centre so a wash never blacks out all eight spots together.
      const switching = switchesWhite(previous, color);
      const blend = switching
        ? fade(now - colorFade.at - (3 - pair) * colorFade.duration / 4, colorFade.duration / 4)
        : colorBlend;
      color = fadeSpotColor(previous, color, blend);
    }
    // Hint at the next palette without switching emitters, movement or
    // trusses. The current beat can advance the blend by at most one step.
    const plan = state.preparation;
    const hint = plan?.colors?.[index];
    if (hint && plan?.remaining && plan.remaining <= 3 && !switchesWhite(color, hint)) {
      const amount = (3 - plan.remaining + fade(phase, 1)) / 3;
      color = fadeSpotColor(color, hint, 0.3 * amount);
    }
    let gain = back ? backGain : frontGain;
    let spectral = frequencyGain(bands, back, pair, phase);
    if (mix) {
      // Interpolate in sweep order even after the clock changes hands. Stagger
      // white/RGB switches so all emitters never cross black at the same time.
      const other = mix.partnerColors[index]!;
      const outgoing = state.player === mix.from;
      const stagger = switchesWhite(color, other) ? pair * 0.04 : 0;
      const amount = stagger && fromLevel > 0 && toLevel > 0
        ? channelBlend(fade(mix.progress - 0.25 - stagger, 0.65 - stagger), fromLevel, toLevel).amount
        : blend.amount;
      color = outgoing ? fadeSpotColor(color, other, amount) : fadeSpotColor(other, color, amount);
      const weight = outgoing ? blend.amount : 1 - blend.amount;
      spectral += (frequencyGain(partnerBands, back, pair, phase) - spectral) * weight;
      gain += (mix.partnerGains[back ? 1 : 0] - gain) * weight;
    }
    if (!back && white && pair === state.whitePair) {
      color = fadeSpotColor(color, WARM_WHITE, white);
      intensity = Math.max(intensity, 0.8 * white * accent);
    }
    const level = dynamicsLevel * state.phraseLevel * spectral * blend.level;
    if (back && state.bankLevels) {
      // Share palette and musical timing, but keep separate envelopes even during front/back solos.
      for (const slot of [pair, pair + 4]) {
        const previous = state.animation.bankFrom?.[slot] ?? 0;
        const value = previous + (state.bankLevels[slot]! - previous) * smooth;
        banks[slot] = { color, intensity: Math.max(value * pulse * accent, cueStrength) * level };
      }
    }
    return { ...target, color, intensity: Math.max(intensity, cueStrength) * level * gain };
  });
  // Equal weight per truss so the larger front row cannot dominate the stationary heads.
  const peak = (row: LightOutput[]) => Math.max(0, ...row.map(light => light.intensity));
  const headIntensity = 0.35 * (peak(spots.slice(0, 8)) + peak(spots.slice(8))
    + peak(banks.slice(0, 4)) + peak(banks.slice(4))) / 4;
  return { ...state, spots, banks, headIntensity };
}
