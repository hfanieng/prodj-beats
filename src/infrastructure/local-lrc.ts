import { readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { parseLrc, type LrcParseResult } from '../domain/lrc';
import { matchLrc, type TrackIdentity } from '../domain/lrc-match';
import { readMp3Lyrics } from './mp3-lyrics';

type LocalLrcResult = LrcParseResult | { status: 'unreadable' | 'invalid-encoding' };
type LocalLrcFile = { name: string } & LocalLrcResult;
type LocalLrcDirectory = { status: 'ready'; files: readonly LocalLrcFile[] } | { status: 'missing' | 'unreadable' };

function lyricsDirectory(env: Readonly<Record<string, string | undefined>>, root: string) {
  return resolve(root, env.PRODJ_LRC_DIR?.trim() || '.local/lyrics');
}

export async function readLrcFile(path: string): Promise<LocalLrcResult> {
  let data: Buffer;
  try { data = await readFile(path); } catch { return { status: 'unreadable' }; }
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch { return { status: 'invalid-encoding' }; }
  return parseLrc(source);
}

export async function readLocalLrc(env: Readonly<Record<string, string | undefined>> = process.env, root = process.cwd()): Promise<LocalLrcDirectory> {
  const directory = lyricsDirectory(env, root);
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable' };
  }

  const files: LocalLrcFile[] = [];
  for (const { name } of entries.filter(entry => entry.isFile() && extname(entry.name).toLowerCase() === '.lrc')) {
    files.push({ name, ...await readLrcFile(join(directory, name)) });
  }
  return { status: 'ready', files };
}

export async function matchLocalSylt(track: TrackIdentity, env: Readonly<Record<string, string | undefined>>,
  root: string, findAudio: () => string | undefined) {
  const directory = lyricsDirectory(env, root);
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const tagged = [];
  for (const entry of entries) {
    if (entry.isFile() && extname(entry.name).toLowerCase() === '.mp3') {
      tagged.push(...await readMp3Lyrics(join(directory, entry.name)));
    }
  }
  const local = matchLrc(track, tagged);
  if (local.status !== 'not-found') return local;
  const path = findAudio();
  return path ? matchLrc(track, await readMp3Lyrics(path)) : local;
}
