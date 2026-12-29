import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { RIG_POSITIONS } from '../domain/rig';
import { defaultRigPatchFields, rigFixtureNameLimit, rigPatchCommandSchema, rigPatchStateSchema, validateRigDraft,
  type AssignedRigPatchFields, type RigTrussFields } from '../domain/rig-patch-draft';

interface PatchRow extends AssignedRigPatchFields {
  id: number;
}

const endpoint = '/api/rig-patch';
const withRowIds = (fixtures: readonly AssignedRigPatchFields[]) => fixtures.map((fields, id) => ({ ...fields, id }));

export default function RigPatchTable() {
  const [rows, setRows] = useState<PatchRow[]>(() => withRowIds(defaultRigPatchFields().fixtures));
  const [trusses, setTrusses] = useState<RigTrussFields[]>(() => defaultRigPatchFields().trusses);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('Lade den gespeicherten Patch …');
  const [failure, setFailure] = useState('');
  const nextId = useRef(RIG_POSITIONS.length);
  const nextTrussId = useRef(1);
  const nextFocus = useRef<string | null>(null);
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
        setRows(withRowIds(state.saved.fixtures));
        setTrusses(state.saved.trusses);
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
    if (nextFocus.current) document.getElementById(nextFocus.current)?.focus();
    nextFocus.current = null;
  }, [rows, trusses]);

  function addTruss() {
    let id = `truss-${nextTrussId.current++}`;
    while (trusses.some(truss => truss.id === id)) id = `truss-${nextTrussId.current++}`;
    nextFocus.current = `rig-truss-${id}`;
    setTrusses(current => [...current, { id, name: '' }]);
    setNotice('Ungespeicherte Änderungen.');
  }

  function renameTruss(id: string, name: string) {
    setTrusses(current => current.map(truss => truss.id === id ? { ...truss, name } : truss));
    setNotice('Ungespeicherte Änderungen.');
  }

  function removeTruss(id: string) {
    if (rows.some(row => row.trussId === id)) return;
    nextFocus.current = 'rig-add-truss';
    setTrusses(current => current.filter(truss => truss.id !== id));
    setNotice('Ungespeicherte Änderungen.');
  }

  function add() {
    const id = nextId.current++;
    nextFocus.current = `rig-name-${id}`;
    setRows(current => [...current, { id, name: '', trussId: trusses.length === 1 ? trusses[0].id : '', positionId: '', startAddress: '' }]);
    setNotice('Ungespeicherte Änderungen.');
  }

  function update(id: number, field: keyof AssignedRigPatchFields, value: string) {
    setRows(current => current.map(row => row.id === id ? { ...row, [field]: value } : row));
    setNotice('Ungespeicherte Änderungen.');
  }

  function remove(index: number) {
    const next = rows[index + 1] ?? rows[index - 1];
    nextFocus.current = next ? `rig-name-${next.id}` : 'rig-add';
    setRows(current => current.filter(row => row.id !== rows[index].id));
    setNotice('Ungespeicherte Änderungen.');
  }

  async function submit(action: 'save' | 'apply') {
    const command = rigPatchCommandSchema.safeParse({ action, patch: { trusses, fixtures: rows } });
    if (locked || !command.success) return;
    setPending(true);
    setNotice('');
    setFailure('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command.data), signal: AbortSignal.timeout(3000) });
      if (!response.ok) throw new Error('Patch request failed');
      setNotice(action === 'apply' ? 'Patch gespeichert und für DMX übernommen.' : 'Entwurf gespeichert. Für DMX gilt der zuletzt übernommene Patch.');
    } catch {
      setFailure('Der Dev-Server hat die Änderung nicht bestätigt. Lade die Seite neu, um den gespeicherten Stand zu prüfen.');
    } finally { setPending(false); }
  }

  return <section class="rig-patch" aria-label="ApeLights-Patch">
    <div class="rig-patch-toolbar">
      <button id="rig-add" type="button" disabled={locked} onClick={add}>ApeLight hinzufügen</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('save')}>Entwurf speichern</button>
      <button type="button" disabled={locked || invalid} onClick={() => void submit('apply')}>Für DMX übernehmen</button>
      <p role="status">{notice}</p>
      {failure && <p class="rig-patch-error" role="alert">{failure}</p>}
    </div>
    <section class="rig-trusses" aria-labelledby="rig-trusses-heading">
      <div class="rig-trusses-header">
        <h2 id="rig-trusses-heading">Traversen</h2>
        <button id="rig-add-truss" type="button" disabled={locked} onClick={addTruss}>Traverse hinzufügen</button>
      </div>
      {trusses.length === 0 && <p>Lege eine Traverse an, um ihr ApeLights zuzuordnen.</p>}
      <ul>
        {trusses.map(({ id, name }, index) => {
          const count = rows.filter(row => row.trussId === id).length;
          const error = errors.trusses[index];
          return <li key={id}>
            <div>
              <input id={`rig-truss-${id}`} value={name} aria-label={`Traversenname, Zeile ${index + 1}`}
                required disabled={locked} maxLength={rigFixtureNameLimit} aria-invalid={Boolean(error)}
                aria-describedby={error ? `rig-truss-error-${id}` : undefined}
                onInput={event => renameTruss(id, event.currentTarget.value)} />
              {error && <span id={`rig-truss-error-${id}`} class="rig-patch-error">{error}</span>}
            </div>
            <span>{count} {count === 1 ? 'ApeLight' : 'ApeLights'}</span>
            <button type="button" disabled={locked || count > 0} title={count ? 'Zuerst die ApeLights umordnen.' : undefined}
              aria-label={`Traverse ${name.trim() || index + 1} entfernen`} onClick={() => removeTruss(id)}>Entfernen</button>
          </li>;
        })}
      </ul>
    </section>
    <div class="rig-patch-scroll">
      <table aria-label="ApeLights im 8-Kanal-Modus">
        <thead><tr>
          <th scope="col">Name</th>
          <th scope="col">Traverse</th>
          <th scope="col">Lichtposition</th>
          <th scope="col">DMX-Startadresse</th>
          <th scope="col">Aktion</th>
        </tr></thead>
        <tbody>
          {!rows.length && <tr><td colSpan={5}>Keine ApeLights im Entwurf.</td></tr>}
          {rows.map(({ id, name, trussId, positionId, startAddress }, index) => {
            const error = errors.fixtures[index];
            const label = name.trim() || `Leuchte ${index + 1}`;
            return <tr key={id}>
              <td>
                <input id={`rig-name-${id}`} value={name} aria-label={`Name, Zeile ${index + 1}`} required disabled={locked} maxLength={rigFixtureNameLimit}
                  aria-invalid={Boolean(error.name)} aria-describedby={error.name ? `rig-name-error-${id}` : undefined}
                  onInput={event => update(id, 'name', event.currentTarget.value)} />
                {error.name && <span id={`rig-name-error-${id}`} class="rig-patch-error">{error.name}</span>}
              </td>
              <td>
                <select value={trussId} aria-label={`Traverse, Zeile ${index + 1}`} required disabled={locked}
                  aria-invalid={Boolean(error.trussId)} aria-describedby={error.trussId ? `rig-fixture-truss-error-${id}` : undefined}
                  onChange={event => update(id, 'trussId', event.currentTarget.value)}>
                  <option value="">Traverse auswählen</option>
                  {trusses.map((truss, index) => <option key={truss.id} value={truss.id}>{truss.name.trim() || `Traverse ${index + 1}`}</option>)}
                </select>
                {error.trussId && <span id={`rig-fixture-truss-error-${id}`} class="rig-patch-error">{error.trussId}</span>}
              </td>
              <td>
                <select value={positionId} aria-label={`Lichtposition, Zeile ${index + 1}`} required disabled={locked}
                  aria-invalid={Boolean(error.positionId)} aria-describedby={error.positionId ? `rig-position-error-${id}` : undefined}
                  onChange={event => update(id, 'positionId', event.currentTarget.value)}>
                  <option value="">Position auswählen</option>
                  {RIG_POSITIONS.map(position => <option key={position} value={position}>{position}</option>)}
                </select>
                {error.positionId && <span id={`rig-position-error-${id}`} class="rig-patch-error">{error.positionId}</span>}
              </td>
              <td>
                <input value={startAddress} inputMode="numeric" aria-label={`DMX-Startadresse, Zeile ${index + 1}`} required disabled={locked}
                  aria-invalid={Boolean(error.startAddress)} aria-describedby={error.startAddress ? `rig-address-error-${id}` : undefined}
                  onInput={event => update(id, 'startAddress', event.currentTarget.value)} />
                {error.startAddress && <span id={`rig-address-error-${id}`} class="rig-patch-error">{error.startAddress}</span>}
              </td>
              <td><button type="button" disabled={locked} aria-label={`${label} entfernen, Zeile ${index + 1}`}
                onClick={() => remove(index)}>Entfernen</button></td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </section>;
}
