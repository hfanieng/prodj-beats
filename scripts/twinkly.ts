import { isIPv4 } from 'node:net';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { LightingOutputStatus } from '../src/domain/lighting-output-status';
import { ObservedInput, type InputOverview } from '../src/application/input-status';
import { TwinklyClock, type FanCue } from '../src/application/twinkly-clock';
import { WebSocketEventSource } from '../src/infrastructure/event-sources';

const stop = new AbortController();
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(name, () => stop.abort());
}

async function* events<T>(path: string) {
  const response = await fetch('http://127.0.0.1:4325/api/' + path + '/events', { signal: stop.signal });
  if (!response.ok || !response.body) throw new Error('Missing local stream: ' + path);
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of response.body) {
    const parts = (pending + decoder.decode(chunk, { stream: true })).split('\n\n');
    pending = parts.pop()!;
    for (const part of parts) if (part.startsWith('data: ')) yield JSON.parse(part.slice(6)) as T;
  }
  if (!stop.signal.aborted) throw new Error('Lost local stream: ' + path);
}

async function main() {
  const ip = process.argv[2] ?? '';
  if (!isIPv4(ip)) throw new Error('Usage: npm run twinkly -- <controller IPv4>');
  const moduleUrl = pathToFileURL(resolve('../twinkly-lights/src/live.ts'));
  const { playLive }: {
    playLive(ip: string, sample: () => FanCue | null, signal: AbortSignal): Promise<void>
  } = await import(moduleUrl.href);
  const clock = new TwinklyClock();
  let gain = 0;
  let ready = false;
  const input = new ObservedInput(new WebSocketEventSource('ws://127.0.0.1:8787/events'),
    snapshot => clock.update(snapshot));
  async function controls() {
    for await (const status of events<LightingOutputStatus>('lighting-output')) {
      const control = status.dmx?.control;
      gain = control && !control.blackout && control.mode === 'automatic' ? control.master / 100 : 0;
      ready = true;
    }
  }
  try {
    for await (const overview of events<InputOverview>('inputs')) {
      if (overview.sender !== 'prodj-link') throw new Error('Select Pro DJ Link as live source');
      break;
    }
    const playback = playLive(ip, () => ready && input.status === 'live' ? clock.sample(Date.now(), gain) : null, stop.signal);
    try { await Promise.race([controls(), playback]); }
    finally { stop.abort(); await playback; }
  } finally { input.close(); }
}

main().catch(error => {
  if (error?.name !== 'AbortError') { console.error(error); process.exitCode = 1; }
}).finally(() => stop.abort());
