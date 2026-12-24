import { createHash, type Hash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { analysisFile } from '../rekordbox-library';

export type Reference = { library: string; song: string; source: string; uuid: string | null;
  path: string; size: number | null; hash: string | null };
export type Track = { id: number; source: string; song: string; uuid: string | null; path: string };
export const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

export type FileType = 'DAT' | 'EXT' | '2EX' | 'JPG';

export function assertReference(ref: Reference | undefined, track: Track, library: SQLInputValue): asserts ref is Reference {
  if (!ref || ref.library !== library || ref.song !== track.song ||
      ref.source !== track.source || ref.uuid !== track.uuid) throw new Error('Source identity mismatch');
}

export function readSource(root: string, path: string, type: FileType) {
  if (!path.toUpperCase().endsWith('.' + type)) throw new Error('Invalid source extension');
  const resolved = analysisFile(root, path, type);
  if (!resolved) throw new Error('Missing or unsafe analysis file');
  const before = statSync(resolved);
  const raw = readFileSync(resolved);
  const after = statSync(resolved);
  if (before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || after.size !== raw.length) {
    throw new Error('Source file changed during import');
  }
  return { raw, digest: sha(raw), modified: after.mtime.toISOString() };
}

export function sourceRecorder(db: DatabaseSync, run: number | bigint, started: string, manifest?: Hash) {
  const file = db.prepare(`INSERT INTO source_files(track_id,import_id,file_type,relative_path,
    expected_size,actual_size,expected_hash,expected_hash_algorithm,actual_source_hash,sha256,modified_at,
    parser_version,status,pqt2_data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const finding = db.prepare(`INSERT INTO validation_issues(import_id,track_id,source_file_id,component,
    code,severity,detected_at) VALUES(?,?,?,?,?,'warning',?)`);
  let issues = 0;
  function warn(track: Track, id: number | bigint | null, type: FileType, code: string) {
    finding.run(run, track.id, id, type, code, started);
    issues++;
  }
  function record(track: Track, type: FileType, ref: Pick<Reference, 'path' | 'size' | 'hash'>, input: ReturnType<typeof readSource>, pqt2: Buffer | null = null) {
    const { raw, digest, modified } = input;
    const md5 = createHash('md5').update(raw).digest('hex'); // Compare with rekordbox metadata only.
    const hashMismatch = !!ref.hash && ref.hash.toLowerCase() !== md5;
    const sizeMismatch = ref.size != null && ref.size !== raw.length;
    const id = file.run(track.id, run, type, ref.path.replace(/^\/+/, ''), ref.size, raw.length, ref.hash,
      ref.hash ? 'md5' : null, md5, digest, modified, type === 'JPG' ? 'jpeg-v1' : 'anlz-v1',
      hashMismatch || sizeMismatch ? 'mismatch' : 'read', pqt2).lastInsertRowid;
    manifest?.update(JSON.stringify([track.song, ref.path, ref.size, ref.hash, digest]) + '\n');
    if (hashMismatch) warn(track, id, type, 'SOURCE_HASH_MISMATCH');
    if (sizeMismatch) warn(track, id, type, 'SOURCE_SIZE_MISMATCH');
    return { raw, id, warn: (code: string) => warn(track, id, type, code) };
  }
  return { record, warn, get issues() { return issues; } };
}
