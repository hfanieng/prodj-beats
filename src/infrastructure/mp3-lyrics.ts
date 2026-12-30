import { open, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import type { LrcLine, LrcParseResult } from '../domain/lrc';

type TimedLyrics = Extract<LrcParseResult, { status: 'ready' }>;
const maxTagBytes = 16 * 1024 * 1024;
const metadataFrames = { TIT2: 'title', TPE1: 'artist', TALB: 'album' } as const;

function syncSafe(bytes: Buffer) {
  if (bytes.length !== 4 || bytes.some(byte => byte >= 128)) return -1;
  return bytes.reduce((size, byte) => size * 128 + byte, 0);
}

function deunsync(bytes: Buffer) {
  const result = Buffer.allocUnsafe(bytes.length);
  let written = 0;
  for (let i = 0; i < bytes.length; i++) {
    result[written++] = bytes[i]!;
    if (bytes[i] === 0xff && bytes[i + 1] === 0) i++;
  }
  return result.subarray(0, written);
}

function textFields(frame: Buffer) {
  const encoding = frame[0];
  if (encoding === undefined || encoding > 3) return;
  const width = encoding === 1 || encoding === 2 ? 2 : 1;
  let utf16 = encoding === 2 || frame[1] === 0xfe ? 'utf-16be' : 'utf-16le';
  return function read(start: number, terminated = true) {
    let end = start;
    while (end + width <= frame.length && !(frame[end] === 0 && (width === 1 || frame[end + 1] === 0))) end += width;
    if (terminated && end + width > frame.length) return;
    const bytes = frame.subarray(start, end);
    if (bytes[0] === 0xfe && bytes[1] === 0xff && encoding === 1) utf16 = 'utf-16be';
    if (bytes[0] === 0xff && bytes[1] === 0xfe && encoding === 1) utf16 = 'utf-16le';
    const text = encoding === 0 ? bytes.toString('latin1')
      : new TextDecoder(encoding === 3 ? 'utf-8' : utf16, { fatal: true }).decode(bytes);
    return { text, next: end + width };
  };
}

function sylt(frame: Buffer): LrcLine[] {
  // SYLT uses absolute timestamps. Format 1 counts MPEG frames, format 2 uses milliseconds.
  if (frame.length < 7 || frame[4] !== 2 || frame[5] !== 1) return [];
  const read = textFields(frame);
  const description = read?.(6);
  if (!read || !description) return [];
  const lines: LrcLine[] = [];
  for (let start = description.next; start < frame.length;) {
    const field = read(start);
    if (!field || field.next + 4 > frame.length) return [];
    lines.push({ text: field.text, timeMs: frame.readUInt32BE(field.next) });
    start = field.next + 4;
  }
  return lines.some(line => line.text.trim()) ? lines.sort((a, b) => a.timeMs - b.timeMs) : [];
}

function parseTag(bytes: Buffer, version: number, flags: number): TimedLyrics[] {
  if (version === 3 && flags & 0x80) bytes = deunsync(bytes);
  let start = 0;
  if (flags & 0x40) {
    if (bytes.length < 4) return [];
    start = version === 3 ? bytes.readUInt32BE(0) + 4 : syncSafe(bytes.subarray(0, 4));
    if (start < 6) return [];
  }
  const metadata: TimedLyrics['metadata'] = {};
  const lyrics: LrcLine[][] = [];
  while (start + 10 <= bytes.length) {
    const kind = bytes.toString('ascii', start, start + 4);
    if (!/^[A-Z0-9]{4}$/.test(kind)) break;
    const size = version === 3 ? bytes.readUInt32BE(start + 4) : syncSafe(bytes.subarray(start + 4, start + 8));
    const frameFlags = bytes[start + 9]!;
    const end = start + 10 + size;
    if (size < 0 || end > bytes.length) return [];
    let frame = bytes.subarray(start + 10, end);
    start = end;
    // Skip grouped, compressed and encrypted frames. In v2.4 the flags also mark unsync and a length field.
    if (frameFlags & (version === 3 ? 0xe0 : 0x4c)) continue;
    if (version === 4 && ((flags & 0x80) || (frameFlags & 2))) frame = deunsync(frame);
    if (version === 4 && frameFlags & 1) frame = frame.subarray(4);
    if (kind === 'SYLT') {
      const lines = sylt(frame);
      if (lines.length) lyrics.push(lines);
    } else if (kind in metadataFrames || kind === 'TLEN') {
      const text = textFields(frame)?.(1, false)?.text.trim();
      if (!text) continue;
      if (kind === 'TLEN') {
        const duration = Number(text);
        if (Number.isSafeInteger(duration) && duration > 0) metadata.durationMs = duration;
      } else metadata[metadataFrames[kind as keyof typeof metadataFrames]] = text;
    }
  }
  return lyrics.map(lines => ({ status: 'ready', metadata, lines }));
}

/** Read the bounded ID3 prefix only. Audio frames never enter the lyrics parser. */
export async function readMp3Lyrics(path: string): Promise<TimedLyrics[]> {
  if (extname(path).toLowerCase() !== '.mp3') return [];
  try {
    if (!(await stat(path)).isFile()) return [];
    const file = await open(path, 'r');
    try {
      const header = Buffer.alloc(10);
      if ((await file.read(header, 0, 10, 0)).bytesRead !== 10 || header.toString('ascii', 0, 3) !== 'ID3') return [];
      const version = header[3]!;
      const size = syncSafe(header.subarray(6));
      if ((version !== 3 && version !== 4) || size <= 0 || size > maxTagBytes) return [];
      const tag = Buffer.alloc(size);
      if ((await file.read(tag, 0, size, 10)).bytesRead !== size) return [];
      return parseTag(tag, version, header[5]!);
    } finally { await file.close(); }
  } catch { return []; }
}
