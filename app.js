/* Wochenbild – Oberfläche. Nutzertexte werden nie als HTML eingesetzt. */
(function () {
  const cfg = window.WB_CONFIG || {};
  const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
  const API = cfg.url || (LOCAL ? location.origin : '');
  const $app = document.getElementById('app');
  const $nav = document.getElementById('nav');
  const thumbs = new Map();
  let token = read('wb_token');
  let state = null;
  let tab = 'woche';
  // Eigene Aufgaben: null = noch unbekannt, false = Datenbank kennt sie noch nicht (supabase/2026-12-17-eigene-aufgaben.sql)
  let ideas = { on: null, list: [], picks: {} };
  let albumWho = 'alle';
  let draft = null;      // ausgewähltes, noch nicht gesendetes Foto
  let clockOffset = 0;   // Serverzeit minus Gerätezeit
  let rendered = '';
  let shownTab = '';

  const ERRORS = {
    code: 'Der Gruppencode stimmt nicht.',
    locked: 'Zu viele Fehlversuche. Bitte in 15 Minuten noch einmal probieren.',
    name: 'Der Name braucht 2 bis 20 Zeichen.',
    pin_format: 'Die PIN besteht aus genau 4 Ziffern.',
    name_taken: 'Diesen Namen gibt es schon. Wenn du das bist, wähle „Schon dabei“.',
    login: 'Name oder PIN stimmt nicht.',
    full: 'Die Gruppe ist voll.',
    week_over: 'Die Woche ist gerade zu Ende gegangen. Schau dir die neue Aufgabe an.',
    image: 'Dieses Bild konnte nicht gespeichert werden.',
    not_yours: 'Du kannst nur deine eigenen Fotos löschen.',
    empty: 'Der Kommentar ist leer.',
    idea_title: 'Die Aufgabe braucht 3 bis 40 Zeichen.',
    idea_limit: 'Du hast schon 3 offene Vorschläge. Lösch einen, dann passt der nächste.',
    volume: 'Cloud-Volumen voll. Bitte gib dem Administrator Bescheid.',
    network: 'Keine Verbindung. Prüf dein Internet und versuch es noch einmal.'
  };

  function read(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } }
  function write(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* privat */ } }

  async function rpc(name, args) {
    let res, data;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.key) headers.apikey = cfg.key;
      res = await fetch(`${API}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
      data = await res.json();
    } catch { throw new Error('network'); }
    if (!res.ok) {
      // Ist die Datenbank voll, schaltet Supabase sie auf „nur lesen“.
      if (data && /read-only|disk full/i.test(data.message || '')) { warnVolume(true); throw new Error('volume'); }
      throw new Error(res.status === 404 ? 'missing' : 'network');
    }
    if (data && data.error) {
      if (data.error === 'session') { signOut(); }
      throw new Error(data.error);
    }
    return data;
  }

  // Kleiner DOM-Helfer
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
    return el;
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }
  const fail = e => toast(ERRORS[e.message] || 'Das hat nicht geklappt. Bitte noch einmal versuchen.');

  // Gewählte Vorschläge der Gruppe ersetzen die Aufgabe ihrer Woche
  const challenge = week => {
    const base = window.CHALLENGES[week % window.CHALLENGES.length], own = ideas.picks[week];
    return own ? { title: own.title, hint: own.hint || 'Eure eigene Aufgabe.', category: `Vorschlag von ${own.name}`, color: base.color } : base;
  };
  const memberName = id => (state.members.find(m => m.id === id) || {}).name || '?';
  const weeksOf = id => state.photos.filter(p => p.member === id).map(p => p.week);
  const serverNow = () => Date.now() + clockOffset;

  const ICONS = {
    woche: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    album: 'M7 3h12a2 2 0 0 1 2 2v12M3 9a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 18l4-4 3 3 3-3 4 4',
    erfolge: 'M12 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM8.5 14 7 21l5-2.5 5 2.5-1.5-7',
    galerie: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3 16l5-5 5 5 3-3 5 5M15.5 9.5h.01'
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }
  const avatar = name => h('span', { class: 'avatar', 'aria-hidden': 'true' }, [...name][0].toUpperCase());

  // Die Kategorienfarbe der Woche färbt den ganzen Hintergrund.
  function tint(week) { document.body.className = `c${challenge(week).color}`; }

  function celebrate() {
    const colors = ['#ff5d5d', '#b4c2ff', '#52e0a0', '#6e9bff', '#a98bff', '#fff'];
    const box = h('div', { class: 'party', 'aria-hidden': 'true' });
    for (let i = 0; i < 60; i++) {
      const bit = h('i');
      bit.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-delay:${Math.random() * .5}s`;
      box.append(bit);
    }
    document.body.append(box);
    setTimeout(() => box.remove(), 2600);
    if (navigator.vibrate) navigator.vibrate(40);
  }

  // ---------- Anmeldung ----------
  function renderGate(mode = 'join') {
    $nav.hidden = true;
    document.body.className = 'c3';
    const hashCode = new URLSearchParams(location.hash.slice(1)).get('code') || '';
    const code = h('input', { id: 'code', autocomplete: 'off', autocapitalize: 'none', required: true, value: read('wb_code') || hashCode });
    const name = h('input', { id: 'name', autocomplete: 'username', maxlength: 20, required: true });
    const pin = h('input', { id: 'pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]{4}', maxlength: 4,
      autocomplete: mode === 'join' ? 'new-password' : 'current-password', required: true });
    const msg = h('p', { class: 'form-error', role: 'alert' });
    const button = h('button', { class: 'primary', type: 'submit' }, mode === 'join' ? 'Mitmachen' : 'Anmelden');

    const form = h('form', { class: 'gate-form', onsubmit: async ev => {
      ev.preventDefault();
      button.disabled = true;
      msg.textContent = '';
      try {
        const r = await rpc(mode === 'join' ? 'wb_join' : 'wb_login',
          { p_code: code.value, p_name: name.value, p_pin: pin.value });
        token = r.token;
        write('wb_token', token);
        write('wb_code', code.value.trim());
        history.replaceState(null, '', location.pathname);
        tab = 'woche';
        await load(true);
      } catch (e) {
        msg.textContent = ERRORS[e.message] || 'Das hat nicht geklappt.';
        button.disabled = false;
      }
    } },
      h('label', { for: 'code' }, 'Gruppencode'), code,
      h('label', { for: 'name' }, mode === 'join' ? 'Dein Wunschname' : 'Dein Name'), name,
      h('label', { for: 'pin' }, mode === 'join' ? 'Denk dir eine 4-stellige PIN aus' : 'Deine PIN'), pin,
      msg, button);

    const switcher = (m, label) => h('button', { type: 'button', class: m === mode ? 'on' : '', 'aria-pressed': String(m === mode),
      onclick: () => renderGate(m) }, label);

    $app.replaceChildren(
      h('section', { class: 'gate' },
        h('header', { class: 'gate-hero viewfinder' },
          h('h1', {}, 'Wochen', h('br'), 'bild'),
          h('p', {}, 'Jede Woche eine Aufgabe. Ein bewusstes Foto. Bis Sonntag, 23:59 Uhr.')),
        h('div', { class: 'switch' }, switcher('join', 'Neu dabei'), switcher('login', 'Schon dabei')),
        form));
  }

  function signOut() {
    token = '';
    state = null;
    draft = null;
    ideas = { on: null, list: [], picks: {} };
    albumWho = 'alle';
    rendered = '';
    shownTab = '';
    thumbs.clear();
    write('wb_token', '');
    closeViewer();
    renderGate('login');
  }

  // ---------- Speicherplatz ----------
  // Ältere Fotos (jenseits der neuesten 300) nach und nach verkleinern, höchstens 2 je Öffnen.
  let shrunk = false;
  async function shrinkOld() {
    if (shrunk || !state || !state.shrink || !state.shrink.length) return;
    shrunk = true;
    for (const id of state.shrink) {
      const old = (await rpc('wb_images', { p_token: token, p_ids: [id], p_full: true })).images[id];
      if (!old) continue;
      const img = new Image();
      img.src = 'data:image/jpeg;base64,' + old;
      await img.decode();
      const small = jpg(img, 900, 0.55, 'none');
      await rpc('wb_shrink', { p_token: token, p_id: id, p_image: small.length < old.length * 0.8 ? small : null });
    }
  }

  // Hinweisfenster, wenn der Speicher knapp wird: höchstens einmal am Tag (beim Fehlschlag immer).
  function warnVolume(always) {
    const today = new Date().toDateString();
    if (document.querySelector('.alarm') || (!always && read('wb_volume') === today)) return;
    const box = h('div', { class: 'alarm', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Speicher fast voll' },
      h('div', {},
        h('p', { class: 'alarm-icon', 'aria-hidden': 'true' }, '📸☁️'),
        h('h2', {}, 'Das Fotoalbum platzt gleich!'),
        h('p', {}, 'Bitte gib dem Administrator Bescheid:'),
        h('p', { class: 'ticket' }, 'Ticket „Cloud-Volumen“'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { write('wb_volume', today); box.remove(); } }, 'Mach ich!')));
    document.body.append(box);
  }

  // ---------- Daten ----------
  // Kurze Zusammenfassung für die Heute-Karte in Jarvis: nur Aufgabe und Zahl, keine Fotos, nichts Geheimes
  function saveSummary() {
    try {
      const fertig = state.members.filter(m => state.photos.some(p => p.week === state.week && p.member === m.id)).length;
      const neu = JSON.stringify({ titel: challenge(state.week).title, woche: state.week, fertig, von: state.members.length });
      if (localStorage.getItem('wochenbild.zusammen.v1') !== neu) localStorage.setItem('wochenbild.zusammen.v1', neu);
    } catch (e) { /* ohne Speicher: nichts */ }
  }

  async function load(force) {
    const mitToken = token;
    const [next] = await Promise.all([rpc('wb_state', { p_token: token }), loadIdeas()]);
    if (token !== mitToken) return;   // inzwischen abgemeldet: alte Antwort nicht mehr zeigen
    clockOffset = Date.parse(next.now) - Date.now();
    if (draft && state && next.week !== state.week) { dropDraft(); toast('Neue Woche, neue Aufgabe. Dein Entwurf wurde verworfen.'); }
    state = next;
    saveSummary();
    const fingerprint = JSON.stringify([state.week, state.members, state.photos, ideas]);
    if (force || fingerprint !== rendered) {
      rendered = fingerprint;
      render();
    }
    if (state.full) warnVolume();
    shrinkOld().catch(() => {});   // läuft leise nebenher
  }

  async function loadIdeas() {
    if (ideas.on === false) return;
    try {
      const r = await rpc('wb_ideas', { p_token: token });
      ideas = { on: true, list: r.ideas, picks: r.picks };
    } catch (e) { if (e.message === 'missing') ideas.on = false; }   // sonst zählt der letzte bekannte Stand
  }

  async function loadThumbs() {
    const nodes = [...document.querySelectorAll('img[data-id]')];
    const apply = () => nodes.forEach(img => {
      const data = thumbs.get(img.dataset.id);
      if (data) img.src = 'data:image/jpeg;base64,' + data;
    });
    apply();
    const missing = [...new Set(nodes.map(n => n.dataset.id).filter(id => !thumbs.has(id)))];
    for (let i = 0; i < missing.length; i += 40) {
      const r = await rpc('wb_images', { p_token: token, p_ids: missing.slice(i, i + 40), p_full: false });
      Object.entries(r.images).forEach(([id, d]) => thumbs.set(id, d));
      apply();
    }
  }

  // ---------- Filter (im Browser gerechnet, ohne Bibliothek; Safari kann ctx.filter nicht) ----------
  // Juli = Julius' Farbprofil „Moody matt“: Farbe etwas zurück, Lichter leicht runter,
  // Schatten petrol, Lichter golden. Schwarz bleibt schwarz.
  const FILTERS = [
    { id: 'none', name: 'Original' },
    { id: 'juli', name: 'Juli' },
    { id: 'natur', name: 'Natürlich' },
    { id: 'warm', name: 'Warm' },
    { id: 'kuehl', name: 'Kühl' },
    { id: 'sw', name: 'Schwarz-Weiß' },
    { id: 'sepia', name: 'Sepia' },
  ];
  const lumOf = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
  // Jede Funktion schreibt das Ergebnis nach o[0..2]; der Canvas klemmt auf 0–255.
  const FILTER_FN = {
    juli(r, g, b, o) {
      const l = lumOf(r, g, b), k = 0.85;
      r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k;
      const s = Math.max(0, 1 - l / 120), w = Math.max(0, (l - 150) / 105);   // Schatten / Lichter
      o[0] = r * 0.94 - 6 * s + 14 * w; o[1] = g * 0.94 + 4 * s + 8 * w; o[2] = b * 0.94 + 10 * s - 10 * w;
    },
    natur(r, g, b, o) {
      const l = lumOf(r, g, b), k = 0.93;
      o[0] = (l + (r - l) * k) * 0.97; o[1] = (l + (g - l) * k) * 0.97; o[2] = (l + (b - l) * k) * 0.97;
    },
    warm(r, g, b, o) { o[0] = r * 1.07 + 6; o[1] = g * 1.02; o[2] = b * 0.88; },
    kuehl(r, g, b, o) { o[0] = r * 0.93; o[1] = g; o[2] = b * 1.08 + 4; },
    sw(r, g, b, o) { const l = lumOf(r, g, b); o[0] = l; o[1] = l; o[2] = l; },
    sepia(r, g, b, o) {
      o[0] = 0.393 * r + 0.769 * g + 0.189 * b;
      o[1] = 0.349 * r + 0.686 * g + 0.168 * b;
      o[2] = 0.272 * r + 0.534 * g + 0.131 * b;
    },
  };
  function applyFilter(ctx, w, ht, id) {
    const fn = FILTER_FN[id];
    if (!fn) return;
    const im = ctx.getImageData(0, 0, w, ht), d = im.data, o = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      fn(d[i], d[i + 1], d[i + 2], o);
      d[i] = o[0]; d[i + 1] = o[1]; d[i + 2] = o[2];
    }
    ctx.putImageData(im, 0, 0);
  }

  // ---------- Fotos vorbereiten (verkleinern entfernt auch Standortdaten) ----------
  function filtered(img, max, id) {
    const f = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * f));
    c.height = Math.max(1, Math.round(img.naturalHeight * f));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    applyFilter(ctx, c.width, c.height, id);
    return c;
  }
  const jpg = (img, max, q, id) => filtered(img, max, id).toDataURL('image/jpeg', q).split(',')[1];

  async function prepare(img, id) {
    let size = 1600, q = 0.82, image = jpg(img, size, q, id);
    while (image.length > 1200000) { size -= 200; q -= 0.05; image = jpg(img, size, q, id); }
    let t = 640, thumb = jpg(img, t, 0.72, id);
    while (thumb.length > 190000) { t -= 80; thumb = jpg(img, t, 0.7, id); }
    return { image, thumb };
  }

  // Entwurf: Originalbild bleibt im Speicher, gefärbt wird bei Bedarf (Vorschau klein, Upload groß)
  function previewOf(d, id) { return filtered(d.img, 720, id).toDataURL('image/jpeg', 0.85); }
  function dropDraft() {
    if (draft && draft.url) URL.revokeObjectURL(draft.url);
    draft = null;
  }
  function setFilter(id) {
    draft.filter = id;
    draft.preview = previewOf(draft, id);
    render();
  }

  // ---------- Kamera mit Live-Filter (eigene Ansicht; ohne Kamera-Zugriff bleibt die Dateiauswahl) ----------
  let cam = null;
  const camSupported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  function camClick(e) { if (camSupported()) { e.preventDefault(); openCamera(); } }

  let camStartet = false;
  async function openCamera() {
    if (cam || camStartet) return;
    camStartet = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1920 } } });
    } catch { toast('Kamera nicht erlaubt oder nicht verfügbar. Nimm ein Foto aus der Galerie.'); return; }
    finally { camStartet = false; }
    const video = h('video', { class: 'cam-video', playsinline: true, muted: true, autoplay: true });
    video.srcObject = stream;
    const canvas = h('canvas', { class: 'cam-canvas', 'aria-label': 'Live-Vorschau mit Filter' });
    const buttons = FILTERS.map(f => h('button', { class: 'foto-filter', type: 'button', role: 'radio', 'aria-checked': 'false',
      onclick: () => camFilter(f.id) }, h('span', {}, f.name)));
    const overlay = h('div', { class: 'cam', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Kamera' },
      video,
      h('div', { class: 'cam-top' }, h('span', {}, 'Foto mit Filter'),
        h('button', { class: 'btn ghost', type: 'button', onclick: closeCamera }, 'Abbrechen')),
      canvas,
      h('div', { class: 'foto-filters cam-filters', role: 'radiogroup', 'aria-label': 'Filter' }, buttons),
      h('button', { class: 'cam-shutter', type: 'button', 'aria-label': 'Foto aufnehmen', onclick: camShoot }));
    document.body.append(overlay);
    cam = { stream, video, canvas, overlay, buttons, filter: 'none', timer: null };
    camFilter('none');
    try { await video.play(); } catch {}
    camLoop();
  }

  function camFilter(id) {
    if (!cam) return;
    cam.filter = id;
    cam.buttons.forEach((b, i) => { const on = FILTERS[i].id === id; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  }

  // Live-Vorschau: Kamerabild klein holen, Filter drüberlegen (rund 12 Bilder je Sekunde)
  function camLoop() {
    if (!cam) return;
    const v = cam.video;
    if (v.readyState >= 2 && v.videoWidth) {
      const w = 360, ht = Math.round(w * v.videoHeight / v.videoWidth);
      if (cam.canvas.width !== w || cam.canvas.height !== ht) { cam.canvas.width = w; cam.canvas.height = ht; }
      const ctx = cam.canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(v, 0, 0, w, ht);
      applyFilter(ctx, w, ht, cam.filter);
    }
    cam.timer = setTimeout(camLoop, 80);
  }

  // Volles Kamerabild aufnehmen; der gewählte Filter wird beim Verkleinern angewendet (wie in der Vorschau)
  function camShoot() {
    if (!cam || !cam.video.videoWidth) return;
    const v = cam.video, filter = cam.filter;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    closeCamera();
    c.toBlob(blob => { if (blob) takeFile(blob, filter); }, 'image/jpeg', 0.92);
  }

  function closeCamera() {
    if (!cam) return;
    clearTimeout(cam.timer);
    cam.stream.getTracks().forEach(t => t.stop());
    cam.overlay.remove();
    cam = null;
  }
  // Kamera nicht im Hintergrund laufen lassen
  document.addEventListener('visibilitychange', () => { if (document.hidden) closeCamera(); });

  async function pick(ev) {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (file) await takeFile(file, 'none');
  }

  // Ein Foto (Datei oder Kamera) in den Entwurf nehmen; filter ist der gerade gewählte Filter
  async function takeFile(file, filter) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const d = { img, url, week: state.week, caption: '', filter };
      d.strips = FILTERS.map(f => filtered(img, 150, f.id).toDataURL('image/jpeg', 0.7));
      d.preview = previewOf(d, filter);
      if (draft) URL.revokeObjectURL(draft.url);
      draft = d;
      render();
      document.querySelector('.draft').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch { URL.revokeObjectURL(url); toast('Diese Datei konnte nicht als Foto gelesen werden.'); }
  }

  async function submit(button) {
    const d = draft;
    button.disabled = true;
    button.textContent = 'Wird hochgeladen …';
    try {
      const { image, thumb } = await prepare(d.img, d.filter);
      const r = await rpc('wb_upload', { p_token: token, p_week: d.week, p_image: image,
        p_thumb: thumb, p_caption: d.caption });
      thumbs.set(r.id, thumb);
      dropDraft();
      // Das Foto ist angekommen: Scheitert nur das Neuladen, ist das kein Fehler beim Hochladen
      try { await load(true); } catch { if (!state) return; render(); }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      celebrate();
      toast('Aufgabe gecheckt!');
    } catch (e) {
      fail(e);
      if (e.message === 'week_over') { dropDraft(); load(true).catch(fail); return; }
      button.disabled = false;
      button.textContent = 'Foto einreichen';
    }
  }

  // ---------- Ansichten ----------
  function card(p) {
    const mine = p.member === state.me;
    return h('figure', { class: 'print' },
      h('button', { class: 'print-open', type: 'button', 'aria-label': `Foto von ${memberName(p.member)} groß ansehen`,
        onclick: () => openViewer(p) },
        // Rahmen richtet sich nach dem Foto: Querformat über die ganze Breite, Hochformat schmal.
        h('img', { 'data-id': p.id, alt: p.caption || `Foto von ${memberName(p.member)}`, onload: e => {
          const { naturalWidth: w, naturalHeight: ht } = e.target;
          e.target.closest('.print').classList.add('loaded', w > ht ? 'wide' : 'tall');
        } })),
      h('figcaption', {},
        h('span', { class: 'who' }, memberName(p.member), mine ? h('small', {}, ' (du)') : null),
        h('button', { class: 'heart' + (p.hearted ? ' on' : ''), type: 'button', 'aria-pressed': String(p.hearted),
          'aria-label': 'Stern geben',
          // Sofort umschalten (mit kleinem Hüpfer), dann mit dem Server abgleichen
          onclick: e => {
            const b = e.currentTarget; if (b.disabled) return;
            p.hearted = !p.hearted; p.hearts += p.hearted ? 1 : -1;
            b.className = 'heart pop' + (p.hearted ? ' on' : ''); b.setAttribute('aria-pressed', String(p.hearted));
            b.textContent = (p.hearted ? '★ ' : '☆ ') + p.hearts; b.disabled = true;
            if (p.hearted && navigator.vibrate) navigator.vibrate(10);
            rpc('wb_heart', { p_token: token, p_id: p.id }).then(() => load()).catch(err => { fail(err); load().catch(() => {}); })
              .finally(() => { b.disabled = false; });
          } },
          (p.hearted ? '★ ' : '☆ ') + p.hearts),
        p.caption ? h('span', { class: 'note' }, p.caption) : null));
  }

  function fileButton(label, cls, capture) {
    return h('label', { class: 'btn ' + cls, onclick: capture ? camClick : null }, label,
      h('input', { type: 'file', accept: 'image/*', capture: capture ? 'environment' : null, class: 'file', onchange: pick }));
  }

  function viewWeek() {
    const w = state.week, c = challenge(w);
    const photos = state.photos.filter(p => p.week === w);
    const mine = photos.find(p => p.member === state.me);
    const done = new Set(photos.map(p => p.member));

    let action;
    if (draft) {
      const caption = h('input', { id: 'caption', maxlength: 140, placeholder: 'Kurzer Satz dazu (freiwillig)',
        'aria-label': 'Bildunterschrift', value: draft.caption, oninput: e => { draft.caption = e.target.value; } });
      action = h('div', { class: 'draft' },
        h('img', { src: draft.preview, alt: 'Vorschau deines Fotos' }),
        h('div', { class: 'foto-filters', role: 'radiogroup', 'aria-label': 'Filter für dein Foto' },
          FILTERS.map((f, i) => h('button', { class: 'foto-filter' + (draft.filter === f.id ? ' on' : ''), type: 'button',
            role: 'radio', 'aria-checked': String(draft.filter === f.id), onclick: () => setFilter(f.id) },
            h('img', { src: draft.strips[i], alt: '' }), h('span', {}, f.name)))),
        caption,
        h('button', { class: 'primary', type: 'button', onclick: e => submit(e.target) }, 'Foto einreichen'),
        h('button', { class: 'link', type: 'button', onclick: () => { dropDraft(); render(); } }, 'Verwerfen'));
    } else if (mine) {
      action = h('div', { class: 'checked' },
        h('p', { class: 'stamp' }, '✓ Aufgabe gecheckt'),
        h('p', {}, 'Lieber ein anderes Foto? Bis Sonntag kannst du es austauschen.' + (mine.hearts ? ' Sterne und Kommentare fangen dann neu an.' : '')),
        h('div', { class: 'row' }, fileButton('Neu aufnehmen', 'ghost', true), fileButton('Aus Galerie', 'ghost', false)));
    } else {
      action = h('div', { class: 'shoot' },
        h('label', { class: 'shot', style: 'grid-column:2', onclick: camClick }, h('i'), 'Foto aufnehmen',
          h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'file', onchange: pick })),
        h('label', { class: 'side' }, h('i', {}, icon('galerie')), 'Aus Galerie',
          h('input', { type: 'file', accept: 'image/*', class: 'file', onchange: pick })));
    }

    const s = WB.streaks(weeksOf(state.me), w);
    const today = Math.min(6, Math.max(0, Math.floor(7 - (Date.parse(state.deadline) - serverNow()) / 86400000)));
    const count = state.members.filter(m => done.has(m.id)).length;
    // Hinweise, wenn das eigene Foto fehlt: letzte 2 Stunden und laufende Serie
    const restMs = Date.parse(state.deadline) - serverNow();
    const hinweise = [];
    if (!mine && restMs > 0 && restMs < 2 * 3600e3) hinweise.push(h('p', { class: 'hint', role: 'status' }, 'Noch unter 2 Stunden bis Sonntag, 23:59 Uhr. Dein Foto fehlt noch.'));
    if (!mine && s.current > 0 && restMs > 0) hinweise.push(h('p', { class: 'hint' }, `Deine Serie von ${s.current} ${s.current === 1 ? 'Woche' : 'Wochen'} hängt an diesem Foto.`));
    return [
      h('p', { class: 'brand' }, 'Wochenbild'),
      h('header', { class: 'challenge viewfinder' },
        h('p', { class: 'meta' }, h('span', {}, WB.weekRange(state.first_week, w)), h('span', {}, c.category)),
        h('h1', {}, c.title),
        h('p', { class: 'hint' }, c.hint),
        h('button', { class: 'link', type: 'button', onclick: fototipp }, '💡 Fototipp'),
        h('ol', { class: 'days', 'aria-label': 'Wochentage' }, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d, i) =>
          h('li', { class: i < today ? 'past' : i === today ? 'today' : null }, d))),
        h('p', { class: 'meta' },
          h('span', { id: 'countdown' }, WB.remaining(Date.parse(state.deadline) - serverNow())),
          h('span', {}, s.current ? `Serie: ${s.current} ${s.current === 1 ? 'Woche' : 'Wochen'}` : 'Starte deine Serie'))),
      ...hinweise,
      action,
      h('div', { class: 'progressline' }, h('h2', {}, 'Abzüge dieser Woche'),
        h('span', {}, `${count} von ${state.members.length} gecheckt`)),
      h('ul', { class: 'crew', 'aria-label': 'Wer hat die Aufgabe gelöst' },
        state.members.map(m => h('li', { class: done.has(m.id) ? 'done' : '' },
          avatar(m.name), m.name, done.has(m.id) ? ' ✓' : null))),
      mine && count < state.members.length
        ? h('button', { class: 'btn ghost wide-btn erinnern', type: 'button', onclick: () => remind(state.members.filter(m => !done.has(m.id)).map(m => m.name), c.title) }, 'Die anderen erinnern') : null,
      photos.length ? h('div', { class: 'grid' }, photos.map(card))
        : h('p', { class: 'empty' }, 'Noch ist der Film leer. Mach den Anfang.'),
      viewIdeas()
    ];
  }

  // Nur Text zum Selbstverschicken, die App sendet nichts von allein
  async function remind(namen, titel) {
    const text = `Wochenbild „${titel}“: Es fehlt noch ${namen.join(', ')}. Bis Sonntag, 23:59 Uhr!\n${location.origin + location.pathname}`;
    if (navigator.share) {
      try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast('Erinnerung kopiert. Füg sie in eure Gruppe ein.'); }
    catch { toast('Kopieren ging nicht. Bitte noch einmal versuchen.'); }
  }

  const FOTOTIPPS = ['Geh einen Schritt näher ran.', 'Such das Licht von der Seite.', 'Geh in die Knie und fotografiere von unten.', 'Lass viel Platz um dein Motiv.',
    'Such eine Linie, die zum Motiv führt.', 'Warte auf den Moment, nicht auf die Pose.', 'Räum den Hintergrund auf oder wechsle den Standpunkt.', 'Nutze eine Spiegelung.', 'Probier Hochformat und Querformat.', 'Fotografiere durch etwas hindurch.'];
  let letzterTipp = '';
  function fototipp() {
    const andere = FOTOTIPPS.filter(t => t !== letzterTipp);
    letzterTipp = andere[Math.floor(Math.random() * andere.length)];
    toast(letzterTipp);
  }

  // ---------- Eigene Aufgaben ----------
  function viewIdeas() {
    const leader = ideas.list[0] && ideas.list[0].votes >= 2 ? ideas.list[0].id : null;
    return h('section', { class: 'ideas' },
      h('h2', {}, 'Eure nächste Aufgabe', h('small', {}, ideas.on
        ? 'Der Vorschlag mit den meisten Stimmen kommt am Montag dran, ab 2 Stimmen.'
        : 'Du hast eine Idee für eine Foto-Aufgabe? Schick sie an eure Gruppe.')),
      ideas.list.length ? h('ul', { class: 'idea-list' }, ideas.list.map(i => h('li', { class: i.id === leader ? 'lead' : '' },
        h('div', {}, h('b', {}, i.title), i.hint ? h('span', {}, i.hint) : null,
          h('small', {}, (i.id === leader ? 'Liegt vorn · ' : '') + 'von ' + (i.member === state.me ? 'dir' : memberName(i.member))),
          i.member === state.me ? h('button', { class: 'comment-del', type: 'button', onclick: e => dropIdea(i, e.target) }, 'Löschen') : null),
        h('button', { class: 'vote' + (i.voted ? ' on' : ''), type: 'button', 'aria-pressed': String(i.voted),
          'aria-label': `Für „${i.title}“ stimmen, ${i.votes} ${i.votes === 1 ? 'Stimme' : 'Stimmen'}`,
          onclick: async e => {
            e.currentTarget.disabled = true;
            try { await rpc('wb_idea_vote', { p_token: token, p_id: i.id }); } catch (err) { fail(err); }
            load(true).catch(fail);
          } }, h('b', {}, String(i.votes)), i.voted ? 'Gewählt' : i.votes === 1 ? 'Stimme' : 'Stimmen')))) : null,
      h('button', { class: 'btn wide-btn', type: 'button', onclick: openIdea }, 'Aufgabe vorschlagen'));
  }
  async function dropIdea(i, button) {
    if (!button.dataset.armed) { button.dataset.armed = '1'; button.textContent = 'Wirklich löschen?'; setTimeout(() => { delete button.dataset.armed; button.textContent = 'Löschen'; }, 4000); return; }
    try { await rpc('wb_idea_delete', { p_token: token, p_id: i.id }); await load(true); toast('Vorschlag gelöscht.'); } catch (e) { fail(e); }
  }
  function sheet(label, ...kids) {
    closeViewer();
    const box = h('div', { class: 'viewer sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, kids);
    document.body.append(box);
    return box;
  }
  function openIdea() {
    const title = h('input', { id: 'idea-title', maxlength: 40, autocomplete: 'off', placeholder: 'z. B. Spiegelung', required: true });
    const hint = h('input', { id: 'idea-hint', maxlength: 100, autocomplete: 'off', placeholder: 'z. B. Zeig etwas doppelt' });
    const msg = h('p', { class: 'form-error', role: 'alert' });
    const send = h('button', { class: 'btn primary', type: 'submit' }, ideas.on ? 'Vorschlagen' : 'An die Gruppe schicken');
    sheet('Aufgabe vorschlagen', h('h2', {}, 'Aufgabe vorschlagen'),
      h('form', { class: 'gate-form', onsubmit: async e => {
        e.preventDefault();
        const t = title.value.trim().replace(/\s+/g, ' ');
        if (t.length < 3) { msg.textContent = ERRORS.idea_title; title.focus(); return; }
        send.disabled = true;
        try {
          if (ideas.on) { await rpc('wb_idea_add', { p_token: token, p_title: t, p_hint: hint.value }); closeViewer(); await load(true); toast('Vorschlag ist drin. Deine Stimme zählt schon.'); }
          else await shareIdea(`Mein Vorschlag fürs Wochenbild: „${t}“` + (hint.value.trim() ? `\n${hint.value.trim()}` : ''));
        } catch (err) { msg.textContent = ERRORS[err.message] || 'Das hat nicht geklappt. Bitte noch einmal versuchen.'; }
        send.disabled = false;
      } }, h('label', { for: 'idea-title' }, 'Wie heißt die Aufgabe?'), title,
        h('label', { for: 'idea-hint' }, 'Kurzer Hinweis (freiwillig)'), hint, msg, send),
      h('button', { class: 'btn light', type: 'button', onclick: closeViewer }, 'Schließen'));
    title.focus();
  }
  async function shareIdea(text) {
    if (navigator.share) {
      try { await navigator.share({ text }); closeViewer(); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); closeViewer(); toast('Vorschlag kopiert. Füg ihn in eure Gruppe ein.'); }
    catch { toast('Kopieren ging nicht. Bitte noch einmal versuchen.'); }
  }

  // ---------- Jahres-Collage ----------
  async function openCollage() {
    const years = [...new Set(state.photos.map(p => WB.weekYear(state.first_week, p.week)))].sort((a, b) => b - a);
    const hasMine = state.photos.some(p => p.member === state.me);
    let year = years[0], who = hasMine ? 'ich' : 'alle', run = 0;
    const canvas = h('canvas', { class: 'collage', role: 'img', 'aria-label': 'Vorschau der Collage' });
    const info = h('p', { role: 'status' }, 'Collage wird gelegt …');
    const share = h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: () => canvas.toBlob(async blob => {
      const file = new File([blob], `Wochenbild ${year}.jpg`, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      const a = h('a', { href: URL.createObjectURL(blob), download: file.name }); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/jpeg', .9) }, 'Bild teilen oder sichern');
    const group = (opts, get, set) => h('div', { class: 'switch', style: `grid-template-columns:repeat(${opts.length},1fr)` }, opts.map(([v, l]) =>
      h('button', { type: 'button', class: get() === v ? 'on' : '', 'aria-pressed': String(get() === v), onclick: e => {
        set(v); [...e.currentTarget.parentElement.children].forEach(b => { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); paint().catch(fail);
      } }, l)));
    async function paint() {
      const mine = ++run; share.disabled = true; info.textContent = 'Collage wird gelegt …';
      const list = state.photos.filter(p => WB.weekYear(state.first_week, p.week) === year && (who === 'alle' || p.member === state.me)).reverse();
      const need = list.map(p => p.id).filter(id => !thumbs.has(id));
      for (let i = 0; i < need.length; i += 40) Object.entries((await rpc('wb_images', { p_token: token, p_ids: need.slice(i, i + 40), p_full: false })).images).forEach(([id, d]) => thumbs.set(id, d));
      const images = (await Promise.all(list.map(async p => {
        const img = new Image(); img.src = 'data:image/jpeg;base64,' + thumbs.get(p.id);
        try { await img.decode(); return img; } catch { return null; }
      }))).filter(Boolean);
      if (mine !== run) return;
      canvas.hidden = !images.length;
      if (!images.length) { info.textContent = who === 'ich' ? 'In diesem Jahr hast du noch kein Foto gemacht.' : 'Für dieses Jahr gibt es noch keine Fotos.'; return; }
      const weeks = new Set(list.map(p => p.week)).size, n = images.length;
      WBCollage.draw(canvas, { title: who === 'ich' ? `Mein Jahr ${year}` : `Unser Jahr ${year}`, images, foot: 'Wochenbild, jede Woche ein Foto',
        sub: `${n} ${n === 1 ? 'Foto' : 'Fotos'} aus ${weeks} ${weeks === 1 ? 'Woche' : 'Wochen'}` + (who === 'ich' ? ` von ${memberName(state.me)}` : '') });
      info.textContent = `${n} ${n === 1 ? 'Foto' : 'Fotos'}, älteste zuerst`; share.disabled = false;
    }
    sheet('Jahres-Collage',
      hasMine ? group([['ich', 'Meine Fotos'], ['alle', 'Alle Fotos']], () => who, v => { who = v; }) : null,
      years.length > 1 ? group(years.slice(0, 4).map(y => [y, String(y)]), () => year, v => { year = v; }) : null,
      canvas, info, h('div', { class: 'row' }, share, h('button', { class: 'btn light', type: 'button', onclick: closeViewer }, 'Schließen')));
    await paint();
  }

  function viewAlbum() {
    const weeks = [];
    for (let w = state.week - 1; w >= 0; w--) weeks.push(w);
    const fits = p => albumWho === 'alle' || p.member === state.me;
    const withPhotos = weeks.filter(w => state.photos.some(p => p.week === w && fits(p)));
    return [
      h('h1', { class: 'page' }, 'Album'),
      state.photos.length ? h('button', { class: 'collage-card', type: 'button', onclick: () => openCollage().catch(fail) },
        h('span', { class: 'fan', 'aria-hidden': 'true' }, state.photos.slice(0, 3).map(p => h('img', { 'data-id': p.id, alt: '' }))),
        h('span', {}, h('b', {}, 'Jahres-Collage'), 'Alle Fotos eines Jahres als ein Bild zum Teilen')) : null,
      state.photos.some(p => p.week < state.week) ? h('div', { class: 'switch' }, [['alle', 'Alle'], ['ich', 'Nur meine']].map(([v, l]) =>
        h('button', { type: 'button', class: albumWho === v ? 'on' : '', 'aria-pressed': String(albumWho === v), onclick: () => { albumWho = v; render(); } }, l))) : null,
      withPhotos.length ? withPhotos.map(w => h('section', { class: 'album-week' },
        h('h2', {}, challenge(w).title, h('small', {}, WB.weekRange(state.first_week, w)),
          h('small', { class: 'anzahl' }, (n => `${n} ${n === 1 ? 'Foto' : 'Fotos'}`)(state.photos.filter(p => p.week === w && fits(p)).length))),
        h('div', { class: 'grid' }, state.photos.filter(p => p.week === w && fits(p)).map(card))))
        : h('p', { class: 'empty' }, albumWho === 'ich' ? 'Aus vergangenen Wochen ist noch kein Foto von dir dabei.' : 'Hier landen die Fotos vergangener Wochen. Ab Montag ist die erste Seite gefüllt.')
    ];
  }

  function viewRewards() {
    const s = WB.streaks(weeksOf(state.me), state.week);
    const ranking = state.members
      .map(m => ({ m, s: WB.streaks(weeksOf(m.id), state.week) }))
      .sort((a, b) => b.s.current - a.s.current || b.s.total - a.s.total);
    const next = WB.BADGES.find(b => b.weeks > s.best);
    return [
      h('h1', { class: 'page' }, 'Erfolge'),
      h('div', { class: 'hero-stat' },
        h('b', {}, String(s.current)),
        h('span', {}, s.current === 1 ? 'Woche in Folge' : 'Wochen in Folge'),
        h('div', { class: 'bar', 'aria-hidden': 'true' },
          h('i', { style: `width:${next ? Math.min(100, s.current / next.weeks * 100) : 100}%` })),
        h('p', {}, next ? `Nächstes Abzeichen: „${next.name}“ bei ${next.weeks} ${next.weeks === 1 ? 'Woche' : 'Wochen'} in Folge`
          : 'Alle Abzeichen freigeschaltet')),
      h('div', { class: 'stats' },
        [[s.best, 'beste Serie'], [s.total, 'Fotos gesamt']]
          .map(([n, l]) => h('div', {}, h('b', {}, String(n)), h('span', {}, l)))),
      h('ul', { class: 'badges' }, WB.BADGES.map(b => h('li', { class: s.best >= b.weeks ? 'got' : '' },
        h('b', {}, String(b.weeks)), h('span', {}, b.name)))),
      h('h2', {}, 'Die Runde'),
      h('ol', { class: 'ranking' }, ranking.map(r => h('li', {},
        avatar(r.m.name), h('span', { class: 'name' }, r.m.name),
        h('small', {}, `Serie ${r.s.current} · ${r.s.total} ${r.s.total === 1 ? 'Foto' : 'Fotos'}`)))),
      h('div', { class: 'account' },
        h('p', {}, `Angemeldet als ${memberName(state.me)}`),
        h('div', { id: 'push-slot' }),
        h('button', { class: 'btn ghost', type: 'button', onclick: shareLink }, 'Link zum Einladen kopieren'),
        h('button', { class: 'link', type: 'button', onclick: async e => {
          const b = e.currentTarget;
          if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Wirklich abmelden? Dafür brauchst du wieder Code und PIN.'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'Abmelden'; }, 4000); return; }
          await rpc('wb_logout', { p_token: token }).catch(() => {});
          signOut();
        } }, 'Abmelden'))
    ];
  }

  async function shareLink() {
    const url = location.origin + location.pathname;
    try { await navigator.clipboard.writeText(url); toast('Link kopiert. Den Gruppencode schickst du dazu.'); }
    catch { toast(url); }
  }

  function render() {
    if (!state) return;
    const views = { woche: viewWeek, album: viewAlbum, erfolge: viewRewards };
    tint(state.week);
    const still = shownTab === tab;
    shownTab = tab;
    $app.replaceChildren(h('div', { class: still ? 'view still' : 'view' }, views[tab]()));
    $nav.hidden = false;
    $nav.replaceChildren(...[['woche', 'Diese Woche'], ['album', 'Album'], ['erfolge', 'Erfolge']].map(([id, label]) =>
      h('button', { type: 'button', class: id === tab ? 'on' : '', 'aria-current': id === tab ? 'page' : null,
        onclick: () => { tab = id; render(); window.scrollTo(0, 0); } }, icon(id), label)));
    loadThumbs().catch(fail);
    if (!still) countUp();
  }

  // Zahlen bei „Erfolge“ zählen beim Öffnen hoch
  function countUp() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelectorAll('.hero-stat b, .stats b').forEach(el => {
      const end = parseInt(el.textContent, 10); if (!(end > 0)) return;
      const t0 = performance.now(), dur = Math.min(900, 300 + end * 60);
      const step = now => { const k = Math.min(1, (now - t0) / dur); el.textContent = String(Math.round(end * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); };
      el.textContent = '0'; requestAnimationFrame(step);
    });
  }

  // ---------- Großansicht ----------
  function closeViewer() { document.querySelector('.viewer')?.remove(); }

  async function openViewer(p) {
    closeViewer();
    const img = h('img', { alt: p.caption || 'Foto', src: thumbs.has(p.id) ? 'data:image/jpeg;base64,' + thumbs.get(p.id) : null });
    let armed = false, disarm;
    const del = p.member === state.me ? h('button', { class: 'btn danger', type: 'button', onclick: async e => {
      // Erst nachfragen; ohne zweiten Tipp nach 4 Sekunden wieder entschärfen
      if (!armed) {
        armed = true; e.target.textContent = 'Wirklich löschen?'; e.target.classList.add('armed');
        clearTimeout(disarm); disarm = setTimeout(() => { armed = false; e.target.textContent = 'Foto löschen'; e.target.classList.remove('armed'); }, 4000);
        return;
      }
      clearTimeout(disarm);
      try {
        await rpc('wb_delete', { p_token: token, p_id: p.id });
        closeViewer();
        await load(true);
        toast('Foto gelöscht.');
      } catch (err) { fail(err); }
    } }, 'Foto löschen') : null;
    const save = p.member === state.me ? h('button', { class: 'btn light', type: 'button', disabled: true, onclick: () => savePhoto(img.src, p) }, 'Foto sichern') : null;
    // Kommentare: eigene lassen sich löschen (erst Nachfrage, dann weg).
    const list = h('div', { class: 'comment-list' }, h('p', { class: 'empty' }, 'Lade Kommentare …'));
    const input = h('input', { type: 'text', maxlength: '140', placeholder: 'Kommentar schreiben …', 'aria-label': 'Kommentar schreiben', autocomplete: 'off' });
    const send = h('button', { class: 'btn primary', type: 'submit' }, 'Senden');
    const commentRow = c => {
      const mine = c.member === state.me;
      let armed = false;
      const rm = mine ? h('button', { class: 'comment-del', type: 'button', onclick: async e => {
        if (!armed) { armed = true; e.target.textContent = 'Wirklich löschen?'; setTimeout(() => { armed = false; e.target.textContent = 'Löschen'; }, 4000); return; }
        try { await rpc('wb_comment_delete', { p_token: token, p_id: c.id }); await loadComments(); }
        catch (err) { fail(err); }
      } }, 'Löschen') : null;
      return h('div', { class: 'comment' }, h('b', {}, memberName(c.member), mine ? ' (du)' : ''), ' ', h('span', {}, c.body), rm);
    };
    async function loadComments() {
      const r = await rpc('wb_comments', { p_token: token, p_id: p.id });
      list.replaceChildren(...(r.comments.length ? r.comments.map(commentRow) : [h('p', { class: 'empty' }, 'Noch keine Kommentare.')]));
    }
    async function sendComment(e) {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      send.disabled = true;
      try { await rpc('wb_comment', { p_token: token, p_id: p.id, p_text: text }); input.value = ''; await loadComments(); }
      catch (err) { fail(err); }
      finally { send.disabled = false; }
    }
    const box = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto' },
      img,
      h('p', {}, h('b', {}, memberName(p.member)), ' · ', challenge(p.week).title, p.caption ? ` · ${p.caption}` : ''),
      h('section', { class: 'comments-box', 'aria-label': 'Kommentare' }, list,
        h('form', { class: 'comment-form', onsubmit: sendComment }, input, send)),
      h('div', { class: 'row' }, save, del, h('button', { class: 'btn light', type: 'button', onclick: closeViewer }, 'Schließen')));
    document.body.append(box);
    loadComments().catch(fail);
    try {
      const r = await rpc('wb_images', { p_token: token, p_ids: [p.id], p_full: true });
      if (r.images[p.id]) { img.src = 'data:image/jpeg;base64,' + r.images[p.id]; if (save) save.disabled = false; }
    } catch (e) { fail(e); }
  }

  // Volles Bild ins eigene Fotoalbum (Teilen-Menü) oder als Download
  async function savePhoto(src, p) {
    const bytes = Uint8Array.from(atob(src.split(',')[1]), x => x.charCodeAt(0));
    const file = new File([bytes], `Wochenbild ${challenge(p.week).title.replace(/[\\/:*?"<>|]/g, ' ')}.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = h('a', { href: URL.createObjectURL(file), download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------- Push-Knopf (push.js) ----------
  // Schwebt nicht über Fotos und Leiste, sondern steht bei „Erfolge“ unter dem Konto.
  let pushBtn = null;
  function parkPush() {
    const b = document.querySelector('[data-push-knopf]');
    if (b) pushBtn = b;
    if (!pushBtn) return;
    if (!pushBtn.isConnected && !pushBtn.parentElement) { pushBtn = null; return; }  // von push.js entfernt
    const slot = document.getElementById('push-slot');
    if (slot && pushBtn.parentElement !== slot) slot.append(pushBtn);
  }
  new MutationObserver(parkPush).observe(document.body, { childList: true, subtree: true });

  // ---------- Start ----------
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeViewer(); });

  const typing = () => document.activeElement && document.activeElement.tagName === 'INPUT';
  const refresh = () => { if (token && state && !document.hidden && !draft && !typing()) load().catch(() => {}); };
  setInterval(refresh, 30000);
  document.addEventListener('visibilitychange', refresh);
  setInterval(() => {
    const el = document.getElementById('countdown');
    if (!el || !state) return;
    const left = Date.parse(state.deadline) - serverNow();
    el.textContent = WB.remaining(left);
    if (left <= 0) load().catch(() => {});
  }, 15000);

  async function start() {
    if (!API) {
      $app.replaceChildren(h('p', { class: 'loading' }, 'Wochenbild ist noch nicht mit seinem Speicher verbunden. Bald geht es los.'));
      return;
    }
    if (!token) return renderGate('join');
    try { await load(true); }
    catch (e) {
      if (e.message === 'session') return;
      $app.replaceChildren(h('div', { class: 'loading' }, h('p', {}, ERRORS.network),
        h('button', { class: 'btn primary', type: 'button', onclick: start }, 'Noch einmal')));
    }
  }

  // Automatische Aktualisierung: beim Öffnen nach einer neuen Version suchen; wird sie übernommen, einmal neu laden.
  if ('serviceWorker' in navigator && !LOCAL) {
    // Beim ersten Öffnen aus Jarvis steuert dessen Service Worker die Seite, das ist kein Update dieser App
    const steuert = navigator.serviceWorker.controller;
    const hadController = !!steuert && steuert.scriptURL === new URL('sw.js', document.baseURI).href;
    let reloaded = false;
    // Nicht mitten in Kamera, Entwurf oder Eingabe, sonst ist das Foto weg
    const neuLaden = () => { if (draft || cam || camStartet || typing() || document.querySelector('.viewer')) setTimeout(neuLaden, 1000); else location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; neuLaden(); }
    });
    navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => {});
  }
  start();
})();
