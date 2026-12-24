import type { StructureEvent } from '../domain/events';

// PSSI layout and mask: https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html#_song_structure_tag
const mask = [0xcb, 0xe1, 0xee, 0xfa, 0xe5, 0xee, 0xad, 0xee, 0xe9, 0xd2, 0xe9, 0xeb, 0xe1, 0xe9, 0xf3, 0xe8, 0xe9, 0xf4, 0xe1];
const moods = ['', 'high', 'mid', 'low'];
const banks = ['default', 'cool', 'natural', 'hot', 'subtle', 'warm', 'vivid', 'club-1', 'club-2'];
const kinds = [[], ['', 'intro', 'up', 'down', '', 'chorus', 'outro'],
  ['', 'intro', 'verse-1', 'verse-2', 'verse-3', 'verse-4', 'verse-5', 'verse-6', 'bridge', 'chorus', 'outro'],
  ['', 'intro', 'verse-1', 'verse-1b', 'verse-1c', 'verse-2', 'verse-2b', 'verse-2c', 'bridge', 'chorus', 'outro']];

type PhraseStructure = Omit<StructureEvent['payload'], 'player' | 'source'>;

export function decodePssi(tag: Buffer, requireComplete: boolean) {
  if (tag.length < 32) return;
  const entryBytes = tag.readUInt32BE(12);
  const count = tag.readUInt16BE(16);
  if (entryBytes !== 24 || tag.length < 32 + count * entryBytes) return;
  const body = Buffer.from(tag.subarray(18));
  if (body.readUInt16BE(0) > 20) {
    for (let i = 0; i < body.length; i++) body[i] ^= (mask[i % mask.length] + count) & 0xff;
  }
  const mood = body.readUInt16BE(0);
  if (!moods[mood]) return;
  const endBeat = body.readUInt16BE(8);
  const bank = banks[body[12]] ?? 'default';
  const sourceKinds: number[] = [];
  const phrases: PhraseStructure['phrases'] = [];
  for (let index = 0; index < count; index++) {
    const offset = 14 + index * entryBytes;
    const startBeat = body.readUInt16BE(offset + 2);
    const end = index === count - 1 ? endBeat : body.readUInt16BE(offset + entryBytes + 2);
    if (startBeat > 0 && end > startBeat) {
      const code = body.readUInt16BE(offset + 4);
      sourceKinds.push(code);
      phrases.push({ startBeat, beats: end - startBeat, kind: kinds[mood][code] || 'unknown' });
    }
  }
  if (requireComplete && (!count || phrases.length !== count)) return;
  return { structure: { mood: moods[mood], bank, phrases }, sourceKinds, endBeat };
}

export function anlzSections(raw: Buffer) {
  if (raw.length < 12 || raw.toString('latin1', 0, 4) !== 'PMAI') return;
  const start = raw.readUInt32BE(4);
  const end = raw.readUInt32BE(8);
  if (start < 12 || start > end || end > raw.length) return;
  const sections: Buffer[] = [];
  for (let offset = start; offset < end;) {
    if (offset + 12 > end) return;
    const length = raw.readUInt32BE(offset + 8);
    if (length < 12 || offset + length > end) return;
    const section = raw.subarray(offset, offset + length);
    sections.push(section);
    offset += length;
  }
  return sections;
}

/** 0.28.5 misreads the nested PSSI body. Leave other sections to its ANLZ parser. */
export function separateSongStructure(raw: Buffer, { requireComplete = false } = {}): {
  remainder: Buffer; structure?: PhraseStructure;
} {
  const tags = anlzSections(raw);
  if (!tags) return { remainder: raw };
  const sections: Buffer[] = [];
  let structure: PhraseStructure | undefined;
  let separated = false;
  for (const section of tags) {
    const length = section.length;
    if (section.toString('latin1', 0, 4) === 'PSSI') {
      if (requireComplete && (separated || length < 32)) return { remainder: raw };
      if (length >= 32) structure ??= decodePssi(section, requireComplete)?.structure;
      separated = true;
    } else sections.push(section);
  }
  if (!separated) return { remainder: raw };
  const remainder = Buffer.concat([raw.subarray(0, raw.readUInt32BE(4)), ...sections]);
  remainder.writeUInt32BE(remainder.length, 8);
  return { remainder, structure };
}
