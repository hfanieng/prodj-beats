// djay's codes alternate a chromatic major key and its relative minor.
const camelotByMajorSemitone = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];

export function djayKeyLabel(code: number | null | undefined): string | null {
  if (code == null || !Number.isInteger(code) || code < 0 || code > 23) return null;
  return `${camelotByMajorSemitone[Math.floor(code / 2)]}${code % 2 === 0 ? 'B' : 'A'}`;
}

const notes = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Both Camelot labels and spelled keys occur in the same rekordbox collection. */
export function normalizeMusicalKey(source: string) {
  const name = source.trim().replace('♭', 'b').replace('♯', '#');
  const label = /^(1[0-2]|[1-9])([AB])$/.exec(name);
  const note = /^([A-G])([b#]?)(m?)$/.exec(name);
  if (!label && !note) return null;
  const minor = label ? label[2] === 'A' : note![3] === 'm';
  const major = label ? camelotByMajorSemitone.indexOf(Number(label[1]))
    : (notes.indexOf(note![1]) + (note![2] === '#' ? 1 : note![2] === 'b' ? -1 : 0) + (minor ? 3 : 0) + 12) % 12;
  const pitch = (major + (minor ? 9 : 0)) % 12;
  const mode = minor ? 'minor' : 'major';
  return { canonical: notes[pitch] + ' ' + mode, pitch, mode, number: camelotByMajorSemitone[major], letter: minor ? 'A' : 'B' };
}
