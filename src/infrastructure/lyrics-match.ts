import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { matchLrc, type LrcMatchStatus } from '../domain/lrc-match';
import type { DjayOscEventSource } from './djay-osc-source';
import { readLocalLrc } from './local-lrc';

const requestSchema = z.object({
  player: z.coerce.number().int().min(1).max(4),
  trackId: z.coerce.number().int().positive()
});

export async function resolveLocalLyrics(trackFor: () => ReturnType<DjayOscEventSource['trackFor']>,
  readDirectory: () => ReturnType<typeof readLocalLrc>): Promise<LrcMatchStatus> {
  const initialTrack = trackFor();
  if (!initialTrack?.title?.trim() || !initialTrack.artist?.trim()) return { status: 'waiting' };

  const directory = await readDirectory();
  const track = trackFor();
  if (!track) return { status: 'waiting' };
  if (directory.status !== 'ready') return { status: directory.status };

  const matched = matchLrc(track, directory.files.filter(file => file.status === 'ready'));
  return matched.status === 'matched' ? { status: 'matched', lineCount: matched.file.lines.length } : matched;
}

export async function handleLyricsMatch(request: IncomingMessage, response: ServerResponse,
  source: DjayOscEventSource, readDirectory: () => ReturnType<typeof readLocalLrc>) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    response.writeHead(405).end();
    return;
  }
  const query = new URL(request.url || '/', 'http://localhost').searchParams;
  const lookup = requestSchema.safeParse({ player: query.get('player'), trackId: query.get('trackId') });
  if (!lookup.success) {
    response.writeHead(400).end();
    return;
  }
  const { player, trackId } = lookup.data;
  const result = await resolveLocalLyrics(() => source.trackFor(player, trackId), readDirectory);
  if (response.destroyed) return;
  response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
}
