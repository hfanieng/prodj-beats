import { z } from 'zod';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { FIXTURE_CATALOG_PROFILES, fixtureCatalogCommandSchema, fixtureCatalogFieldsSchema, fixtureCatalogStateSchema, newCatalogFixtureId,
  type CatalogFixture } from '../domain/fixture-catalog';
import { APE_LABS_RGBW_16 } from '../domain/fixture-profile';
import CatalogSelect from './CatalogSelect';

interface FixtureEditor {
  id?: string;
  name: string;
  profileId: string;
}

const profileLabels: Record<CatalogFixture['profileId'], string> = {
  [APE_LABS_RGBW_16.id]: `ApeLights · RGBW 16 Bit · ${APE_LABS_RGBW_16.channelCount} Kanäle`
};
const endpoint = '/api/fixture-catalog';

export default function FixtureCatalog() {
  const [fixtures, setFixtures] = useState<readonly CatalogFixture[]>([]);
  const [editor, setEditor] = useState<FixtureEditor | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [placedIds, setPlacedIds] = useState<readonly string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const nextFocus = useRef<string | null>(null);
  const validation = fixtureCatalogFieldsSchema.safeParse(editor);
  const errors = editor && showErrors && !validation.success ? z.flattenError(validation.error).fieldErrors : {};

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error('Catalog request failed');
        const state = fixtureCatalogStateSchema.parse(await response.json());
        if (!active) return;
        setFixtures(state.fixtures);
        setPlacedIds(state.placedIds);
        setLoaded(true);
      } catch {
        if (active) setFailure('Fixture-Katalog konnte nicht geladen werden. Prüfe den lokalen Dev-Server und lade die Seite neu.');
      }
    })();
    return () => { active = false; };
  }, []);

  useLayoutEffect(() => {
    if (nextFocus.current) document.getElementById(nextFocus.current)?.focus();
    nextFocus.current = null;
  }, [editor, fixtures]);

  function open(fixture?: CatalogFixture) {
    nextFocus.current = 'fixture-name';
    setShowErrors(false);
    setEditor(fixture ? { ...fixture } : { name: '', profileId: '' });
  }

  function cancel() {
    nextFocus.current = editor?.id ? `fixture-edit-${editor.id}` : 'fixture-add';
    setEditor(null);
  }

  async function persist(command: z.input<typeof fixtureCatalogCommandSchema>) {
    setPending(true);
    setFailure('');
    setNotice('');
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command), signal: AbortSignal.timeout(3000) });
      if (response.status === 409) {
        setFailure(command.action === 'remove' ? 'Fixture konnte nicht entfernt werden. Prüfe die Platzierung in Rigs und lade den Katalog neu.'
          : 'Der Katalog wurde inzwischen geändert. Lade die Seite neu.');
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
    if (!validation.success) {
      setShowErrors(true);
      const field = z.flattenError(validation.error).fieldErrors.name ? 'fixture-name' : 'fixture-profile';
      document.getElementById(field)?.focus();
      return;
    }

    const fixture = { id: editor.id ?? newCatalogFixtureId(), ...validation.data };
    if (!await persist({ action: editor.id ? 'update' : 'create', fixture })) return;
    setFixtures(current => editor.id ? current.map(item => item.id === fixture.id ? fixture : item) : [...current, fixture]);
    setNotice(`${fixture.name} ${editor.id ? 'aktualisiert' : 'angelegt'}.`);
    nextFocus.current = `fixture-edit-${fixture.id}`;
    setEditor(null);
  }

  async function remove(fixture: CatalogFixture, index: number) {
    if (pending || placedIds.includes(fixture.id) || !await persist({ action: 'remove', id: fixture.id })) return;
    const next = fixtures[index + 1] ?? fixtures[index - 1];
    nextFocus.current = next ? `fixture-edit-${next.id}` : 'fixture-add';
    setFixtures(current => current.filter(item => item.id !== fixture.id));
    setNotice(`${fixture.name} entfernt.`);
  }

  return <section class="fixture-catalog" aria-label="Fixture-Katalog">
    <div class="fixture-catalog-toolbar">
      <button id="fixture-add" type="button" disabled={!loaded || pending || !!editor} onClick={() => open()}>Fixture hinzufügen</button>
      <p role="status">{notice || (!loaded && !failure ? 'Lade den Fixture-Katalog …' : '')}</p>
      {failure && <p class="fixture-catalog-error" role="alert">{failure}</p>}
    </div>
    {editor && <form class="fixture-catalog-editor" aria-label={editor.id ? 'Fixture bearbeiten' : 'Fixture anlegen'}
      noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label>
        Name
        <input id="fixture-name" value={editor.name} required disabled={pending}
          aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'fixture-name-error' : undefined}
          onInput={event => setEditor({ ...editor, name: event.currentTarget.value })} />
        {errors.name && <span id="fixture-name-error" class="fixture-catalog-error">{errors.name[0]}</span>}
      </label>
      <label>
        Geräteprofil
        <CatalogSelect id="fixture-profile" value={editor.profileId} aria-label="Geräteprofil" required disabled={pending}
          aria-invalid={Boolean(errors.profileId)} aria-describedby={errors.profileId ? 'fixture-profile-error' : undefined}
          onChange={event => setEditor({ ...editor, profileId: event.currentTarget.value })}>
          <option value="">Geräteprofil wählen</option>
          {FIXTURE_CATALOG_PROFILES.map(profile => <option key={profile.id} value={profile.id}>{profileLabels[profile.id]}</option>)}
        </CatalogSelect>
        {errors.profileId && <span id="fixture-profile-error" class="fixture-catalog-error">{errors.profileId[0]}</span>}
      </label>
      <div class="fixture-catalog-actions">
        <button type="submit" disabled={pending}>{editor.id ? 'Änderungen übernehmen' : 'Anlegen'}</button>
        <button type="button" disabled={pending} onClick={cancel}>Abbrechen</button>
      </div>
    </form>}
    {fixtures.length ? <div class="fixture-catalog-scroll">
      <table aria-label="Fixtures">
        <thead><tr><th scope="col">Name</th><th scope="col">Geräteprofil</th><th scope="col">Aktionen</th></tr></thead>
        <tbody>
          {fixtures.map((fixture, index) => <tr key={fixture.id}>
            <th scope="row">{fixture.name}</th>
            <td>{profileLabels[fixture.profileId]}</td>
            <td><div class="fixture-catalog-actions">
              <button id={`fixture-edit-${fixture.id}`} type="button" disabled={!!editor || pending}
                aria-label={`${fixture.name} bearbeiten, Zeile ${index + 1}`} onClick={() => open(fixture)}>Bearbeiten</button>
              <button type="button" disabled={!!editor || pending || placedIds.includes(fixture.id)} aria-label={`${fixture.name} entfernen, Zeile ${index + 1}`}
                aria-describedby={placedIds.includes(fixture.id) ? `fixture-placed-${fixture.id}` : undefined}
                onClick={() => void remove(fixture, index)}>Entfernen</button>
            </div>
              {placedIds.includes(fixture.id) && <small id={`fixture-placed-${fixture.id}`}>In Rigs platziert</small>}
            </td>
          </tr>)}
        </tbody>
      </table>
    </div> : loaded && <p class="fixture-catalog-empty">Keine Fixtures angelegt.</p>}
  </section>;
}
