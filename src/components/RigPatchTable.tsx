import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { RIG_POSITIONS, riggingGroups } from '../domain/rig';
import type { CatalogFixture } from '../domain/fixture-catalog';
import CatalogSelect from './CatalogSelect';
import RigFixtureList from './RigFixtureList';
import { defaultRigPatchFields, rigFixtureNameLimit, rigPatchCommandSchema, rigPatchStateSchema, rigPositionIds, validateRigDraft,
  type AssignedRigPatchFields, type RigPatchState, type RigPositionFields, type RigTrussFields } from '../domain/rig-patch-draft';

const endpoint = '/api/rig-patch';

export default function RigPatchTable() {
  const [rows, setRows] = useState<AssignedRigPatchFields[]>([]);
  const [trusses, setTrusses] = useState<RigTrussFields[]>(() => defaultRigPatchFields().trusses);
  const [catalog, setCatalog] = useState<readonly CatalogFixture[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('Lade den gespeicherten Patch …');
  const [failure, setFailure] = useState('');
  const [newPosition, setNewPosition] = useState<{ trussId: string; name: string; source: string }>();
  const nextTrussId = useRef(1);
  const nextFocus = useRef<string | null>(null);
  const expectedSaved = useRef<RigPatchState['saved']>();
  const errors = validateRigDraft(trusses, rows);
  const locked = !loaded || pending;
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

  useLayoutEffect(() => {
    const field = nextFocus.current && document.getElementById(nextFocus.current);
    if (!field) return;
    const details = field.closest('details');
    if (details) details.open = true;
    field.focus();
    nextFocus.current = null;
  }, [trusses, newPosition?.trussId]);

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
    setNewPosition({ trussId, name: '', source: '' });
  }

  function removeTruss(id: string) {
    if (rows.some(row => row.trussId === id)) return;
    if (newPosition?.trussId === id) setNewPosition(undefined);
    nextFocus.current = 'rig-add-truss';
    setTrusses(current => current.filter(truss => truss.id !== id));
    setNotice('Ungespeicherte Änderungen.');
  }

  function addPosition(trussId: string, position: RigPositionFields) {
    setTrusses(current => current.map(truss => truss.id === trussId
      ? { ...truss, positions: [...(truss.positions ?? []), position] } : truss));
    nextFocus.current = `rig-add-position-${trussId}`;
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
      if (!response.ok) throw new Error('Patch request failed');
      expectedSaved.current = command.data.patch;
      setNotice(action === 'apply' ? 'Patch gespeichert und für DMX übernommen.' : 'Entwurf gespeichert. Für DMX gilt der zuletzt übernommene Patch.');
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
    const source = RIG_POSITIONS.find(position => position === newPosition.source);
    const duplicate = Boolean(name && rigPositionIds(truss).some(position => position.toLowerCase() === name.toLowerCase()));
    return <form class="rigging-fields" aria-label="Neue Traversenposition"
      onSubmit={event => {
        event.preventDefault();
        if (!locked && name && !duplicate && source) addPosition(trussId, { id: name, sourceId: source });
      }}>
      <label>
        Name der neuen Position
        <input id={fieldId} value={newPosition.name} required disabled={locked} maxLength={rigFixtureNameLimit}
          aria-invalid={duplicate} aria-describedby={duplicate ? `${fieldId}-error` : undefined}
          onInput={event => setNewPosition({ ...newPosition, name: event.currentTarget.value })} />
        {duplicate && <span id={`${fieldId}-error`} class="rig-patch-error">Dieser Positionsname ist hier bereits vergeben oder als Standardposition reserviert.</span>}
      </label>
      <label>
        Lichtsignal übernehmen von
        <CatalogSelect value={newPosition.source} required disabled={locked}
          onChange={event => setNewPosition({ ...newPosition, source: event.currentTarget.value })}>
          <option value="">Lichtsignal auswählen</option>
          {RIG_POSITIONS.map(position => <option key={position} value={position}>{position}</option>)}
        </CatalogSelect>
      </label>
      <button type="submit" disabled={locked || !name || duplicate || !source}>Position anlegen</button>
      <button type="button" onClick={() => {
        nextFocus.current = `rig-add-position-${trussId}`;
        setNewPosition(undefined);
      }}>Abbrechen</button>
    </form>;
  }

  function renderFixtures(fixtures: readonly AssignedRigPatchFields[], label: string, emptyMessage = 'Keine Fixtures zugeordnet.') {
    return <RigFixtureList label={label} empty={!fixtures.length} emptyMessage={emptyMessage}>
      {fixtures.map(row => (
        <tr key={row.fixtureId ?? row.positionId}>
          <th scope="row">{fixtureName(row)}</th>
          <td>{row.positionId}</td>
          <td>{row.startAddress}</td>
        </tr>
      ))}
    </RigFixtureList>;
  }

  return <section class="rig-patch" aria-label="Rigging">
    <div class="rig-patch-toolbar">
      <button id="rig-add-truss" type="button" disabled={locked} onClick={addTruss}>Traverse hinzufügen</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('save')}>Entwurf speichern</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('apply')}>Für DMX übernehmen</button>
      <a class="button button--secondary" href="/fixtures/">Zuordnungen in Fixtures</a>
      <p role="status">{notice}</p>
      {failure && <p class="rig-patch-error" role="alert">{failure}</p>}
    </div>
    {!trusses.length && loaded && <p class="rigging-empty">Lege eine Traverse an und speichere den Entwurf.</p>}
    {trusses.map((truss, index) => {
      const { id, name } = truss;
      const fixtures = rows.filter(row => row.trussId === id);
      const groups = riggingGroups(id, fixtures);
      const error = errors.trusses[index];
      const label = name.trim() || `Traverse ${index + 1}`;
      const saved = expectedSaved.current?.trusses.find(traverse => traverse.id === id);
      const changed = !saved || saved.name !== name.trim() ||
        JSON.stringify(saved.positions ?? []) !== JSON.stringify(truss.positions ?? []);
      return <section key={id} class="rigging-truss" aria-labelledby={`rig-truss-heading-${id}`}>
        <h2 id={`rig-truss-heading-${id}`}>{label}</h2>
        <details class="rigging-settings">
          <summary>{`${label} bearbeiten`}{error && <span class="rig-patch-error"> · Name prüfen</span>}</summary>
          <form class="rigging-fields rigging-truss-fields" aria-label={`Entwurf für ${label} bearbeiten`}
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
              {fixtures.length > 0 && <p id={`rig-truss-remove-hint-${id}`}>Löse oder ändere die Zuordnungen zuerst unter Fixtures.</p>}
            </div>
            <button type="button" id={`rig-add-position-${id}`} disabled={locked || Boolean(error)}
              aria-label={`Lichtposition auf ${label} hinzufügen`}
              onClick={() => startPosition(id)}>Lichtposition hinzufügen</button>
            {loaded && <small class="rigging-truss-status">
              {!saved ? 'Noch nicht gespeichert' : changed ? 'Ungespeicherte Änderungen' : 'Im Entwurf gespeichert'}
            </small>}
          </form>
          {truss.positions?.length ? <p>Lichtpositionen: {truss.positions.map(position => position.id).join(', ')}</p> : null}
          {renderPositionForm(truss)}
        </details>
        {groups.areas.length > 0 && <div class="rigging-areas">
          {groups.areas.map(area => <section key={area.label} class="rigging-area" aria-labelledby={`rig-area-${id}-${area.label}`}>
            <h3 id={`rig-area-${id}-${area.label}`}>{area.label}</h3>
            {renderFixtures(area.fixtures, `${label} · ${area.label}`)}
          </section>)}
        </div>}
        {(groups.direct.length > 0 || !groups.areas.length) && renderFixtures(groups.direct, label,
          'Keine Fixtures zugeordnet. Die Zuordnung erfolgt unter Fixtures.')}
      </section>;
    })}
  </section>;
}
