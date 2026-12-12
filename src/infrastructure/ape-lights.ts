import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { apeCommand, apeHex, apeWrites, parseApeFixture, type ApeAction, type ApeStatus } from '../domain/ape-lights';
import { ApeBle, type ApeLink } from './ape-ble';
import { handleJsonCommand } from './dmx-control-api';
import { LightingStatusStream } from './lighting-status-stream';

export class ApeLights {
  private readonly sessions = new Map<string, LightingStatusStream<ApeStatus>>();
  private owner: string | null = null;
  private link?: ApeLink;
  private readonly lastSeen = new Map<number, number>();
  private connection = 0;
  private busy = false;
  private lastWriteAt = -Infinity;
  private status: ApeStatus = {
    session: '', devices: [], fixtures: [], connected: null, enabled: false, received: 0, lastWrite: null, message: ''
  };

  constructor(private readonly ble: Pick<ApeBle, 'scan' | 'connect'> = new ApeBle()) {}

  handle(request: IncomingMessage, response: ServerResponse) {
    if (request.url === '/events' && request.method === 'GET') {
      const session = randomUUID();
      const stream = new LightingStatusStream<ApeStatus>();
      this.sessions.set(session, stream);
      response.once('close', () => {
        this.sessions.delete(session);
        if (this.owner === session) this.release('');
      });
      stream.connect(response, this.snapshot(session));
      return;
    }
    void handleJsonCommand(request, response, apeCommand, ({ session, action }) => this.apply(session, action));
  }

  private snapshot(session: string): ApeStatus {
    const other = this.owner && this.owner !== session;
    return { ...this.status, session, enabled: !other && this.status.enabled,
      message: other ? 'Ein anderer Tab steuert den CONNECT.' : this.status.message };
  }

  private publish() {
    for (const [session, stream] of this.sessions) stream.publish(this.snapshot(session));
  }

  expireFixtures(now: number) {
    for (const [id, seen] of this.lastSeen) {
      if (now - seen >= 35000) this.lastSeen.delete(id);
    }
    if (this.lastSeen.size === this.status.fixtures.length) return;
    this.status.fixtures = this.status.fixtures.filter(light => this.lastSeen.has(light.id));
    this.publish();
  }

  private release(message: string) {
    this.connection++;
    this.lastSeen.clear();
    this.status.fixtures = [];
    this.owner = null;
    const link = this.link;
    this.link = undefined;
    Object.assign(this.status, { connected: null, enabled: false, received: 0, lastWrite: null, message });
    link?.close();
    this.publish();
  }

  async apply(session: string, action: ApeAction) {
    if (!this.sessions.has(session) || this.busy || (this.owner && this.owner !== session)) return 409;
    this.busy = true;
    try {
      if (action.type === 'scan') {
        if (this.link) return 409;
        this.status.devices = [];
        this.status.devices = await this.ble.scan();
        this.status.message = this.status.devices.length ? 'Suche abgeschlossen.' : 'Kein CONNECT gefunden. App-Modus prüfen und Hersteller-App schließen.';
      } else if (action.type === 'connect') {
        if (this.link || !this.status.devices.includes(action.name)) return 409;
        this.owner = session;
        const connection = ++this.connection;
        const link = await this.ble.connect(action.name, () => {
          if (this.connection === connection) this.release('Bluetooth-Verbindung verloren.');
        }, data => {
          if (this.connection !== connection) return;
          this.status.received += data.length;
          const light = parseApeFixture(data);
          if (light) {
            this.lastSeen.set(light.id, Date.now());
            const others = this.status.fixtures.filter(item => item.id !== light.id);
            this.status.fixtures = [...others, light].sort((a, b) =>
              (a.startAddress ?? Infinity) - (b.startAddress ?? Infinity) || a.id - b.id);
          }
          this.publish();
        });
        if (this.owner !== session) {
          link.close();
          return 409;
        }
        this.link = link;
        this.status.connected = action.name;
        this.status.message = 'Nordic UART verbunden.';
      } else if (action.type === 'disconnect') {
        this.release('Verbindung getrennt.');
      } else if (action.type === 'enable') {
        if (!this.link) return 409;
        this.status.enabled = action.enabled;
        this.status.message = action.enabled ? 'Ausgabe freigegeben.' : 'Ausgabe gesperrt.';
      } else {
        const link = this.link;
        if (!link || !this.status.enabled) return 409;
        if (action.type === 'identify' && !this.status.fixtures.some(item => item.id === action.id)) return 409;
        const frames = apeWrites(action);
        const target = action.type === 'identify' ? 'Gerät ' + action.id
          : 'Gruppe ' + (action.type === 'send' ? action.frame.group : action.group);
        for (const frame of frames) {
          const wait = this.lastWriteAt + 200 - performance.now();
          if (wait > 0) await delay(Math.ceil(wait));
          if (this.link !== link || this.owner !== session || !this.status.enabled) return 409;
          this.lastWriteAt = performance.now();
          await link.write(frame);
          if (this.link !== link || this.owner !== session) return 409;
          this.status.lastWrite = apeHex(frame);
        }
        this.status.message = target + ' · ' + frames.length + ' BLE-Schreibvorgang'
          + (frames.length === 1 ? '' : 'e') + ' bestätigt. Wirkung am Gerät prüfen.';
      }
      return 204;
    } catch (error) {
      console.warn('[Ape Lights]', action.type, error instanceof Error ? error.message : 'BLE error');
      this.release(action.type === 'scan' ? 'Bluetooth am Mac und Zugriffsrechte prüfen.' : 'Verbindung fehlgeschlagen. CONNECT erneut suchen.');
      return 503;
    } finally {
      this.busy = false;
      this.publish();
    }
  }

  close() {
    this.release('');
    for (const stream of this.sessions.values()) stream.close();
    this.sessions.clear();
  }
}
