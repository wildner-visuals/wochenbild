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
      throw new Error('network');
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

  const challenge = week => window.CHALLENGES[week % window.CHALLENGES.length];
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
    const colors = ['#ff5d5d', '#ffd24a', '#52e0a0', '#6e9bff', '#ff79b8', '#fff'];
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
    document.body.className = 'c0';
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
      const small = scaled(img, 900, 0.55);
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
  async function load(force) {
    const next = await rpc('wb_state', { p_token: token });
    clockOffset = Date.parse(next.now) - Date.now();
    if (draft && state && next.week !== state.week) draft = null;
    state = next;
    const fingerprint = JSON.stringify([state.week, state.members, state.photos]);
    if (force || fingerprint !== rendered) {
      rendered = fingerprint;
      render();
    }
    if (state.full) warnVolume();
    shrinkOld().catch(() => {});   // läuft leise nebenher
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

  // ---------- Fotos vorbereiten (verkleinern entfernt auch Standortdaten) ----------
  function scaled(img, max, quality) {
    const f = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * f));
    c.height = Math.max(1, Math.round(img.naturalHeight * f));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality).split(',')[1];
  }

  async function prepare(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      let size = 1600, q = 0.82, image = scaled(img, size, q);
      while (image.length > 1200000) { size -= 200; q -= 0.05; image = scaled(img, size, q); }
      let t = 640, thumb = scaled(img, t, 0.72);
      while (thumb.length > 190000) { t -= 80; thumb = scaled(img, t, 0.7); }
      return { image, thumb };
    } finally { URL.revokeObjectURL(url); }
  }

  async function pick(ev) {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    try {
      draft = { ...(await prepare(file)), week: state.week, caption: '' };
      render();
      document.querySelector('.draft').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch { toast('Diese Datei konnte nicht als Foto gelesen werden.'); }
  }

  async function submit(button) {
    button.disabled = true;
    button.textContent = 'Wird hochgeladen …';
    try {
      const r = await rpc('wb_upload', { p_token: token, p_week: draft.week, p_image: draft.image,
        p_thumb: draft.thumb, p_caption: draft.caption });
      thumbs.set(r.id, draft.thumb);
      draft = null;
      await load(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      celebrate();
      toast('Aufgabe gecheckt!');
    } catch (e) {
      fail(e);
      if (e.message === 'week_over') { draft = null; load(true).catch(fail); return; }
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
          'aria-label': 'Herz geben',
          // Sofort umschalten (mit kleinem Hüpfer), dann mit dem Server abgleichen
          onclick: e => {
            const b = e.currentTarget; if (b.disabled) return;
            p.hearted = !p.hearted; p.hearts += p.hearted ? 1 : -1;
            b.className = 'heart pop' + (p.hearted ? ' on' : ''); b.setAttribute('aria-pressed', String(p.hearted));
            b.textContent = (p.hearted ? '♥ ' : '♡ ') + p.hearts; b.disabled = true;
            if (p.hearted && navigator.vibrate) navigator.vibrate(10);
            rpc('wb_heart', { p_token: token, p_id: p.id }).then(() => load()).catch(err => { fail(err); load().catch(() => {}); })
              .finally(() => { b.disabled = false; });
          } },
          (p.hearted ? '♥ ' : '♡ ') + p.hearts),
        p.caption ? h('span', { class: 'note' }, p.caption) : null));
  }

  function fileButton(label, cls, capture) {
    return h('label', { class: 'btn ' + cls }, label,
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
        h('img', { src: 'data:image/jpeg;base64,' + draft.image, alt: 'Vorschau deines Fotos' }),
        caption,
        h('button', { class: 'primary', type: 'button', onclick: e => submit(e.target) }, 'Foto einreichen'),
        h('button', { class: 'link', type: 'button', onclick: () => { draft = null; render(); } }, 'Verwerfen'));
    } else if (mine) {
      action = h('div', { class: 'checked' },
        h('p', { class: 'stamp' }, '✓ Aufgabe gecheckt'),
        h('p', {}, 'Lieber ein anderes Foto? Bis Sonntag kannst du es austauschen.'),
        h('div', { class: 'row' }, fileButton('Neu aufnehmen', 'ghost', true), fileButton('Aus Galerie', 'ghost', false)));
    } else {
      action = h('div', { class: 'shoot' },
        h('label', { class: 'shot', style: 'grid-column:2' }, h('i'), 'Foto aufnehmen',
          h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'file', onchange: pick })),
        h('label', { class: 'side' }, h('i', {}, icon('galerie')), 'Aus Galerie',
          h('input', { type: 'file', accept: 'image/*', class: 'file', onchange: pick })));
    }

    const s = WB.streaks(weeksOf(state.me), w);
    const today = Math.min(6, Math.max(0, Math.floor(7 - (Date.parse(state.deadline) - serverNow()) / 86400000)));
    const count = state.members.filter(m => done.has(m.id)).length;
    return [
      h('header', { class: 'challenge viewfinder' },
        h('p', { class: 'meta' }, h('span', {}, WB.weekRange(state.first_week, w)), h('span', {}, c.category)),
        h('h1', {}, c.title),
        h('p', { class: 'hint' }, c.hint),
        h('ol', { class: 'days', 'aria-label': 'Wochentage' }, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d, i) =>
          h('li', { class: i < today ? 'past' : i === today ? 'today' : null }, d))),
        h('p', { class: 'meta' },
          h('span', { id: 'countdown' }, WB.remaining(Date.parse(state.deadline) - serverNow())),
          h('span', {}, s.current ? `Serie: ${s.current} ${s.current === 1 ? 'Woche' : 'Wochen'}` : 'Starte deine Serie'))),
      action,
      h('div', { class: 'progressline' }, h('h2', {}, 'Abzüge dieser Woche'),
        h('span', {}, `${count} von ${state.members.length} gecheckt`)),
      h('ul', { class: 'crew', 'aria-label': 'Wer hat die Aufgabe gelöst' },
        state.members.map(m => h('li', { class: done.has(m.id) ? 'done' : '' },
          avatar(m.name), m.name, done.has(m.id) ? ' ✓' : null))),
      photos.length ? h('div', { class: 'grid' }, photos.map(card))
        : h('p', { class: 'empty' }, 'Noch ist der Film leer. Mach den Anfang.')
    ];
  }

  function viewAlbum() {
    const weeks = [];
    for (let w = state.week - 1; w >= 0; w--) weeks.push(w);
    const withPhotos = weeks.filter(w => state.photos.some(p => p.week === w));
    return [
      h('h1', { class: 'page' }, 'Album'),
      withPhotos.length ? withPhotos.map(w => h('section', { class: 'album-week' },
        h('h2', {}, challenge(w).title, h('small', {}, WB.weekRange(state.first_week, w)),
          h('small', { class: 'anzahl' }, (n => `${n} ${n === 1 ? 'Foto' : 'Fotos'}`)(state.photos.filter(p => p.week === w).length))),
        h('div', { class: 'grid' }, state.photos.filter(p => p.week === w).map(card))))
        : h('p', { class: 'empty' }, 'Hier landen die Fotos vergangener Wochen. Ab Montag ist die erste Seite gefüllt.')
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
        h('button', { class: 'btn ghost', type: 'button', onclick: shareLink }, 'Link zum Einladen kopieren'),
        h('button', { class: 'link', type: 'button', onclick: async () => {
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
      h('div', { class: 'row' }, del, h('button', { class: 'btn light', type: 'button', onclick: closeViewer }, 'Schließen')));
    document.body.append(box);
    loadComments().catch(fail);
    try {
      const r = await rpc('wb_images', { p_token: token, p_ids: [p.id], p_full: true });
      if (r.images[p.id]) img.src = 'data:image/jpeg;base64,' + r.images[p.id];
    } catch (e) { fail(e); }
  }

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
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => {});
  }
  start();
})();
