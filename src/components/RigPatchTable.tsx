import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import Icon from '@hfanieng/ui/icon';
import { RIG_POSITIONS, isStandardRigPosition, riggingGroups } from '../domain/rig';
import type { CatalogFixture } from '../domain/fixture-catalog';
import CatalogSelect from './CatalogSelect';
import RigFixtureList from './RigFixtureList';
import { defaultRigPatchFields, rigFixtureNameLimit, rigPatchCommandSchema, rigPatchStateSchema, rigPositionIds, validateRigDraft,
  type AssignedRigPatchFields, type RigPatchState, type RigPositionFields, type RigTrussFields } from '../domain/rig-patch-draft';

interface PatchRow extends AssignedRigPatchFields {
  id: number;
}

const endpoint = '/api/rig-patch';
const addTrussOption = '__add_truss__';
const withRowIds = (fixtures: readonly AssignedRigPatchFields[]) => fixtures.map((fields, id) => ({ ...fields, id }));

function focusRigField(id: string) {
  const field = document.getElementById(id);
  if (!field) return false;
  const details = field?.closest('details');
  if (details) details.open = true;
  const trigger = field?.closest('.catalog-select')?.querySelector<HTMLButtonElement>('.searchable-select__trigger');
  (trigger ?? field)?.focus();
  return true;
}

