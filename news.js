/* Neuigkeiten-Fenster nach einem Update. Bei jeder spürbaren Änderung NEWS_ID und NEWS ersetzen. */
(() => {
  'use strict';
  const NEWS_ID = '2026-12-22-hintergrund';
  const TITLE = 'Neu im Wochenbild';
  const NEWS = [
    ['Lebendiger Hintergrund:', 'Im Hintergrund schweben Unschärfekreise wie bei offener Blende.'],
    ['Foto sichern:', 'Tipp auf dein Foto und speichere es in voller Größe.'],
    ['Erinnern:', 'Hast du dein Foto schon, kannst du den anderen mit einem Tipp eine Erinnerung schicken. Du entscheidest, an wen.'],
    ['Sicherer:', 'Abmelden fragt erst nach.'],
  ];
  const KEY = 'wochenbild.news';   // je App eigen: alle Apps teilen sich dieselbe Adresse
  try { if (localStorage.getItem(KEY) === NEWS_ID) return; } catch (e) { return; }

  const el = (tag, style, text) => {
    const n = document.createElement(tag);
    if (style) n.style.cssText = style;
    if (text) n.textContent = text;
    return n;
  };
  const back = el('div', 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center');
  const card = el('div', 'box-sizing:border-box;width:100%;max-width:560px;max-height:85vh;overflow:auto;padding:22px 20px calc(20px + env(safe-area-inset-bottom));border-radius:24px 24px 0 0;background:var(--surface,#181b23);color:var(--fg,#f1f2f6);font:16px/1.45 var(--body);text-align:left');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', TITLE);
  const list = el('ul', 'margin:0 0 18px;padding-left:22px');
  NEWS.forEach(([head, text]) => {
    const li = el('li', 'margin-bottom:12px');
    li.append(el('b', '', head), ' ' + text);
    list.append(li);
  });
  const ok = el('button', 'display:block;width:100%;padding:15px;border:0;border-radius:999px;font:700 17px var(--body);cursor:pointer;background:var(--fg,#f1f2f6);color:var(--bg,#0d0f14)', 'Verstanden');
  ok.type = 'button';
  ok.addEventListener('click', () => { try { localStorage.setItem(KEY, NEWS_ID); } catch (e) {} back.remove(); });
  card.append(el('h2', 'margin:0 0 14px;font-size:19px;text-align:center', TITLE), list, ok);
  back.append(card);
  back.addEventListener('click', (e) => e.stopPropagation());
  document.body.append(back);
})();
