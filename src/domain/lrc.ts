export interface LrcLine {
  readonly timeMs: number;
  readonly text: string;
}

type LrcMetadata = Partial<Record<'title' | 'artist' | 'album', string>> & { durationMs?: number };

export type LrcParseResult =
  | { status: 'ready'; metadata: LrcMetadata; lines: readonly LrcLine[] }
  | { status: 'invalid'; reason: 'no-timestamps' | 'timestamp' | 'offset' | 'length'; line?: number };

const timestamp = /^\[(\d+):([0-5]\d)(?:[.:](\d{1,3}))?\]/;
const metadataKeys = { ti: 'title', ar: 'artist', al: 'album' } as const;

/** Select the latest cue at the reported position, preserving simultaneous lines. */
export function currentLrcText(lines: readonly LrcLine[], positionMs: number | null): string | null {
  if (positionMs === null) return null;
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle]!.timeMs <= positionMs) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return null;
  const end = low;
  const timeMs = lines[end - 1]!.timeMs;
  while (low > 0 && lines[low - 1]!.timeMs === timeMs) low--;
  return lines.slice(low, end).map(line => line.text).filter(Boolean).join('\n');
}

function timestampMs(match: RegExpExecArray): number {
  return (Number(match[1]) * 60 + Number(match[2])) * 1000 + Number((match[3] ?? '').padEnd(3, '0'));
}

export function parseLrc(source: string): LrcParseResult {
  const lines: LrcLine[] = [];
  const metadata: LrcMetadata = {};
  let offsetMs = 0;
  let offsetLine: number | undefined;

  for (const [index, rawLine] of source.split(/\r\n|\n|\r/).entries()) {
    let remaining = rawLine.trim();
    const tag = /^\[(ti|ar|al|offset|length):([^\]]*)\]\s*$/i.exec(remaining);
    if (tag) {
      const key = tag[1]!.toLowerCase();
      const value = tag[2]!.trim();
      if (key === 'offset') {
        offsetMs = Number(value);
        offsetLine = index + 1;
        if (!/^[+-]?\d+$/.test(value) || !Number.isSafeInteger(offsetMs)) {
          return { status: 'invalid', reason: 'offset', line: offsetLine };
        }
      } else if (key === 'length') {
        const match = timestamp.exec(`[${value}]`);
        const duration = match ? timestampMs(match) : 0;
        if (!Number.isSafeInteger(duration) || duration <= 0) {
          return { status: 'invalid', reason: 'length', line: index + 1 };
        }
        metadata.durationMs = duration;
      } else if (value) {
        metadata[metadataKeys[key as keyof typeof metadataKeys]] = value;
      }
      continue;
    }

    const times: number[] = [];
    for (let match = timestamp.exec(remaining); match; match = timestamp.exec(remaining)) {
      const timeMs = timestampMs(match);
      if (!Number.isSafeInteger(timeMs)) return { status: 'invalid', reason: 'timestamp', line: index + 1 };
      times.push(timeMs);
      remaining = remaining.slice(match[0].length).trimStart();
    }
    if (/^\[\d+:/.test(remaining)) return { status: 'invalid', reason: 'timestamp', line: index + 1 };
    for (const timeMs of times) lines.push({ timeMs, text: remaining });
  }

  if (!lines.length) return { status: 'invalid', reason: 'no-timestamps' };
  // A positive LRC offset makes the line appear earlier. Preserve cues before zero.
  const adjusted = lines.map(({ timeMs, text }) => ({ timeMs: timeMs - offsetMs, text }));
  if (adjusted.some(line => !Number.isSafeInteger(line.timeMs))) {
    return { status: 'invalid', reason: 'offset', line: offsetLine };
  }
  return { status: 'ready', metadata, lines: adjusted.sort((a, b) => a.timeMs - b.timeMs) };
}