export default function RigPatchTable() {
  const [rows, setRows] = useState<PatchRow[]>(() => withRowIds(defaultRigPatchFields().fixtures));
  const [trusses, setTrusses] = useState<RigTrussFields[]>(() => defaultRigPatchFields().trusses);
  const [catalog, setCatalog] = useState<readonly CatalogFixture[]>([]);
  const [selectedFixture, setSelectedFixture] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('Lade den gespeicherten Patch …');
  const [failure, setFailure] = useState('');
  const [editingRow, setEditingRow] = useState<number>();
  const [newPosition, setNewPosition] = useState<{ rowId: number; name: string; source: string }>();
  const nextTrussId = useRef(1);
  const nextRowId = useRef(RIG_POSITIONS.length);
  const nextFocus = useRef<string | null>(null);
  const fixtureForNewTruss = useRef<{ trussId: string; rowId: number }>();
  const expectedSaved = useRef<RigPatchState['saved']>();
  const errors = validateRigDraft(trusses, rows);
  const locked = !loaded || pending;
  const invalid = errors.trusses.some(Boolean) || errors.fixtures.some(error => Object.keys(error).length > 0);
  const available = catalog.filter(fixture => !rows.some(row => row.fixtureId === fixture.id));

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error('Patch request failed');
        const state = rigPatchStateSchema.parse(await response.json());
        if (!active) return;
        const savedRows = withRowIds(state.saved.fixtures);
        const fixtureId = location.hash.startsWith('#fixture-') ? location.hash.slice('#fixture-'.length) : '';
        if (fixtureId && state.catalog?.some(fixture => fixture.id === fixtureId)) {
          const row = savedRows.find(item => item.fixtureId === fixtureId);
          if (row) {
            setEditingRow(row.id);
            nextFocus.current = `rig-trussId-${row.id}`;
          } else {
            setSelectedFixture(fixtureId);
            nextFocus.current = 'rig-place-fixture';
          }
        }
        setRows(savedRows);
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

  function restoreFocus() {
    if (nextFocus.current && focusRigField(nextFocus.current)) nextFocus.current = null;
  }

  useLayoutEffect(restoreFocus, [rows, trusses, editingRow, newPosition?.rowId]);

  function addTruss(rowId?: number) {
    let id = `truss-${nextTrussId.current++}`;
    while (trusses.some(truss => truss.id === id)) id = `truss-${nextTrussId.current++}`;
    if (rowId !== undefined) {
      update(rowId, 'trussId', id);
      fixtureForNewTruss.current = { trussId: id, rowId };
    }
    nextFocus.current = `rig-truss-${id}`;
    setTrusses(current => [...current, { id, name: '' }]);
    setNotice(rowId === undefined
      ? 'Traverse im Entwurf angelegt. Gib ihr einen Namen und speichere den Entwurf.'
      : 'Fixture der neuen Traverse zugeordnet. Gib der Traverse einen Namen und prüfe die Lichtposition.');
  }

  function renameTruss(id: string, name: string) {
    setTrusses(current => current.map(truss => truss.id === id ? { ...truss, name } : truss));
    setNotice('Ungespeicherte Änderungen.');
  }

  function startPosition(rowId: number) {
    setEditingRow(rowId);
    const field = `rig-new-position-${rowId}`;
    if (newPosition?.rowId === rowId) {
      focusRigField(field);
      return;
    }
    nextFocus.current = field;
    setNewPosition({ rowId, name: '', source: '' });
  }

  function confirmTrussName(truss: RigTrussFields) {
    const origin = fixtureForNewTruss.current;
    const fixture = rows.find(row => row.trussId === truss.id && origin?.trussId === truss.id && row.id === origin.rowId)
      ?? rows.find(row => row.trussId === truss.id && !row.positionId);
    if (!fixture) return;
    const freePosition = rigPositionIds(truss).some(position => canAssignPosition(fixture.id, position));
    if (!freePosition && fixture.fixtureId) {
      startPosition(fixture.id);
      return;
    }
    nextFocus.current = `rig-positionId-${fixture.id}`;
    setEditingRow(fixture.id);
    restoreFocus();
  }

  function canAssignPosition(rowId: number, position: string) {
    return !isStandardRigPosition(position) || !rows.some(row => row.id !== rowId && row.positionId === position);
  }

  function removeTruss(id: string) {
    if (rows.some(row => row.trussId === id)) return;
    nextFocus.current = 'rig-add-truss';
    setTrusses(current => current.filter(truss => truss.id !== id));
    setNotice('Ungespeicherte Änderungen.');
  }

  function placeFixture() {
    const fixture = available.find(item => item.id === selectedFixture);
    if (!fixture) return;
    const id = nextRowId.current++;
    nextFocus.current = `rig-trussId-${id}`;
    setEditingRow(id);
    setRows(current => [...current, { id, fixtureId: fixture.id, trussId: '', positionId: '',
      startAddress: fixture.preferredStartAddress === undefined ? '' : String(fixture.preferredStartAddress) }]);
    setSelectedFixture('');
    setNotice('Wähle Traverse, Lichtposition und DMX-Startadresse.');
  }

  function unplaceFixture(id: number) {
    if (newPosition?.rowId === id) setNewPosition(undefined);
    if (editingRow === id) setEditingRow(undefined);
    nextFocus.current = 'rig-catalog-fixture';
    setRows(current => current.filter(row => row.id !== id));
    setNotice('Fixture aus dem Rig-Entwurf gelöst.');
  }

  function toggleFixtureEditor(row: PatchRow) {
    if (editingRow === row.id) {
      setEditingRow(undefined);
      setNewPosition(undefined);
      return;
    }
    if (newPosition) setNewPosition(undefined);
    nextFocus.current = `rig-trussId-${row.id}`;
    setEditingRow(row.id);
  }

  function update(id: number, field: 'trussId' | 'positionId' | 'startAddress', value: string) {
    if (field !== 'startAddress') nextFocus.current = `rig-${field}-${id}`;
    if (field === 'trussId' && newPosition?.rowId === id) setNewPosition(undefined);
    setRows(current => current.map(row => {
      if (row.id !== id) return row;
      if (field === 'trussId') {
        const options = rigPositionIds(trusses.find(truss => truss.id === value));
        return { ...row, trussId: value, positionId: options.includes(row.positionId) ? row.positionId : '' };
      }
      return { ...row, [field]: value };
    }));
    setNotice('Ungespeicherte Änderungen.');
  }

  function addPosition(rowId: number, trussId: string, position: RigPositionFields) {
    setTrusses(current => current.map(truss => truss.id === trussId
      ? { ...truss, positions: [...(truss.positions ?? []), position] } : truss));
    setNewPosition(undefined);
    update(rowId, 'positionId', position.id);
    setNotice('Position angelegt und dem Fixture zugeordnet. Speichere den Entwurf.');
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

  const fixtureName = (row: PatchRow) => catalog.find(fixture => fixture.id === row.fixtureId)?.name ?? row.name ?? 'Fixture';

  function renderFixtureEditor(row: PatchRow) {
    const { id, fixtureId, trussId, positionId, startAddress } = row;
    const error = errors.fixtures[rows.indexOf(row)];
    const name = fixtureName(row);
    const truss = trusses.find(item => item.id === trussId);
    const positionDraft = newPosition?.rowId === id ? newPosition : undefined;
    const positionName = positionDraft?.name.trim() ?? '';
    const signal = RIG_POSITIONS.find(position => position === positionDraft?.source);
    const duplicate = positionName && trusses.some(item =>
      rigPositionIds(item).some(position => position.toLowerCase() === positionName.toLowerCase()));
    return <div id={`rig-fixture-editor-${id}`} class="rig-fixture-editor" role="group" aria-label={`Bearbeitung für ${name}`}>
      <div class="rigging-fields">
        <label>
          Traverse
          <CatalogSelect id={`rig-trussId-${id}`} value={trussId} aria-label={`Traverse für ${name}`} required disabled={locked}
            aria-invalid={Boolean(error.trussId)} aria-describedby={error.trussId ? `rig-fixture-truss-error-${id}` : undefined}
            onChange={event => {
              const value = event.currentTarget.value;
              if (value === addTrussOption) addTruss(id);
              else update(id, 'trussId', value);
            }}>
            <option value="">Traverse auswählen</option>
            {trusses.map(truss => <option key={truss.id} value={truss.id}>{truss.name.trim() || 'Unbenannte Traverse'}</option>)}
            <option value={addTrussOption}>Traverse hinzufügen …</option>
          </CatalogSelect>
          {error.trussId && <span id={`rig-fixture-truss-error-${id}`} class="rig-patch-error">{error.trussId}</span>}
        </label>
        <label>
          Lichtposition
          <CatalogSelect id={`rig-positionId-${id}`} value={positionId} aria-label={`Lichtposition für ${name}`} required disabled={locked}
            aria-invalid={Boolean(error.positionId)} aria-describedby={error.positionId ? `rig-position-error-${id}` : undefined}
            onChange={event => update(id, 'positionId', event.currentTarget.value)}>
            <option value="">Position auswählen</option>
            {rigPositionIds(truss).map(position => <option key={position} value={position}
              disabled={!canAssignPosition(id, position)}>{position}</option>)}
          </CatalogSelect>
          {error.positionId && <span id={`rig-position-error-${id}`} class="rig-patch-error">{error.positionId}</span>}
        </label>
        <label>
          DMX-Startadresse
          <input value={startAddress} inputMode="numeric" aria-label={`DMX-Startadresse für ${name}`} required disabled={locked}
            aria-invalid={Boolean(error.startAddress)} aria-describedby={error.startAddress ? `rig-address-error-${id}` : undefined}
            onInput={event => update(id, 'startAddress', event.currentTarget.value)} />
          {error.startAddress && <span id={`rig-address-error-${id}`} class="rig-patch-error">{error.startAddress}</span>}
        </label>
        {truss && fixtureId && !positionDraft && <button type="button" disabled={locked}
          aria-label={`Position auf ${truss.name} für ${name} hinzufügen`}
          onClick={() => startPosition(id)}>Position hinzufügen</button>}
      </div>
      {positionDraft && truss && <form class="rigging-fields" aria-label="Neue Traversenposition"
        onSubmit={event => {
          event.preventDefault();
          if (!locked && positionName && !duplicate && signal) addPosition(id, trussId, { id: positionName, sourceId: signal });
        }}>
        <label>
          Name der neuen Position
          <input id={`rig-new-position-${id}`} value={positionDraft.name} required disabled={locked} maxLength={rigFixtureNameLimit}
            aria-invalid={Boolean(duplicate)} aria-describedby={duplicate ? `rig-new-position-error-${id}` : undefined}
            onInput={event => setNewPosition({ ...positionDraft, name: event.currentTarget.value })} />
          {duplicate && <span id={`rig-new-position-error-${id}`} class="rig-patch-error">Dieser Positionsname ist bereits vergeben.</span>}
        </label>
        <label>
          Lichtsignal übernehmen von
          <CatalogSelect value={positionDraft.source} required disabled={locked}
            onChange={event => setNewPosition({ ...positionDraft, source: event.currentTarget.value })}>
            <option value="">Lichtsignal auswählen</option>
            {RIG_POSITIONS.map(position => <option key={position} value={position}>{position}</option>)}
          </CatalogSelect>
        </label>
        <button type="submit" disabled={locked || !positionName || Boolean(duplicate) || !signal}>Position anlegen</button>
        <button type="button" onClick={() => setNewPosition(undefined)}>Abbrechen</button>
      </form>}
    </div>;
  }

  function renderFixtures(fixtures: readonly PatchRow[], label: string, emptyMessage = 'Keine Fixtures platziert.') {
    const open = fixtures.find(row => row.id === editingRow);
    return <RigFixtureList label={label} empty={!fixtures.length} emptyMessage={emptyMessage}
      editor={open && renderFixtureEditor(open)} onRender={restoreFocus}>
      {fixtures.map(row => {
        const { id, positionId, startAddress } = row;
        const name = fixtureName(row);
        const editing = open === row;
        const editLabel = editing ? `Bearbeitung für ${name} schließen` : `${name} bearbeiten`;
        const removeLabel = `${name} aus dem Rig lösen`;
        return <tr key={id} data-rig-fixture={id}>
          <td class="data-table__actions"><div class="rig-fixture-actions" role="group" aria-label={`Aktionen für ${name}`}>
            <button type="button" class="button button--secondary button--compact button--icon" id={`rig-fixture-edit-${id}`}
              aria-label={editLabel} title={editLabel} aria-expanded={editing}
              aria-controls={editing ? `rig-fixture-editor-${id}` : undefined} disabled={locked} onClick={() => toggleFixtureEditor(row)}>
              <Icon name={editing ? 'close' : 'edit'} size={16} />
            </button>
            <button type="button" class="button button--secondary button--compact button--icon"
              aria-label={removeLabel} title={removeLabel} disabled={locked} onClick={() => unplaceFixture(id)}>
              <Icon name="delete" size={16} />
            </button>
          </div></td>
          <th scope="row">{name}
            {Object.keys(errors.fixtures[rows.indexOf(row)]).length > 0 && <span class="rig-patch-error">Patch prüfen</span>}
          </th>
          <td>{positionId || '–'}</td>
          <td>{startAddress || '–'}</td>
        </tr>;
      })}
    </RigFixtureList>;
  }

  const unassigned = rows.filter(row => !trusses.some(truss => truss.id === row.trussId));

  return <section class="rig-patch" aria-label="Rigging">
    <div class="rig-patch-toolbar">
      <button id="rig-add-truss" type="button" disabled={locked} onClick={() => addTruss()}>Traverse hinzufügen</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('save')}>Entwurf speichern</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('apply')}>Für DMX übernehmen</button>
      <p role="status">{notice}</p>
      {failure && <p class="rig-patch-error" role="alert">{failure}</p>}
    </div>
    {loaded && <div class="rig-patch-toolbar rig-placement" role="group" aria-label="Fixture platzieren">
      <label>
        Fixture aus dem Katalog
        <CatalogSelect id="rig-catalog-fixture" value={selectedFixture} aria-label="Fixture aus dem Katalog" disabled={locked || !available.length}
          onChange={event => setSelectedFixture(event.currentTarget.value)}>
          <option value="">{available.length ? 'Fixture auswählen' : 'Keine unplatzierten Fixtures'}</option>
          {available.map(fixture => <option key={fixture.id} value={fixture.id}>{fixture.name}</option>)}
        </CatalogSelect>
      </label>
      <button id="rig-place-fixture" type="button" disabled={locked || !selectedFixture} onClick={placeFixture}>Fixture platzieren</button>
    </div>}
    {!trusses.length && <p class="rigging-empty">Lege eine Traverse an, um ihr Fixtures zuzuordnen.</p>}
    {trusses.map((truss, index) => {
      const { id, name } = truss;
      const fixtures = rows.filter(row => row.trussId === id);
      const groups = riggingGroups(id, fixtures);
      const error = errors.trusses[index];
      const label = name.trim() || `Traverse ${index + 1}`;
      return <section key={id} class="rigging-truss" aria-labelledby={`rig-truss-heading-${id}`}>
        <h2 id={`rig-truss-heading-${id}`}>{label}</h2>
        <details class="rigging-settings">
          <summary>{`${label} bearbeiten`}{error && <span class="rig-patch-error"> · Name prüfen</span>}</summary>
          <div class="rigging-fields">
            <label>
              Traversenname
              <input id={`rig-truss-${id}`} value={name} required disabled={locked} maxLength={rigFixtureNameLimit}
                aria-invalid={Boolean(error)} aria-describedby={error ? `rig-truss-error-${id}` : undefined}
                onInput={event => renameTruss(id, event.currentTarget.value)}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.isComposing) return;
                  event.preventDefault();
                  if (!error) confirmTrussName(truss);
                }} />
              {error && <span id={`rig-truss-error-${id}`} class="rig-patch-error">{error}</span>}
            </label>
            <div>
              <button type="button" disabled={locked || fixtures.length > 0}
                aria-describedby={fixtures.length ? `rig-truss-remove-hint-${id}` : undefined}
                aria-label={`Traverse ${label} entfernen`} onClick={() => removeTruss(id)}>Entfernen</button>
              {fixtures.length > 0 && <p id={`rig-truss-remove-hint-${id}`}>Ordne zuerst die Fixtures um.</p>}
            </div>
          </div>
        </details>
        {groups.areas.map(area => <section key={area.label} class="rigging-area" aria-labelledby={`rig-area-${id}-${area.label}`}>
          <h3 id={`rig-area-${id}-${area.label}`}>{area.label}</h3>
          {renderFixtures(area.fixtures, `${label} · ${area.label}`)}
        </section>)}
        {(groups.direct.length > 0 || !groups.areas.length) && renderFixtures(groups.direct, label,
          'Diese Traverse ist leer. Wähle sie im Feld „Traverse“ eines vorhandenen Fixtures aus.')}
      </section>;
    })}
    {unassigned.length > 0 && <section class="rigging-truss" aria-labelledby="rig-unassigned-heading">
      <h2 id="rig-unassigned-heading">Ohne Traverse</h2>
      {renderFixtures(unassigned, 'Fixtures ohne Traverse')}
    </section>}
  </section>;
}
