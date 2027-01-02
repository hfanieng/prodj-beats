import { z } from 'zod';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import Icon from '@hfanieng/ui/icon';
import { FIXTURE_CATALOG_PROFILES, fixtureDmxBlockReason, fixtureCatalogCommandSchema, fixtureCatalogFieldsSchema,
  fixtureCatalogProfile, newCatalogFixtureId,
  type CatalogFixture } from '../domain/fixture-catalog';
import { APE_LABS_RGBW_16, dmxStartAddressError, parseDmxStartAddress } from '../domain/fixture-profile';
import { PURELIGHT_MUVY_SPOTONE_11, PURELIGHT_MUVY_SPOTONE_12, sameSpotOneAim } from '../domain/purelight-muvy-spotone';
import { configuredRigPositionIds, rigFixtureAddressing, rigPatchCommandSchema, rigPatchStateSchema, sameRigPosition, validateRigPatch,
  type AssignedRigPatchFields, type RigPatchState } from '../domain/rig-patch-draft';
import { isStandardRigPosition, riggingGroups } from '../domain/rig';
import CatalogSelect from './CatalogSelect';
import { copyMarkdownTable } from './copy-markdown-table';
import { artNetTargets } from '../domain/art-net-discovery';
import { useInputOverview } from './useInputOverview';

interface FixtureEditor {
  id?: string;
  name: string;
  profileId: string;
  universe?: number;
  startAddress?: string;
  pan?: string;
  tilt?: string;
  lowerTilt?: string;
  panTarget?: string;
  panTilt?: string;
}

const profileLabels: Record<CatalogFixture['profileId'], string> = {
  [APE_LABS_RGBW_16.id]: `ApeLights · RGBW 16 Bit · ${APE_LABS_RGBW_16.channelCount} Kanäle`,
  [PURELIGHT_MUVY_SPOTONE_11.id]: 'PURElight MUVY SpotOne · 11 Kanäle',
  [PURELIGHT_MUVY_SPOTONE_12.id]: 'PURElight MUVY SpotOne · 12 Kanäle (05/2022)'
};
const endpoint = '/api/fixture-catalog';
const rigEndpoint = '/api/rig-patch';
const axisValue = (value?: string) => value && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
type RigPosition = Pick<AssignedRigPatchFields, 'trussId' | 'positionId'>;

function positionLabel(position: RigPosition) {
  const area = riggingGroups(position.trussId, [position]).areas.find(group => group.fixtures.length)?.label;
  return area ? `${area} / ${position.positionId}` : position.positionId;
}

