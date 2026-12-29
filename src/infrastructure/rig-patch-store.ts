import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { defaultRigPatchFields, rigPatchCommandSchema, rigPatchStateSchema, type RigPatchState } from '../domain/rig-patch-draft';
import type { LightingPatch } from '../domain/lighting-patch';
import { RIG_POSITIONS } from '../domain/rig';
import { handleJsonCommand } from './dmx-control-api';

export class RigPatchStore {
  private state: RigPatchState;
  private savedContent?: string;

  constructor(private readonly path: string, private readonly warn: (message: string) => void) {
    try {
      this.state = rigPatchStateSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
      this.savedContent = JSON.stringify(this.state);
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warn('[Rigs] Gespeicherter Patch konnte nicht geladen werden. Standard-Rig wird verwendet.');
      this.state = { saved: defaultRigPatchFields(), active: defaultRigPatchFields() };
    }
  }

  outputPatch(): LightingPatch {
    return RIG_POSITIONS.flatMap(id => {
      const fixture = this.state.active.fixtures.find(row => row.positionId === id);
      return fixture ? [{ id, startAddress: Number(fixture.startAddress) }] : [];
    });
  }

  handle(request: IncomingMessage, response: ServerResponse, applyPatch: (patch: LightingPatch) => void) {
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(this.state));
      return;
    }

    return handleJsonCommand(request, response, rigPatchCommandSchema, ({ action, patch }) => {
      const applying = action === 'apply';
      const next = { saved: patch, active: applying ? patch : this.state.active };
      const content = JSON.stringify(next);
      if (content === this.savedContent) return 204;
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      try {
        mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
        writeFileSync(temporary, content + '\n', { flag: 'wx', mode: 0o600 });
        renameSync(temporary, this.path);
      } catch {
        try { rmSync(temporary, { force: true }); } catch { /* The active state still points at the previous patch. */ }
        this.warn('[Rigs] Patch konnte nicht lokal gespeichert werden.');
        return 500;
      }

      this.state = next;
      this.savedContent = content;
      if (applying) applyPatch(this.outputPatch());
      return 204;
    }, 32768);
  }
}
