import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { automaticBanks, defaultRigPatchFields, rigFixtureAddressing, rigPatchCommandSchema, rigPatchForDmx, rigPatchStateSchema, type RigPatchState } from '../domain/rig-patch-draft';
import { fixtureCatalogCommandSchema, fixtureCatalogSchema, type CatalogFixture } from '../domain/fixture-catalog';
import { PURELIGHT_MUVY_SPOTONE_11, sameSpotOneAim } from '../domain/purelight-muvy-spotone';
import { APE_LABS_RGBW_16 } from '../domain/fixture-profile';
import type { LightingPatch } from '../domain/lighting-patch';
import { RIG_POSITIONS } from '../domain/rig';
import { handleJsonCommand } from './dmx-control-api';

type StoredState = RigPatchState & { catalog: readonly CatalogFixture[] };
type Patch = RigPatchState['saved'];

function legacyFixtureId(positionId: string) {
  // Existing patches identified fixtures by position. Keep the migration repeatable until the first write.
  const key = String(RIG_POSITIONS.findIndex(id => id === positionId) + 1).padStart(12, '0');
  return `00000000-0000-4000-8000-${key}`;
}

function migrateState(state: RigPatchState): StoredState {
  const catalog = new Map(state.catalog?.map(fixture => [fixture.id, fixture]));
  const migrate = ({ trusses, fixtures }: Patch): Patch => ({
    trusses,
    fixtures: fixtures.map(({ name, ...placement }) => {
      const fixtureId = placement.fixtureId ?? legacyFixtureId(placement.positionId);
      if (!placement.fixtureId && !catalog.has(fixtureId)) {
        catalog.set(fixtureId, { id: fixtureId, name: name ?? placement.positionId, profileId: APE_LABS_RGBW_16.id });
      }
      if (!catalog.has(fixtureId)) throw new Error('Unknown fixture reference');
      return { ...placement, fixtureId };
    })
  });
  const saved = migrate(state.saved);
  const active = migrate(state.active);
  return { saved, active, catalog: fixtureCatalogSchema.parse([...catalog.values()]) };
}

function spotOneRouting(patch: Patch) {
  return JSON.stringify(patch.fixtures.filter(row => row.profileId === PURELIGHT_MUVY_SPOTONE_11.id && row.frontAim)
    .map(row => [row.fixtureId, row.universe, row.startAddress, row.frontAim?.pan, row.frontAim?.tilt, row.frontAim?.lowerTilt, row.frontAim?.panTarget, row.frontAim?.panTilt])
    .sort(([first], [second]) => String(first).localeCompare(String(second))));
}

function outputAddressing(row: Patch['fixtures'][number]) {
  return {
    ...(row.universe === undefined ? {} : { universe: row.universe }),
    ...(row.profileId === PURELIGHT_MUVY_SPOTONE_11.id && row.frontAim ? { spotOneAim: row.frontAim } : {})
  };
}

export class RigPatchStore {
  private state: StoredState;
  private savedContent?: string;
  private writeBlocked = false;
  private currentRevision = randomUUID();

  constructor(private readonly path: string, private readonly warn: (message: string) => void) {
    try {
      const loaded = rigPatchStateSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
      this.state = migrateState(loaded);
      if (loaded.catalog) this.savedContent = JSON.stringify(this.state);
    } catch (error) {
      this.writeBlocked = (error as NodeJS.ErrnoException).code !== 'ENOENT';
      if (this.writeBlocked) warn('[Rigs] Gespeicherter Patch konnte nicht geladen werden. Standard-Rig wird verwendet.');
      this.state = migrateState({ saved: defaultRigPatchFields(), active: defaultRigPatchFields() });
    }
  }

  outputPatch(): LightingPatch {
    const { trusses, fixtures } = rigPatchForDmx(this.state.active);
    const standard: LightingPatch = RIG_POSITIONS.flatMap(id => {
      const fixture = fixtures.find(row => row.positionId === id);
      return fixture ? [{ id, startAddress: Number(fixture.startAddress),
        ...outputAddressing(fixture) }] : [];
    });
    const slots = automaticBanks({ trusses, fixtures });
    const custom = fixtures.flatMap(row => {
      const position = trusses.find(truss => truss.id === row.trussId)?.positions?.find(item => item.id === row.positionId);
      return position && row.fixtureId ? [{ id: row.fixtureId, sourceId: position.sourceId,
        ...(slots.has(row.fixtureId) ? { automaticSlot: slots.get(row.fixtureId) } : {}),
        positionName: position.id, startAddress: Number(row.startAddress),
        ...outputAddressing(row) }] : [];
    });
    return [...standard, ...custom];
  }

  get revision() { return this.currentRevision; }