export default function FixtureCatalog() {
  const [fixtures, setFixtures] = useState<readonly CatalogFixture[]>([]);
  const [editor, setEditor] = useState<FixtureEditor | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [notice, setNotice] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [failure, setFailure] = useState('');
  const [rig, setRig] = useState<RigPatchState>();
  const [listElements, setListElements] = useState<{
    rows: HTMLTableSectionElement;
    actions: HTMLElement;
    editor: HTMLElement;
    copyStatus: HTMLElement;
  }>();
  const [addressFailure, setAddressFailure] = useState('');
  const [placementFailure, setPlacementFailure] = useState<{ id: string; message: string }>();
  const [selectedTrusses, setSelectedTrusses] = useState(() => new Map<string, string>());
  const [unlinkFixture, setUnlinkFixture] = useState<CatalogFixture>();
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const nextFocus = useRef<{ id: string; stayInList?: boolean } | null>(null);
  const unlinkDialog = useRef<HTMLDialogElement>(null);
  const overview = useInputOverview();
  const frontAim = editor?.profileId === PURELIGHT_MUVY_SPOTONE_11.id && (editor.pan || editor.tilt || editor.lowerTilt || editor.panTarget || editor.panTilt)
    ? { pan: axisValue(editor.pan), tilt: axisValue(editor.tilt),
      ...(editor.lowerTilt?.trim() ? { lowerTilt: axisValue(editor.lowerTilt) } : {}),
      ...(editor.panTarget?.trim() ? { panTarget: axisValue(editor.panTarget) } : {}),
      ...(editor.panTilt?.trim() ? { panTilt: axisValue(editor.panTilt) } : {}) } : undefined;
  const validation = fixtureCatalogFieldsSchema.safeParse({ ...editor, frontAim });
  const errors = editor && showErrors && !validation.success ? z.flattenError(validation.error).fieldErrors : {};
  const savedPlacements = rig?.saved.fixtures ?? [];
  const activePlacements = rig?.active.fixtures ?? [];
  const trusses = rig?.saved.trusses ?? [];
  const positionOwners = new Map(savedPlacements.filter(row => isStandardRigPosition(row.positionId))
    .map(row => [row.positionId, row.fixtureId]));
  const placedIds = new Set([...savedPlacements, ...activePlacements].map(row => row.fixtureId));
  const unlinkPlacement = unlinkFixture && savedPlacements.find(row => row.fixtureId === unlinkFixture.id);
  const unlinkActive = unlinkFixture && activePlacements.some(row => row.fixtureId === unlinkFixture.id);
  const placementIndex = savedPlacements.findIndex(row => row.fixtureId === editor?.id);
  const editedFixture = fixtures.find(fixture => fixture.id === editor?.id);
  const editedAddress = editor?.startAddress;
  const addressInputId = editor?.id ? `fixture-address-${editor.id}` : 'fixture-address-new';
  const channelCount = fixtureCatalogProfile(editor?.profileId ?? '')?.channelCount ?? APE_LABS_RGBW_16.channelCount;
  const selectedUniverse = editor?.universe;
  const scan = overview?.discovery;
  const targets = artNetTargets(scan?.state === 'complete' ? scan.nodes : [], overview?.configuredArtNetTarget);
  const target = overview?.target;
  const universeLabels = new Map<number, Set<string>>();
  const addTarget = (universe: number, name: string) => {
    const labels = universeLabels.get(universe) ?? new Set<string>();
    labels.add(name);
    universeLabels.set(universe, labels);
  };
  if (target?.transport === 'art-net' && target.address) addTarget(target.universe, target.device);
  if (target?.secondaryTarget) addTarget(target.secondaryTarget.universe, target.secondaryTarget.device);
  for (const { universe, name } of targets) addTarget(universe, name);
  const universeOptions = [...new Set([0, 1, ...universeLabels.keys(),
    ...(selectedUniverse === undefined ? [] : [selectedUniverse])])].sort((a, b) => a - b);
  const universeLabel = (universe: number) => [`Universum ${universe}`, ...(universeLabels.get(universe) ?? [])].join(' · ');
  const parsedAddress = editedAddress === undefined ? null : parseDmxStartAddress(editedAddress, channelCount);
  const invalidAddress = editedAddress === undefined ? undefined : placementIndex >= 0
    ? validateRigPatch(savedPlacements.map((row, index) => index === placementIndex
      ? { ...row, startAddress: editedAddress, universe: editor?.universe } : row),
      rig?.saved.trusses)[placementIndex]?.startAddress
    : editedAddress.trim() && parsedAddress === null ? dmxStartAddressError(channelCount) : undefined;

  useEffect(() => {
    const rows = document.querySelector<HTMLTableSectionElement>('#fixture-list-rows');
    const actions = document.getElementById('fixture-list-actions');
    const editor = document.getElementById('fixture-list-editor');
    const copyStatus = document.getElementById('fixture-copy-status');
    if (rows && actions && editor && copyStatus) setListElements({ rows, actions, editor, copyStatus });
    let active = true;
    void (async () => {
      try {
        const response = await fetch(rigEndpoint, { signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error('Catalog request failed');
        const state = rigPatchStateSchema.parse(await response.json());
        if (!active) return;
        setFixtures(state.catalog ?? []);
        setRig(state);
        setLoaded(true);
      } catch {
        if (active) setFailure('Fixture-Katalog konnte nicht geladen werden. Prüfe den lokalen Dev-Server und lade die Seite neu.');
      }
    })();
    return () => { active = false; };
  }, []);

  useLayoutEffect(() => {
    listElements?.rows.closest('[data-filterable-table]')?.dispatchEvent(new Event('table-rows-change'));
  }, [listElements, fixtures, rig]);

  useLayoutEffect(() => {
    const target = nextFocus.current;
    nextFocus.current = null;
    if (target) document.getElementById(target.id)?.focus({ preventScroll: target.stayInList });
  }, [editor, fixtures]);

  useLayoutEffect(() => {
    const dialog = unlinkDialog.current;
    if (!unlinkFixture || !dialog) return;
    if (!dialog.open) dialog.showModal();
    if (!unlinkPlacement) dialog.querySelector<HTMLElement>('[data-unlink-next]')?.focus();
  }, [unlinkFixture, unlinkPlacement]);

  function open(fixture?: CatalogFixture) {
    const startAddress = savedPlacements.find(row => row.fixtureId === fixture?.id)?.startAddress ?? fixture?.preferredStartAddress;
    nextFocus.current = {
      id: fixture && startAddress === undefined ? `fixture-address-${fixture.id}` : 'fixture-name',
      stayInList: Boolean(fixture)
    };
    setShowErrors(false);
    setAddressFailure('');
    setPlacementFailure(undefined);
    setEditor(fixture ? { ...fixture, startAddress: startAddress === undefined ? '' : String(startAddress),
      pan: fixture.frontAim?.pan.toString(), tilt: fixture.frontAim?.tilt.toString(), lowerTilt: fixture.frontAim?.lowerTilt?.toString(),
      panTarget: fixture.frontAim?.panTarget?.toString(), panTilt: fixture.frontAim?.panTilt?.toString() }
      : { name: '', profileId: '', startAddress: '' });
  }

  function cancel() {
    nextFocus.current = editor?.id ? { id: `fixture-edit-${editor.id}`, stayInList: true } : { id: 'fixture-add' };
    setEditor(null);
  }

  async function copyVisibleFixtures() {
    if (!listElements) return;
    const { rows } = listElements;
    const header = rows.closest('table')?.tHead?.rows[0];
    if (!header) return;
    const dataCells = (row: HTMLTableRowElement) => Array.from(row.cells)
      .filter(cell => !cell.hidden && !cell.classList.contains('data-table__actions'));
    const headers = dataCells(header).map(cell => cell.querySelector('.table-sort')?.firstChild?.textContent ?? cell.textContent ?? '');
    const data = Array.from(rows.rows).filter(row => !row.hidden).map(row =>
      dataCells(row).map(cell => cell.dataset.markdown ?? cell.textContent ?? ''));
    if (!data.length) {
      setCopyStatus('Keine sichtbaren Fixtures zum Kopieren.');
      return;
    }
    try {
      await copyMarkdownTable(headers, data);
      setCopyStatus(`${data.length} ${data.length === 1 ? 'Fixture kopiert' : 'Fixtures kopiert'}.`);
    } catch {
      setCopyStatus('Kopieren in die Zwischenablage war nicht möglich.');
    }
  }

  async function persist(command: z.input<typeof fixtureCatalogCommandSchema> | (z.input<typeof rigPatchCommandSchema> & { action: 'save' })) {
    setPending(true);
    setFailure('');
    setNotice('');
    try {
      const response = await fetch(command.action === 'save' ? rigEndpoint : endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command), signal: AbortSignal.timeout(3000) });
      if (response.status === 409) {
        setFailure(command.action === 'remove' ? 'Fixture konnte nicht entfernt werden. Prüfe die Platzierung in Rigs und lade den Katalog neu.'
          : 'Der Katalog oder der Rig-Patch wurde inzwischen geändert. Lade die Seite neu.');
        return false;
      }
      if (response.status === 422) {
        setAddressFailure('Die Startadresse passt nicht mehr zum gespeicherten Patch. Lade die Seite neu und prüfe die Belegung.');
        return false;
      }
      if (!response.ok) throw new Error('Catalog update failed');
      return true;
    } catch {
      setFailure('Der Dev-Server hat die Änderung nicht bestätigt. Lade die Seite neu, um den gespeicherten Stand zu prüfen.');
      return false;
    } finally { setPending(false); }
  }

  async function submit() {
    if (!editor || pending) return;
    if (!validation.success || invalidAddress) {
      setShowErrors(true);
      const fieldErrors = validation.success ? {} : z.flattenError(validation.error).fieldErrors;
      const field = fieldErrors.name ? 'fixture-name' : fieldErrors.profileId ? 'fixture-profile'
        : fieldErrors.universe ? 'fixture-universe' : fieldErrors.frontAim ? 'fixture-front-pan' : addressInputId;
      document.getElementById(field)?.focus();
      return;
    }

    const original = editedFixture;
    const previousPreference = original?.preferredStartAddress ?? null;
    const previous = savedPlacements[placementIndex]?.startAddress;
    const preferenceChanged = Boolean(editor.id) && previous === undefined && parsedAddress !== previousPreference;
    const preferredStartAddress = (previous === undefined ? parsedAddress : previousPreference) ?? undefined;
    const fixture = { id: editor.id ?? newCatalogFixtureId(), ...validation.data, preferredStartAddress };
    const address = previous !== undefined && parsedAddress !== null && previous !== String(parsedAddress)
      ? { previous, value: String(parsedAddress) } : undefined;
    if (original?.name === fixture.name && original.profileId === fixture.profileId &&
      original.universe === fixture.universe && sameSpotOneAim(original.frontAim, fixture.frontAim) && !address && !preferenceChanged) {
      setFailure('');
      setNotice(`Für ${fixture.name} wurden keine Änderungen eingegeben.`);
      return;
    }
    const expectedFields = original;
    const command = !expectedFields ? { action: 'create', fixture } as const
      : address ? { action: 'update-address', fixture, expectedFields, address } as const
      : preferenceChanged ? { action: 'update-preferred-address', fixture, expectedFields, previous: previousPreference } as const
      : { action: 'update', fixture, expectedFields } as const;
    if (!await persist(command)) return;
    const routingChanged = previous !== undefined && (original?.universe !== fixture.universe ||
      !sameSpotOneAim(original?.frontAim, fixture.frontAim));
    if (address || routingChanged) setRig(current => current && ({ ...current, saved: { ...current.saved, fixtures: current.saved.fixtures.map(row =>
      row.fixtureId === fixture.id ? { ...row, startAddress: address?.value ?? row.startAddress, universe: fixture.universe, frontAim: fixture.frontAim } : row) } }));
    setFixtures(current => editor.id ? current.map(item => item.id === fixture.id ? fixture : item) : [...current, fixture]);
    setNotice(address || routingChanged ? `${fixture.name} im Rig-Entwurf aktualisiert. Für DMX in Rigs übernehmen.`
      : `${fixture.name} ${editor.id ? 'aktualisiert' : 'angelegt'}.`);
    nextFocus.current = editor.id ? { id: `fixture-edit-${fixture.id}`, stayInList: true } : { id: 'fixture-add' };
    setEditor(null);
  }

  async function remove(fixture: CatalogFixture) {
    if (pending || editor) return;
    if (placedIds.has(fixture.id)) {
      setNotice('');
      setFailure('');
      setUnlinkFixture(fixture);
      return;
    }
    if (!await persist({ action: 'remove', id: fixture.id })) return;
    const visibleRows = Array.from(listElements?.rows.querySelectorAll<HTMLElement>('[data-fixture-id]:not([hidden])') ?? []);
    const index = visibleRows.findIndex(row => row.dataset.fixtureId === fixture.id);
    const next = (visibleRows[index + 1] ?? visibleRows[index - 1])?.dataset.fixtureId;
    nextFocus.current = next ? { id: `fixture-edit-${next}`, stayInList: true } : { id: 'fixture-add' };
    setFixtures(current => current.filter(item => item.id !== fixture.id));
    setNotice(`${fixture.name} entfernt.`);
  }

  function selectTruss(fixtureId: string, trussId?: string) {
    setSelectedTrusses(current => {
      const next = new Map(current);
      if (trussId) next.set(fixtureId, trussId);
      else next.delete(fixtureId);
      return next;
    });
  }

  async function assignPosition(fixture: CatalogFixture, target: RigPosition | null, previous: typeof savedPlacements[number] | undefined) {
    if (!rig || pending || editor) return;
    setPlacementFailure(undefined);
    if (previous ? target && sameRigPosition(previous, target) : !target) return;

    let rows = savedPlacements.filter(row => row.fixtureId !== fixture.id);
    if (target) {
      const preference = fixture.preferredStartAddress;
      const startAddress = previous?.startAddress ?? (preference === undefined ? undefined : String(preference))
        ?? activePlacements.find(row => row.fixtureId === fixture.id)?.startAddress;
      if (!startAddress) {
        setPlacementFailure({ id: fixture.id, message: 'Trage zuerst über den Stift eine DMX-Startadresse ein.' });
        return;
      }
      const placement = { ...target, fixtureId: fixture.id, startAddress, ...rigFixtureAddressing(fixture) };
      rows = previous ? savedPlacements.map(row => row === previous ? placement : row) : [...rows, placement];
      const rowError = validateRigPatch(rows, rig.saved.trusses)[rows.indexOf(placement)];
      const message = rowError.positionId ?? rowError.startAddress;
      if (message) {
        setPlacementFailure({ id: fixture.id, message });
        return;
      }
    }

    const patch = { ...rig.saved, fixtures: rows };
    if (!await persist({ action: 'save', patch, expectedSaved: rig.saved })) {
      setPlacementFailure({ id: fixture.id, message: 'Zuordnung konnte nicht gespeichert werden. Lade den Katalog neu.' });
      return;
    }
    setRig({ ...rig, saved: patch });
    selectTruss(fixture.id);
    const nextStep = fixtureDmxBlockReason(fixture) ?? 'Für DMX in Rigs übernehmen.';
    setNotice(`${fixture.name}: ${target ? 'Zuordnung gespeichert' : 'Zuordnung gelöst'}. ${nextStep}`);
  }

  const nameInput = editor && <>
    <input id="fixture-name" form="fixture-editor" aria-label="Name" value={editor.name} required disabled={pending}
      aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'fixture-name-error' : undefined}
      onInput={event => setEditor({ ...editor, name: event.currentTarget.value })} />
    {errors.name && <span id="fixture-name-error" class="fixture-catalog-error">{errors.name[0]}</span>}
  </>;
  const profileInput = editor && <>
    <CatalogSelect id="fixture-profile" form="fixture-editor" value={editor.profileId} aria-label="Geräteprofil" required
      disabled={pending || Boolean(editor.id && placedIds.has(editor.id))}
      aria-invalid={Boolean(errors.profileId)} aria-describedby={errors.profileId ? 'fixture-profile-error' : undefined}
      onChange={event => setEditor({ ...editor, profileId: event.currentTarget.value })}>
      <option value="">Geräteprofil wählen</option>
      {FIXTURE_CATALOG_PROFILES.map(profile => <option key={profile.id} value={profile.id}>{profileLabels[profile.id]}</option>)}
    </CatalogSelect>
    {errors.profileId && <span id="fixture-profile-error" class="fixture-catalog-error">{errors.profileId[0]}</span>}
  </>;
  const addressError = (showErrors && invalidAddress) || addressFailure;
  const universeInput = editor && <>
    <CatalogSelect id="fixture-universe" form="fixture-editor" value={editor.universe?.toString() ?? ''}
      aria-label={editedFixture ? `Art-Net-Universum für ${editedFixture.name}` : 'Art-Net-Universum'} disabled={pending}
      aria-invalid={Boolean(errors.universe)} aria-describedby={errors.universe ? 'fixture-universe-error' : undefined}
      onChange={event => {
        const value = event.currentTarget.value;
        setEditor({ ...editor, universe: value === '' ? undefined : Number(value) });
      }}>
      <option value="">–</option>
      {universeOptions.map(universe =>
        <option key={universe} value={universe}>{universeLabel(universe)}</option>)}
    </CatalogSelect>
    {errors.universe && <span id="fixture-universe-error" class="fixture-catalog-error">Wähle ein gültiges Universum.</span>}
  </>;
  const aimInputs = editor?.profileId === PURELIGHT_MUVY_SPOTONE_11.id && <div>
    {(['pan', 'tilt', 'lowerTilt', 'panTarget', 'panTilt'] as const).map(axis => <label key={axis}>
      {{ pan: 'Startposition (Pan)', tilt: 'Startposition (Tilt)', lowerTilt: 'Unteres Tilt-Ziel (optional)', panTarget: 'Seitliches Pan-Ziel (optional)',
        panTilt: 'Tilt bei seitlicher Fahrt (optional)' }[axis]}
      <input id={`fixture-front-${axis}`} form="fixture-editor" inputMode="numeric" placeholder="0–65535"
        value={editor[axis] ?? ''} disabled={pending}
        aria-invalid={Boolean(errors.frontAim)} aria-describedby="fixture-front-help"
        onInput={event => setEditor({ ...editor, [axis]: event.currentTarget.value })} />
    </label>)}
    <small id="fixture-front-help" class={errors.frontAim ? 'fixture-catalog-error' : undefined}>
      {errors.frontAim ? 'Pan und Tilt müssen ganze Zahlen von 0 bis 65535 sein. Bewegungsziele müssen vom Startwert abweichen. Tilt bei seitlicher Fahrt setzt ein Pan-Ziel voraus.'
        : 'Trage nur geprüfte DMX-Werte ein. Prüfe für das seitliche Ziel den gesamten Schwenkweg nach vorne.'}
    </small>
  </div>;
  const addressInput = editor && <>
    <input id={addressInputId} form="fixture-editor" value={editedAddress} inputMode="numeric" disabled={pending}
      placeholder={editor.id ? 'Startadresse' : 'Optional'}
      aria-label={editedFixture ? `DMX-Startadresse für ${editedFixture.name}` : 'DMX-Startadresse'}
      aria-invalid={Boolean(addressError)} aria-describedby={addressError ? 'fixture-address-error' : undefined}
      onInput={event => { setAddressFailure(''); setEditor({ ...editor, startAddress: event.currentTarget.value }); }} />
    {addressError && <span id="fixture-address-error" role="alert" class="fixture-catalog-error">{addressError}</span>}
  </>;

  return <>
    <div class="fixture-catalog-toolbar" data-catalog-loaded={loaded ? '' : undefined}>
      <p role="status">{notice || (!loaded && !failure ? 'Lade den Fixture-Katalog …' : '')}</p>
      {failure && <p class="fixture-catalog-error" role="alert">{failure}</p>}
    </div>
    <dialog ref={unlinkDialog} class="fixture-unlink-dialog" aria-labelledby="fixture-unlink-title"
      onCancel={event => { if (pending) event.preventDefault(); }}
      onClose={() => {
        if (unlinkFixture) document.getElementById(`fixture-remove-${unlinkFixture.id}`)?.focus({ preventScroll: true });
        setUnlinkFixture(undefined);
      }}>
      {unlinkFixture && <>
        <h2 id="fixture-unlink-title">{unlinkFixture.name}: Rig-Zuordnung</h2>
        {unlinkPlacement ? <p>Die Zuordnung wird aus dem gespeicherten Rig-Entwurf gelöst. Das Fixture bleibt im Katalog.</p>
          : <p>{unlinkActive ? 'Das Fixture ist noch im aktiven DMX-Patch platziert.' : 'Die Zuordnung ist gelöst. Du kannst das Fixture jetzt aus dem Katalog entfernen.'}</p>}
        {unlinkActive && <p>Übernimm den Entwurf in Rigs ausdrücklich für DMX, damit die Zuordnung auch im aktiven Patch entfällt.</p>}
        {failure && <p class="fixture-catalog-error" role="alert">{failure}</p>}
        <div class="fixture-catalog-actions">
          {unlinkPlacement && <button class="button button--primary" type="button" disabled={pending}
            onClick={() => void assignPosition(unlinkFixture, null, unlinkPlacement)}>Rig-Zuordnung lösen</button>}
          {!unlinkPlacement && unlinkActive && <a class="button button--primary" data-unlink-next href="/rigs/">Rigs öffnen</a>}
          <button class="button button--secondary" type="button" autoFocus={Boolean(unlinkPlacement)} disabled={pending}
            data-unlink-next={!unlinkActive && !unlinkPlacement ? '' : undefined}
            onClick={() => unlinkDialog.current?.close()}>{unlinkPlacement ? 'Abbrechen' : 'Schließen'}</button>
        </div>
      </>}
    </dialog>
    {listElements && createPortal(<>
      <button id="fixture-add" type="button" class="button button--secondary button--compact button--icon"
        disabled={!loaded || pending || !!editor} aria-label="Fixture hinzufügen" title="Fixture hinzufügen" onClick={() => open()}>
        <Icon name="plus" size={16} />
      </button>
      <button type="button" class="button button--secondary button--compact button--icon"
        disabled={!loaded || pending || !!editor} onClick={() => void copyVisibleFixtures()}
        aria-label="Angezeigte Fixtures als Markdown kopieren" title="Angezeigte Fixtures als Markdown kopieren">
        <Icon name="copy-markdown" size={16} />
      </button>
    </>, listElements.actions)}
    {listElements && createPortal(copyStatus, listElements.copyStatus)}
    {editor && listElements && createPortal(<form id="fixture-editor" class={editor.id ? undefined : 'fixture-catalog-editor'} aria-label={editor.id ? 'Fixture bearbeiten' : 'Fixture anlegen'}
      noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      {editor.id && <button type="submit" hidden disabled={pending}>Änderungen speichern</button>}
      {!editor.id && <>
        <label>Name{nameInput}</label>
        <label>Geräteprofil{profileInput}</label>
        <label>Universum{universeInput}</label>
        <label>DMX-Startadresse{addressInput}</label>
        {aimInputs}
        <div class="fixture-catalog-actions">
          <button type="submit" disabled={pending}>Anlegen</button>
          <button type="button" disabled={pending} onClick={cancel}>Abbrechen</button>
        </div>
      </>}
    </form>, listElements.editor)}
    {listElements && createPortal(fixtures.map((fixture, index) => {
      const placed = placedIds.has(fixture.id);
      const saved = savedPlacements.find(row => row.fixtureId === fixture.id);
      const active = activePlacements.find(row => row.fixtureId === fixture.id);
      const dmxBlockReason = fixtureDmxBlockReason(fixture);
      const draftLabel = dmxBlockReason ? 'Im Rig gespeichert' : 'Nur im Entwurf';
      const positionChanged = saved && active && !sameRigPosition(saved, active);
      const selectedTrussId = selectedTrusses.get(fixture.id) ?? saved?.trussId ?? '';
      const selectedTruss = trusses.find(truss => truss.id === selectedTrussId);
      const selectedPositionId = saved?.trussId === selectedTrussId ? saved.positionId : '';
      const positions = selectedTruss ? configuredRigPositionIds(selectedTruss) : [];
      // Older drafts may already use a standard position on a different truss.
      if (selectedPositionId && !positions.includes(selectedPositionId)) positions.push(selectedPositionId);
      const startAddress = saved?.startAddress ?? fixture.preferredStartAddress ?? active?.startAddress;
      const savedTrussName = trusses.find(truss => truss.id === saved?.trussId)?.name ?? '';
      const savedPositionLabel = saved ? positionLabel(saved) : '';
      const positionError = placementFailure?.id === fixture.id ? placementFailure.message : undefined;
      const editing = editor?.id === fixture.id;
      const editLabel = `${fixture.name} bearbeiten, Zeile ${index + 1}`;
      const removeLabel = placed ? `Löschoptionen für ${fixture.name}, Zeile ${index + 1}` : `${fixture.name} entfernen, Zeile ${index + 1}`;
      const saveLabel = `Änderungen für ${fixture.name} speichern`;
      const cancelLabel = `Bearbeitung von ${fixture.name} abbrechen`;
      return <tr key={fixture.id} data-fixture-id={fixture.id}>
        <td class="data-table__actions"><div class="fixture-catalog-actions" role="group" aria-label={`Aktionen für ${fixture.name}`}>
          {editing ? <>
            <button type="button" onClick={() => void submit()} class="button button--primary button--compact button--icon"
              disabled={pending} aria-label={saveLabel} title={saveLabel}><Icon name="save" size={16} /></button>
            <button type="button" class="button button--secondary button--compact button--icon"
              disabled={pending} aria-label={cancelLabel} title={cancelLabel} onClick={cancel}><Icon name="close" size={16} /></button>
          </> : <>
          <button id={`fixture-edit-${fixture.id}`} class="button button--secondary button--compact button--icon"
            type="button" disabled={!!editor || pending} aria-label={editLabel} title={editLabel} onClick={() => open(fixture)}>
            <Icon name="edit" size={16} />
          </button>
          <button id={`fixture-remove-${fixture.id}`} class="button button--secondary button--compact button--icon" type="button"
            disabled={!!editor || pending} aria-haspopup={placed ? 'dialog' : undefined}
            aria-label={removeLabel} title={removeLabel} onClick={() => void remove(fixture)}><Icon name="delete" size={16} /></button>
          </>}
        </div></td>
        <th scope="row" data-sort-value={fixture.name}>{editing ? <><span hidden>{fixture.name}</span>{nameInput}</> : fixture.name}</th>
        <td data-sort-value={profileLabels[fixture.profileId]}>{editing ? <><span hidden>{profileLabels[fixture.profileId]}</span>{profileInput}{aimInputs}</> : profileLabels[fixture.profileId]}</td>
        <td class="fixture-catalog-universe" data-sort-value={fixture.universe ?? ''} data-markdown={fixture.universe === undefined ? '–' : universeLabel(fixture.universe)}>
          {editing ? universeInput : fixture.universe === undefined ? '–' : universeLabel(fixture.universe)}
          {saved && active && saved.universe !== active.universe && <small class="fixture-catalog-draft">Nur im Entwurf</small>}
        </td>
        <td class="fixture-catalog-address" data-sort-value={startAddress ?? ''}>
          {editing && editedAddress !== undefined ? <>
            <span hidden>{startAddress}</span>
            {addressInput}
          </> : <>
            {startAddress ?? '–'}
            {saved && !active && <small class="fixture-catalog-address-draft">{` | ${draftLabel}`}</small>}
          </>}
          {!saved && active && <small>Nur im aktiven Patch: {active.startAddress}</small>}
          {saved && active && saved.startAddress !== active.startAddress && <small>Aktiver Patch: {active.startAddress}</small>}
          {editing && editedAddress !== undefined && saved && !active && <small>{draftLabel}</small>}
        </td>
        <td data-markdown="–"><span aria-hidden="true">–</span><span class="sr-only">Venue nicht zugeordnet</span></td>
        <td class="fixture-catalog-truss" data-sort-value={savedTrussName} data-markdown={savedTrussName || '–'}>
          <CatalogSelect value={selectedTrussId} aria-label={`Truss für ${fixture.name}`}
            disabled={pending || !!editor}
            onChange={event => {
              const nextTruss = event.currentTarget.value;
              setPlacementFailure(undefined);
              if (!nextTruss && saved) {
                event.currentTarget.value = selectedTrussId;
                void assignPosition(fixture, null, saved);
              } else selectTruss(fixture.id, nextTruss === saved?.trussId ? undefined : nextTruss);
            }}>
            <option value="">–</option>
            {trusses.map(truss => <option key={truss.id} value={truss.id}>{truss.name}</option>)}
          </CatalogSelect>
        </td>
        <td class="fixture-catalog-position" data-sort-value={savedPositionLabel}
          data-markdown={positionChanged ? `${savedPositionLabel} | Nur im Entwurf` : savedPositionLabel || '–'}>
          <CatalogSelect value={selectedPositionId} aria-label={`Position für ${fixture.name}`}
            disabled={pending || !!editor || !positions.length}
            aria-invalid={Boolean(positionError)} aria-describedby={positionError ? `fixture-placement-error-${fixture.id}` : undefined}
            onChange={event => {
              const positionId = event.currentTarget.value;
              event.currentTarget.value = selectedPositionId;
              void assignPosition(fixture, positionId ? { trussId: selectedTrussId, positionId } : null, saved);
            }}>
            <option value="">{selectedTruss && !positions.length ? 'Keine Positionen' : selectedTruss && !selectedPositionId ? 'Position wählen' : '–'}</option>
            {positions.map(positionId => <option key={positionId} value={positionId}
              disabled={positionOwners.has(positionId) && positionOwners.get(positionId) !== fixture.id}>
              {positionLabel({ trussId: selectedTrussId, positionId })}
            </option>)}
          </CatalogSelect>
          {selectedTruss && !positions.length && <small class="fixture-catalog-draft"><a href="/rigs/">Positionen in Rigs anlegen</a></small>}
          {!selectedTrusses.has(fixture.id) && positionChanged && <small class="fixture-catalog-draft">Nur im Entwurf</small>}
          {dmxBlockReason && <small>{dmxBlockReason}</small>}
          {positionError && <small id={`fixture-placement-error-${fixture.id}`} class="fixture-catalog-error" role="alert">{positionError}</small>}
        </td>
        <td hidden>{savedTrussName || 'Nicht platziert'}</td>
        <td hidden>{savedPositionLabel || 'Nicht platziert'}</td>
      </tr>;
    }), listElements.rows)}
  </>;
}
