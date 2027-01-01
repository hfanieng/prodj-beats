import { sameSpotOneAim } from '../domain/purelight-muvy-spotone';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { riggingGroups } from '../domain/rig';
import { fixtureDmxBlockReason, type CatalogFixture } from '../domain/fixture-catalog';
import DragHandle, { useDragReordering } from './DragHandle';
import RigFixtureList from './RigFixtureList';
import RigTrussDisclosure from './RigTrussDisclosure';
import { configuredRigPositionIds, defaultRigPatchFields, rigFixtureAddressing, rigFixtureNameLimit, rigPatchCommandSchema,
  rigPatchForDmx, rigPatchStateSchema, rigPositionIds, sameRigPosition, validateRigDraft, moveRigFixture,
  type AssignedRigPatchFields, type RigPatchState, type RigTrussFields } from '../domain/rig-patch-draft';

const endpoint = '/api/rig-patch';
type DropTarget = Parameters<typeof moveRigFixture>[3];

function handleId(id: string) { return `rig-drag-${id}`; }

export default function RigPatchTable() {
  const [rows, setRows] = useState<AssignedRigPatchFields[]>([]);
  const [trusses, setTrusses] = useState<RigTrussFields[]>(() => defaultRigPatchFields().trusses);
  const [catalog, setCatalog] = useState<readonly CatalogFixture[]>([]);
  const [activeRows, setActiveRows] = useState<AssignedRigPatchFields[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('Lade den gespeicherten Patch …');
  const [failure, setFailure] = useState('');
  const [newPosition, setNewPosition] = useState<{ trussId: string; name: string }>();
  const nextTrussId = useRef(1);
  const nextFocus = useRef<string | null>(null);
  const expectedSaved = useRef<RigPatchState['saved']>();
  const errors = validateRigDraft(trusses, rows);
  const locked = !loaded || pending;
  const drag = useDragReordering<DropTarget>(moveFixture);
  const invalid = errors.trusses.some(Boolean) || errors.fixtures.some(error => Object.keys(error).length > 0);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error('Patch request failed');
        const state = rigPatchStateSchema.parse(await response.json());
        if (!active) return;
        setRows(state.saved.fixtures);
        setActiveRows(state.active.fixtures);
        setTrusses(state.saved.trusses);
        setCatalog(state.catalog ?? []);
        expectedSaved.current = state.saved;
        setNotice(JSON.stringify(state.active) === JSON.stringify(state.saved)
          ? 'Der geladene Patch ist für DMX übernommen.' : 'Gespeicherter Entwurf geladen. Für DMX gilt der zuletzt übernommene Patch.');
        setLoaded(true);
      } catch {
        if (!active) return;
        setNotice('');
        setFailure('Patch konnte nicht geladen werden. Prüfe den lokalen Dev-Server und lade die Seite neu.');
      }
    })();
    return () => { active = false; };
  }, []);

  const focusPendingField = useCallback(() => {
    const field = nextFocus.current && document.getElementById(nextFocus.current);
    if (!field) return;
    for (let details = field.closest('details'); details; details = details.parentElement?.closest('details') ?? null) {
      details.open = true;
    }
    field.focus({ preventScroll: field.classList.contains('drag-handle') });
    nextFocus.current = null;
  }, []);

  useLayoutEffect(focusPendingField, [focusPendingField, trusses, newPosition?.trussId, rows]);

  function addTruss() {
    let id = `truss-${nextTrussId.current++}`;
    while (trusses.some(truss => truss.id === id)) id = `truss-${nextTrussId.current++}`;
    nextFocus.current = `rig-truss-${id}`;
    setTrusses(current => [...current, { id, name: '' }]);
    setNotice('Traverse im Entwurf angelegt. Gib ihr einen Namen und speichere den Entwurf.');
  }

  function renameTruss(id: string, name: string) {
    setTrusses(current => current.map(truss => truss.id === id ? { ...truss, name } : truss));
    setNotice('Ungespeicherte Änderungen.');
  }

  function startPosition(trussId: string) {
    const fieldId = `rig-new-truss-position-${trussId}`;
    if (newPosition?.trussId === trussId) {
      document.getElementById(fieldId)?.focus();
      return;
    }
    nextFocus.current = fieldId;
    setNewPosition({ trussId, name: '' });
  }

  function removeTruss(id: string) {
    if (rows.some(row => row.trussId === id)) return;
    if (newPosition?.trussId === id) setNewPosition(undefined);
    nextFocus.current = 'rig-add-truss';
    setTrusses(current => current.filter(truss => truss.id !== id));
    setNotice('Ungespeicherte Änderungen.');
  }

  function addPosition(truss: RigTrussFields, name: string) {
    const sourceId = truss.positions?.[0]?.sourceId ?? (truss.id === 'front' ? 'L1' : 'B1');
    setTrusses(current => current.map(item => item.id === truss.id
      ? { ...item, positions: [...(item.positions ?? []), { id: name, sourceId }] } : item));
    nextFocus.current = `rig-add-position-${truss.id}`;
    setNewPosition(undefined);
    setNotice('Lichtposition angelegt. Speichere den Entwurf, damit sie in Fixtures auswählbar ist.');
  }

  async function submit(action: 'save' | 'apply') {
    const command = rigPatchCommandSchema.safeParse({ action, patch: { trusses, fixtures: rows }, expectedSaved: expectedSaved.current });
    if (locked || !command.success) return;
    setPending(true);
    setNotice('');
    setFailure('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command.data), signal: AbortSignal.timeout(3000) });
      if (response.status === 409) {
        setFailure('Der gespeicherte Patch oder der Fixture-Katalog wurde inzwischen geändert. Lade Rigs neu.');
        return;
      }
      if (response.status === 423) {
        setFailure('Schalte DMX Control aus, bevor du die DMX-Zuordnung oder feste Ausrichtung eines SpotOne übernimmst.');
        return;
      }
      if (!response.ok) throw new Error('Patch request failed');
      expectedSaved.current = command.data.patch;
      if (action === 'apply') {
        const active = rigPatchForDmx(command.data.patch);
        setActiveRows(active.fixtures);
        setNotice(active.fixtures.length === command.data.patch.fixtures.length
          ? 'Patch gespeichert und für DMX übernommen.'
          : 'Rig-Entwurf gespeichert. Ausgabebereite Fixtures für DMX übernommen.');
      } else {
        setNotice('Entwurf gespeichert. Für DMX gilt der zuletzt übernommene Patch.');
      }
    } catch {
      setFailure('Der Dev-Server hat die Änderung nicht bestätigt. Lade die Seite neu, um den gespeicherten Stand zu prüfen.');
    } finally { setPending(false); }
  }

  const fixtureName = (row: AssignedRigPatchFields) => catalog.find(fixture => fixture.id === row.fixtureId)?.name ?? row.name ?? 'Fixture';

  function renderPositionForm(truss: RigTrussFields) {
    const trussId = truss.id;
    if (newPosition?.trussId !== trussId) return null;
    const fieldId = `rig-new-truss-position-${trussId}`;
    const name = newPosition.name.trim();
    const duplicate = Boolean(name && rigPositionIds(truss).some(position => position.toLowerCase() === name.toLowerCase()));
    return <form class="rigging-fields" aria-label="Neue Traversenposition"
      onSubmit={event => {
        event.preventDefault();
        if (!locked && name && !duplicate) addPosition(truss, name);
      }}>
      <label>
        Name der neuen Position
        <input id={fieldId} value={newPosition.name} required disabled={locked} maxLength={rigFixtureNameLimit}
          aria-invalid={duplicate} aria-describedby={duplicate ? `${fieldId}-error` : undefined}
          onInput={event => setNewPosition({ ...newPosition, name: event.currentTarget.value })} />
        {duplicate && <span id={`${fieldId}-error`} class="rig-patch-error">Dieser Positionsname ist hier bereits vergeben oder als Standardposition reserviert.</span>}
      </label>
      <button type="submit" disabled={locked || !name || duplicate}>Position anlegen</button>
      <button type="button" onClick={() => {
        nextFocus.current = `rig-add-position-${trussId}`;
        setNewPosition(undefined);
      }}>Abbrechen</button>
    </form>;
  }

  function catalogAddress(fixture: CatalogFixture) {
    return fixture.preferredStartAddress === undefined
      ? activeRows.find(row => row.fixtureId === fixture.id)?.startAddress
      : String(fixture.preferredStartAddress);
  }

  function moveFixture(id: string, target: DropTarget) {
    const fixture = catalog.find(item => item.id === id);
    if (!fixture || locked) return;
    const result = moveRigFixture(rows, trusses, { id, startAddress: catalogAddress(fixture),
      ...rigFixtureAddressing(fixture) }, target);
    if ('error' in result) {
      setFailure(result.error);
      document.getElementById(handleId(id))?.focus();
      return;
    }
    setFailure('');
    nextFocus.current = handleId(id);
    setRows(result.rows);
    const truss = trusses.find(item => item.id === target.trussId);
    setNotice(`${fixture.name} · ${truss?.name} / ${target.positionId}. Speichere den Entwurf.`);
  }

  function renderHandle(id: string, name: string) {
    return <DragHandle id={handleId(id)} label={`${name} verschieben`} disabled={locked} {...drag.handle(id)} />;
  }

  function renderPositions(positions: readonly { positionId: string; fixtures: AssignedRigPatchFields[] }[],
    trussId: string, label: string) {
    return <RigFixtureList label={label} empty={!positions.length} emptyMessage="Lege zuerst eine Lichtposition an.">
      {positions.flatMap(({ positionId, fixtures }) => (fixtures.length ? fixtures : [undefined]).map(row => {
        const fixtureId = row?.fixtureId;
        const name = row ? fixtureName(row) : 'Frei';
        const saved = fixtureId && expectedSaved.current?.fixtures.find(item => item.fixtureId === fixtureId);
        const placementSaved = row && saved && sameRigPosition(row, saved) &&
          row.startAddress === saved.startAddress && row.universe === saved.universe && row.profileId === saved.profileId && sameSpotOneAim(row.frontAim, saved.frontAim);
        const active = row && activeRows.find(item => item.fixtureId === row.fixtureId);
        const pendingDmx = row && (!active || !sameRigPosition(row, active) || row.startAddress !== active.startAddress
          || row.universe !== active.universe || !sameSpotOneAim(row.frontAim, active.frontAim));
        const reason = row && fixtureDmxBlockReason(row);
        const target = { positionId, trussId, fixtureId };
        const targetId = JSON.stringify([trussId, positionId, fixtureId]);
        const targetLabel = `${label} / ${positionId}${row ? ` · ${name}` : ''}`;
        const enabled = !locked && (!fixtureId || drag.picked !== fixtureId);
        return <tr key={fixtureId ?? positionId} {...drag.target(targetId, target, enabled)}>
          <td>{fixtureId && renderHandle(fixtureId, name)}</td>
          <th scope="row">{name}{pendingDmx &&
            <small> · {placementSaved ? 'Im Rig gespeichert' : 'Ungespeicherte Änderung'} · {reason ?? 'DMX-Übernahme ausstehend'}</small>}</th>
          <td>{positionId}{drag.showDropButtons && enabled && <button type="button" class="button button--secondary button--compact"
            aria-label={`Hier ablegen: ${targetLabel}`} onClick={() => drag.move(target)}>Hier ablegen</button>}</td>
          <td>{row?.startAddress ?? '–'}</td>
        </tr>;
      }))}
    </RigFixtureList>;
  }

  const unplaced = catalog.filter(fixture => !rows.some(row => row.fixtureId === fixture.id));
  const pickedName = catalog.find(fixture => fixture.id === drag.picked)?.name;
  return <section class="rig-patch" aria-label="Rigging" onKeyDown={event => {
    if (event.key !== 'Escape' || !drag.picked) return;
    document.getElementById(handleId(drag.picked))?.focus();
    drag.cancel();
  }}>
    <div class="rig-patch-toolbar">
      <button id="rig-add-truss" type="button" disabled={locked} onClick={addTruss}>Traverse hinzufügen</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('save')}>Entwurf speichern</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('apply')}>Für DMX übernehmen</button>
      <a class="button button--secondary" href="/fixtures/">Fixture-Katalog</a>
      <p role="status">{pickedName ? `${pickedName} ausgewählt. Lege es auf einer Zielzeile ab.` : notice}</p>
      {failure && <p class="rig-patch-error" role="alert">{failure}</p>}
    </div>
    {unplaced.length > 0 && <section class="rigging-truss" aria-label="Unplatzierte Fixtures">
      <h2>Unplatzierte Fixtures</h2>
      <RigFixtureList label="Unplatzierte Fixtures" empty={false} emptyMessage="">
        {unplaced.map(fixture => {
          const address = catalogAddress(fixture);
          return <tr key={fixture.id}>
            <td>{address && renderHandle(fixture.id, fixture.name)}</td>
            <th scope="row">{fixture.name}</th>
            <td>{!address ? <a href="/fixtures/">Startadresse eintragen</a>
              : fixtureDmxBlockReason(fixture) ?? '–'}</td>
            <td>{address ?? '–'}</td>
          </tr>;
        })}
      </RigFixtureList>
    </section>}
    {!trusses.length && loaded && <p class="rigging-empty">Lege eine Traverse an und speichere den Entwurf.</p>}
    {trusses.map((truss, index) => {
      const { id, name } = truss;
      const fixtures = rows.filter(row => row.trussId === id);

      const error = errors.trusses[index];
      const label = name.trim() || `Traverse ${index + 1}`;
      const positions = configuredRigPositionIds(truss);
      const groups = riggingGroups(id, [...new Set([...positions, ...fixtures.map(row => row.positionId)])]
        .map(positionId => ({ positionId, fixtures: fixtures.filter(row => row.positionId === positionId) })));
      const saved = expectedSaved.current?.trusses.find(traverse => traverse.id === id);
      const changed = !saved || saved.name !== name.trim() ||
        JSON.stringify(saved.positions ?? []) !== JSON.stringify(truss.positions ?? []);
      return <RigTrussDisclosure key={id} id={id} label={label} onContentReady={focusPendingField}>
        <details class="rigging-settings">
          <summary>{`${label} bearbeiten`}{error && <span class="rig-patch-error"> · Name prüfen</span>}</summary>
          <form class="rigging-fields" aria-label={`Entwurf für ${label} bearbeiten`}
            onSubmit={event => {
              event.preventDefault();
              if (!invalid && changed) void submit('save');
            }}>
            <label>
              Traversenname
              <input id={`rig-truss-${id}`} value={name} required disabled={locked} maxLength={rigFixtureNameLimit}
                aria-invalid={Boolean(error)} aria-describedby={error ? `rig-truss-error-${id}` : undefined}
                onInput={event => renameTruss(id, event.currentTarget.value)} />
              {error && <span id={`rig-truss-error-${id}`} class="rig-patch-error">{error}</span>}
            </label>
            <button type="submit" disabled={locked || invalid || !changed}>Entwurf speichern</button>
            <div>
              <button type="button" disabled={locked || fixtures.length > 0}
                aria-describedby={fixtures.length ? `rig-truss-remove-hint-${id}` : undefined}
                aria-label={`Traverse ${label} entfernen`} onClick={() => removeTruss(id)}>Entfernen</button>
              {fixtures.length > 0 && <p id={`rig-truss-remove-hint-${id}`}>Ordne die Fixtures zuerst einer anderen Traverse zu oder löse die Zuordnung unter Fixtures.</p>}
            </div>
            <button type="button" id={`rig-add-position-${id}`} disabled={locked || Boolean(error)}
              aria-label={`Lichtposition auf ${label} hinzufügen`}
              onClick={() => startPosition(id)}>Lichtposition hinzufügen</button>
            {loaded && <small class="rigging-truss-status">
              {!saved ? 'Noch nicht gespeichert' : changed ? 'Ungespeicherte Änderungen' : 'Im Entwurf gespeichert'}
            </small>}
          </form>
          {positions.length > 0 && <p>Lichtpositionen: {positions.join(', ')}</p>}
          {renderPositionForm(truss)}
        </details>
        {groups.areas.length > 0 && <div class="rigging-areas">
          {groups.areas.map(area => <section key={area.label} class="rigging-area" aria-labelledby={`rig-area-${id}-${area.label}`}>
            <h3 id={`rig-area-${id}-${area.label}`}>{area.label}</h3>
            {renderPositions(area.fixtures, id, `${label} · ${area.label}`)}
          </section>)}
        </div>}
        {(groups.direct.length > 0 || !groups.areas.length) && renderPositions(groups.direct, id, label)}
      </RigTrussDisclosure>;
    })}
  </section>;
}
