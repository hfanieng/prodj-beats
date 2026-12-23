// Compiled as a standalone ES5 script. Only the server consumes DJ packets.
(function () {
  type Overview = import('../application/input-status').InputOverview;
  type Output = import('../domain/lighting-output-status').LightingOutputStatus;
  type Command = import('../domain/dmx-control').DmxCommand | import('../domain/connection-command').ConnectionCommand;
  const byId = (id: string) => document.getElementById(id)!;
  const button = (id: string) => byId(id) as HTMLButtonElement;
  const text = (element: Element, value: string | number | null | undefined) => {
    const next = value == null ? '–' : String(value);
    if (element.textContent !== next) element.textContent = next;
  };
  const bpm = (value: number | null | undefined) => value == null ? '–' : value.toFixed(2);
  const target = byId('target') as HTMLSelectElement;
  const dimmer = byId('dimmer') as HTMLInputElement;
  const sliders = document.querySelectorAll<HTMLInputElement>('[data-parameter]');
  let view = '';
  let inputs: Overview | null = null;
  let output: Output | null = null;
  let pending = false;
  let dragging: HTMLInputElement | null = null;

  function decks() {
    const link = inputs?.inputs['prodj-link'];
    const current = link?.decks || [];
    const lead = current.filter(deck => deck.player === link?.leader && deck.current)[0];
    text(byId('status'), !inputs ? 'Verbindung unterbrochen' : link?.receiving ? 'Pro DJ Link · Live' : 'Warte auf Pro DJ Link');
    for (let player = 1; player <= 2; player++) {
      const deck = current.filter(item => item.player === player && item.current)[0];
      const info = deck?.display;
      const field = (name: string) => byId('deck' + player).querySelector('[data-field="' + name + '"]')!;
      text(field('state'), info?.playback || (deck?.paused ? 'paused' : deck ? 'online' : 'offline'));
      text(field('title'), deck?.title);
      text(field('artist'), deck?.artist);
      text(field('album'), info?.album);
      text(field('bpm'), bpm(info?.bpm ?? deck?.tempo));
      text(field('beat'), info?.trackBeat ?? deck?.trackBeat);
      text(field('elapsed'), info?.elapsed);
      text(field('remaining'), info?.remaining);
      text(field('phrase'), info?.phrase);
      text(field('bank'), info?.bank);
    }
    text(byId('master'), lead ? 'Master · Player ' + lead.player + ' · ' + bpm(lead.display?.bpm ?? lead.tempo) + ' BPM' : 'Master –');
    const beats = byId('beats').children;
    for (let i = 0; i < beats.length; i++) beats[i].className = (lead?.display?.barBeat ?? lead?.beatWithinBar) === i + 1 ? 'active' : '';
    text(byId('device'), link?.devices.map(device => device.name + ' · ' + device.address).join(' / ') || 'Kein Gerät');
    const transport = inputs?.target.transport === 'usb' ? 'USB' : 'Art-Net';
    text(byId('transport'), inputs && (transport + ' · ' + (inputs.output === 'disabled' ? 'Ausgabe deaktiviert' : inputs.output) +
      (inputs.target.address ? ' · ' + inputs.target.address : '')));
    const chain = inputs?.twinkly;
    const active = !!chain && chain.phase !== 'off' && chain.phase !== 'error';
    const phases = { off: 'Aus', starting: 'Verbinde …', waiting: 'Warte auf Beats', muted: 'Dunkel',
      playing: 'Beatsynchron', stopping: 'Stoppe …', error: 'Fehler' };
    text(byId('chain'), !inputs ? 'Keine Verbindung' : chain?.address
      ? [chain.address, phases[chain.phase], chain.variant].filter(Boolean).join(' · ') : 'Nicht eingerichtet');
    const toggle = button('twinkly');
    toggle.disabled = pending || !chain?.address || chain.phase === 'stopping' || (!active && inputs?.sender !== 'prodj-link');
    toggle.className = active ? 'active' : '';
    text(toggle, active ? 'Beatsynchron deaktivieren' : 'Beatsynchron aktivieren');
    toggle.onclick = () => send({ type: 'twinkly', enabled: !active });
  }

  function lighting() {
    const local = output?.state === 'disabled';
    const monitor = output?.dmx?.loopback;
    const frame = local ? (!monitor?.failed && monitor?.lastFrame)
      : output?.state === 'sending' && !output.frameStale && output.lastFrame;
    text(byId('output'), frame ? (local ? 'Lokale Vorschau' : 'Gesendete DMX-Werte') : 'Keine aktuellen DMX-Werte');
    const spots = document.querySelectorAll<HTMLElement>('.spots i');
    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      const values = frame && frame[i]?.id === spot.id.slice(4) ? frame[i].values : null;
      for (let c = 0; c < 4; c++) {
        (spot.children[c] as HTMLElement).style.height = (values ? Math.round(values[c] * 100 / 65535) : 0) + '%';
      }
    }
  }

  function controls() {
    const control = output?.dmx?.control;
    for (const id of ['automatic', 'manual', 'blackout']) {
      const active = id === 'blackout' ? !!control?.blackout : control?.mode === id;
      button(id).disabled = !control || pending;
      button(id).className = active ? 'active' : '';
      button(id).setAttribute('aria-pressed', String(active));
    }
    dimmer.disabled = !control || pending;
    if (dragging !== dimmer) {
      dimmer.value = String(control?.master ?? 0);
      text(byId('level'), control ? control.master + '%' : null);
    }
    const indices = target.options[target.selectedIndex].getAttribute('data-indices')!.split(',').map(Number);
    for (let i = 0; i < sliders.length; i++) {
      const slider = sliders[i];
      slider.disabled = pending || control?.mode !== 'manual';
      if (dragging === slider) continue;
      const key = slider.getAttribute('data-parameter') as import('../domain/dmx-control').DmxParameter;
      const levels = indices.map(index => control?.spots[index]?.[key]);
      const mixed = levels.some(level => level !== levels[0]);
      slider.value = String(levels[0] ?? 0);
      text(slider.nextElementSibling!, !control ? null : mixed ? 'Gemischt' : levels[0] + '%');
    }
  }

  function send(command: Command) {
    if (pending) return;
    pending = true;
    const xhr = new XMLHttpRequest();
    xhr.open('POST', command.type === 'twinkly' ? '/api/connections/select' : '/api/lighting-output/control');
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.timeout = 4000;
    xhr.onloadend = () => {
      pending = false;
      text(byId('error'), xhr.status === 204 ? '' : 'Änderung nicht bestätigt. Bitte Status prüfen.');
      decks();
      controls();
    };
    xhr.send(JSON.stringify(command));
    controls();
    decks();
  }
  button('automatic').onclick = () => send({ type: 'mode', value: 'automatic' });
  button('manual').onclick = () => send({ type: 'mode', value: 'manual' });
  button('blackout').onclick = () => send({ type: 'blackout', value: !output?.dmx?.control.blackout });
  target.onchange = controls;
  function bind(slider: HTMLInputElement) {
    slider.oninput = () => { dragging = slider; text(slider.nextElementSibling!, slider.value + '%'); };
    slider.onblur = () => { dragging = null; };
    slider.onchange = () => {
      dragging = null;
      const value = Number(slider.value);
      if (slider === dimmer) send({ type: 'master', value });
      else send({ type: 'level', target: target.value, value,
        parameter: slider.getAttribute('data-parameter') as import('../domain/dmx-control').DmxParameter });
    };
  }
  bind(dimmer);
  for (let i = 0; i < sliders.length; i++) bind(sliders[i]);

  function stream<T>(path: string, render: (data: T | null) => void) {
    let source: EventSource;
    let retry: number;
    function open() {
      source = new EventSource(path);
      source.onmessage = event => {
        try { render(JSON.parse(event.data)); } catch { render(null); }
      };
      source.onerror = () => {
        source.close();
        render(null);
        retry = window.setTimeout(open, 2000);
      };
    }
    open();
    return () => { window.clearTimeout(retry); source.close(); };
  }
  let closeOutput: (() => void) | undefined;
  function navigate() {
    const page = location.hash.slice(1);
    view = ['lighting', 'connections', 'dmx'].indexOf(page) >= 0 ? page : 'decks';
    const links = document.querySelectorAll<HTMLAnchorElement>('nav a');
    for (let i = 0; i < links.length; i++) {
      const id = links[i].hash.slice(1);
      links[i].className = id === view ? 'active' : '';
      byId(id).hidden = id !== view;
    }
    window.scrollTo(0, 0);
    closeOutput?.();
    closeOutput = undefined;
    dragging = null;
    output = null;
    controls();
    lighting();
    if (view === 'lighting' || view === 'dmx') {
      closeOutput = stream<Output>('/api/lighting-output/events', data => {
        output = data;
        if (view === 'lighting') lighting();
        else controls();
      });
    }
  }
  window.onhashchange = navigate;
  navigate();
  stream<Overview>('/api/inputs/events', data => { inputs = data; decks(); });
})();
