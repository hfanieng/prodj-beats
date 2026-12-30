import { z } from 'zod';

const requestSchema = z.object({
  player: z.coerce.number().int().min(1).max(4),
  trackId: z.coerce.number().int().positive()
});

export function readOscTrackQuery(url = '/') {
  const query = new URL(url, 'http://localhost').searchParams;
  return requestSchema.safeParse({ player: query.get('player'), trackId: query.get('trackId') });
}
