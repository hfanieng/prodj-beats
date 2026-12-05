// djay's codes alternate a chromatic major key and its relative minor.
const camelotByMajorSemitone = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];

export function djayKeyLabel(code: number | null | undefined): string | null {
  if (code == null || !Number.isInteger(code) || code < 0 || code > 23) return null;
  return `${camelotByMajorSemitone[Math.floor(code / 2)]}${code % 2 === 0 ? 'B' : 'A'}`;
}
