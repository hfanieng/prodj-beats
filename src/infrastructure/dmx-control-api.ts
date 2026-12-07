import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DmxControl } from '../application/dmx-control';
import { dmxCommandSchema } from '../domain/dmx-control';

export async function handleDmxControl(request: IncomingMessage, response: ServerResponse, control: DmxControl) {
  const finish = (status: number) => {
    response.writeHead(status, { 'Cache-Control': 'no-store' });
    response.end();
  };

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return finish(405);
  }
  // The desk is reachable on the LAN. Cross-origin browser requests must never control it.
  const { origin, host } = request.headers;
  const scheme = 'encrypted' in request.socket && request.socket.encrypted ? 'https' : 'http';
  if (origin && origin !== `${scheme}://${host}`) return finish(403);
  if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return finish(415);

  try {
    let body = '';
    request.setEncoding('utf8');
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      body += chunk;
      if (body.length > 1024) {
        request.resume();
        return finish(413);
      }
    }
    const command = dmxCommandSchema.safeParse(JSON.parse(body));
    if (!command.success) return finish(400);
    finish(control.apply(command.data) ? 204 : 409);
  } catch {
    if (!response.destroyed && !response.headersSent) finish(400);
  }
}