  private sendJson(response: ServerResponse, payload: object) {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(payload));
  }

  private placedIds() {
    return new Set([...this.state.saved.fixtures, ...this.state.active.fixtures].flatMap(row => row.fixtureId ? [row.fixtureId] : []));
  }

  private save(next: StoredState) {
    if (this.writeBlocked) return false;
    const content = JSON.stringify(next);
    if (content === this.savedContent) return true;
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      writeFileSync(temporary, content + '\n', { flag: 'wx', mode: 0o600 });
      renameSync(temporary, this.path);
    } catch {
      try { rmSync(temporary, { force: true }); } catch { /* The previous state remains active. */ }
      this.warn('[Rigs] Rig und Fixture-Katalog konnten nicht lokal gespeichert werden.');
      return false;
    }
    this.state = next;
    this.savedContent = content;
    this.currentRevision = randomUUID();
    return true;
  }

  handle(request: IncomingMessage, response: ServerResponse, applyPatch: (patch: LightingPatch) => void,
    canChangeSpotOneRouting = () => true) {
    if (request.method === 'GET') return this.sendJson(response, this.state);

    return handleJsonCommand(request, response, rigPatchCommandSchema, ({ action, patch, expectedSaved }) => {
      if (expectedSaved && JSON.stringify(expectedSaved) !== JSON.stringify(rigPatchStateSchema.parse(this.state).saved)) return 409;
      const catalog = new Map(this.state.catalog.map(fixture => [fixture.id, fixture]));
      const fixtures = patch.fixtures.map(({ name: _legacyName, universe: _untrustedUniverse, profileId: _untrustedProfile, frontAim: _untrustedAim, ...placement }) => {
        const fixtureId = placement.fixtureId ?? this.state.saved.fixtures.find(row =>
          row.positionId === placement.positionId)?.fixtureId ?? legacyFixtureId(placement.positionId);
        const fixture = catalog.get(fixtureId);
        return { ...placement, fixtureId, ...(fixture ? rigFixtureAddressing(fixture) : {}) };
      });
      const ids = new Set(fixtures.map(row => row.fixtureId));
      if (ids.size !== fixtures.length || [...ids].some(id => !catalog.has(id))) return 409;
      const validated = rigPatchCommandSchema.safeParse({ action, patch: { trusses: patch.trusses, fixtures } });
      if (!validated.success) return 422;
      const saved = validated.data.patch;
      const applying = action === 'apply';
      const active = applying ? rigPatchForDmx(saved) : this.state.active;
      if (applying && spotOneRouting(active) !== spotOneRouting(this.state.active) && !canChangeSpotOneRouting()) return 423;
      if (!this.save({ ...this.state, saved, active })) return 500;
      if (applying) applyPatch(this.outputPatch());
      return 204;
    }, 32768);
  }

  handleCatalog(request: IncomingMessage, response: ServerResponse) {
    if (request.method === 'GET') {
      return this.sendJson(response, { fixtures: this.state.catalog, placedIds: [...this.placedIds()] });
    }

    return handleJsonCommand(request, response, fixtureCatalogCommandSchema, command => {
      const fixtures = this.state.catalog;
      const id = command.action === 'remove' ? command.id : command.fixture.id;
      const existing = fixtures.find(fixture => fixture.id === id);
      if (command.action === 'create' ? existing : !existing) return 409;
      if (command.action === 'remove' && this.placedIds().has(id)) return 409;
      if ('expectedFields' in command && (existing?.name !== command.expectedFields.name
        || existing.profileId !== command.expectedFields.profileId
        || existing.universe !== command.expectedFields.universe
        || !sameSpotOneAim(existing.frontAim, command.expectedFields.frontAim))) return 409;
      if ('expectedFields' in command && existing?.profileId !== command.fixture.profileId && this.placedIds().has(id)) return 409;

      let saved = this.state.saved;
      const placement = saved.fixtures.find(row => row.fixtureId === id);
      let updatedAddress = placement?.startAddress;
      if (command.action === 'update-address') {
        const { previous, value } = command.address;
        if (!placement || placement.startAddress !== previous) return 409;
        updatedAddress = value;
      }
      if (placement && updatedAddress !== undefined && command.action !== 'remove' &&
          (placement.startAddress !== updatedAddress || placement.universe !== command.fixture.universe
            || !sameSpotOneAim(placement.frontAim, command.fixture.frontAim))) {
        const fixtures = saved.fixtures.map(row => {
          if (row !== placement) return row;
          const { universe: _previousUniverse, frontAim: _previousAim, ...fields } = row;
          return { ...fields, startAddress: updatedAddress, ...rigFixtureAddressing(command.fixture) };
        });
        const parsed = rigPatchCommandSchema.safeParse({ action: 'save', patch: { ...saved, fixtures } });
        if (!parsed.success) return 422;
        saved = parsed.data.patch;
      }
      if (command.action === 'update-preferred-address' && (saved.fixtures.some(row => row.fixtureId === id)
        || (existing?.preferredStartAddress ?? null) !== command.previous)) return 409;

      const catalog = command.action === 'remove' ? fixtures.filter(fixture => fixture.id !== id)
        : command.action === 'create' ? [...fixtures, command.fixture]
          : fixtures.map(fixture => {
            if (fixture.id !== id) return fixture;
            return command.action === 'update-preferred-address' ? command.fixture : {
              ...command.fixture, preferredStartAddress: fixture.preferredStartAddress
            };
          });
      const validatedCatalog = fixtureCatalogSchema.safeParse(catalog);
      if (!validatedCatalog.success) return 422;
      return this.save({ ...this.state, saved, catalog: validatedCatalog.data }) ? 204 : 500;
    }, 32768);
  }
}
