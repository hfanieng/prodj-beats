import { readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { parseLrc, type LrcParseResult } from '../domain/lrc';

type LocalLrcFile = { name: string } & (LrcParseResult | { status: 'unreadable' | 'invalid-encoding' });
type LocalLrcDirectory = { status: 'ready'; files: readonly LocalLrcFile[] } | { status: 'missing' | 'unreadable' };

export async function readLocalLrc(env: Readonly<Record<string, string | undefined>> = process.env, root = process.cwd()): Promise<LocalLrcDirectory> {
  const directory = resolve(root, env.PRODJ_LRC_DIR?.trim() || '.local/lyrics');
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable' };
  }

  const files: LocalLrcFile[] = [];
  for (const { name } of entries.filter(entry => entry.isFile() && extname(entry.name).toLowerCase() === '.lrc')) {
    let data: Buffer;
    try {
      data = await readFile(join(directory, name));
    } catch {
      files.push({ name, status: 'unreadable' });
      continue;
    }
    let source: string;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      files.push({ name, status: 'invalid-encoding' });
      continue;
    }
    files.push({ name, ...parseLrc(source) });
  }
  return { status: 'ready', files };
}
