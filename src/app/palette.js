// ⌘K command palette: fuzzy search over every asset, category and action.
import { h, formatBytes } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { fuzzy, highlight } from '../ui/fuzzy.js';
import { CATEGORIES } from './categories.js';
import { routes } from './router.js';
import { assetIcon, assetTitle } from './cards.js';
import { openShortcuts } from './shortcuts.js';

let openInstance = null;
let itemsCache = null; // plug-in collection items (race tracks, game pages, …), gathered once per session

/** Collection items as search rows: "Arizona" (Track 05) etc. Item pages that just redirect to an asset are skipped. */
function collectionItems(app) {
  if (!itemsCache) {
    itemsCache = Promise.all(app.registry.collections.filter((c) => c.renderItem && c.category !== 'pictures').map(async (c) => {
      const cat = CATEGORIES.find((x) => x.id === c.category);
      try {
        const items = await c.items(app.ctx);
        return items.map((it) => ({
          cat, key: it.key, title: it.title, subtitle: it.subtitle || cat?.title || '',
          // alias so "track05" / "tracks 5" find the composite track page
          alias: `${(cat?.title || c.category).replace(/s$/, '')}${it.key} ${it.title}`,
        }));
      } catch (e) { console.warn('[palette] items failed', c.id, e); return []; }
    })).then((x) => x.flat());
  }
  return itemsCache;
}

function commands(app) {
  const m = app.audio.music;
  const out = [
    ...CATEGORIES.map((c) => ({ title: `Go to ${c.title}`, icon: c.icon, group: 'Navigate', run: () => app.router.navigate(c.id === 'overview' ? '#/' : c.id === 'files' ? routes.files('') : routes.category(c.id)) })),
    { title: 'Play / pause CD music', icon: 'play', group: 'Music', kbd: 'M', run: () => m.toggle() },
    { title: 'Next CD track', icon: 'next', group: 'Music', run: () => m.step(1) },
    { title: 'Previous CD track', icon: 'prev', group: 'Music', run: () => m.step(-1) },
    ...m.tracks.map((t) => ({ title: `Play ${String(t.number).padStart(2, '0')} · ${t.title}`, icon: 'music', group: 'Music', run: () => m.play(t.number) })),
    { title: 'Toggle light / dark theme', icon: 'sun', group: 'View', kbd: 'T', run: () => document.querySelector('.topbar [data-tip^="Toggle light"]')?.click() },
    { title: 'Grid layout', icon: 'grid', group: 'View', run: () => { app.settings.set('browse.layout', 'grid'); app.refresh(); } },
    { title: 'List layout', icon: 'list', group: 'View', run: () => { app.settings.set('browse.layout', 'list'); app.refresh(); } },
    { title: 'Keyboard shortcuts', icon: 'keyboard', group: 'Help', kbd: '?', run: () => openShortcuts(app) },
    { title: 'Open README.TXT', icon: 'text', group: 'Help', run: () => app.router.navigate(routes.asset('README.TXT')) },
    { title: 'Open the game manual (DOCS/Nitro.pdf)', icon: 'pdf', group: 'Help', run: () => app.router.navigate(routes.asset('DOCS/Nitro.pdf')) },
  ];
  return out;
}

export function openPalette(app) {
  if (openInstance) { openInstance.input.focus(); return; }
  const prevFocus = document.activeElement;
  const input = h('input.pal-input', { type: 'text', placeholder: 'Search 700+ assets, tracks, docs and commands…', 'aria-label': 'Search', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-results', 'aria-autocomplete': 'list', spellcheck: false, autocomplete: 'off' });
  const results = h('div.pal-results', { id: 'pal-results', role: 'listbox' });
  const foot = h('div.pal-foot', h('span', h('kbd', '↑'), h('kbd', '↓'), ' navigate'), h('span', h('kbd', '↵'), ' open'), h('span', h('kbd', 'Esc'), ' close'));
  const box = h('div.modal.cmdk', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command palette' }, h('div.pal-search', icon('search', 16), input), results, foot);
  const scrim = h('div.modal-scrim', { on: { pointerdown: (e) => { if (e.target === scrim) close(); } } }, box);
  document.body.append(scrim);
  requestAnimationFrame(() => scrim.classList.add('in'));
  const cmds = commands(app);
  const assets = app.disc.assets;
  let rows = [], sel = 0, items = [];
  collectionItems(app).then((x) => { items = x; if (openInstance && input.value.trim()) render(); });

  function search(q) {
    if (!q) {
      const recent = (app.settings.get('recent', []) || []).map((id) => app.disc.get(id)).filter(Boolean).slice(0, 6);
      return [
        ...recent.map((a) => ({ kind: 'asset', a, title: assetTitle(a), group: 'Recent', m: null })),
        ...cmds.filter((c) => c.group === 'Navigate' || c.group === 'Help').map((c) => ({ kind: 'cmd', c, title: c.title, group: c.group, m: null })),
      ];
    }
    const out = [];
    for (const c of cmds) { const m = fuzzy(q, c.title); if (m) out.push({ kind: 'cmd', c, title: c.title, group: 'Commands', m, score: m.score - 30 }); }
    for (const it of items) {
      const m = fuzzy(q, it.alias), mt = fuzzy(q, it.title);
      const best = mt && (!m || mt.score >= m.score) ? mt : m;
      if (best) out.push({ kind: 'item', it, title: it.title, group: 'Pages', m: best === mt ? mt : null, score: best.score + 15 });
    }
    for (const a of assets) {
      const t = assetTitle(a);
      const m1 = fuzzy(q, t), m2 = a.source === 'iso' ? fuzzy(q, a.path) : null;
      const best = !m1 ? m2 : !m2 ? m1 : m1.score >= m2.score - 50 ? m1 : m2;
      if (best) out.push({ kind: 'asset', a, title: t, group: 'Assets', m: best === m1 ? m1 : null, pm: best === m2 ? m2 : null, score: best.score });
    }
    return out.sort((x, y) => y.score - x.score).slice(0, 60);
  }
  function render() {
    const q = input.value.trim();
    rows = search(q);
    sel = Math.min(sel, Math.max(0, rows.length - 1));
    let lastGroup = null;
    results.replaceChildren(...(rows.length ? rows.flatMap((r, i) => {
      const nodes = [];
      if (r.group !== lastGroup && (!q || r.group !== 'Assets' || lastGroup)) nodes.push(h('div.pal-group', r.group));
      lastGroup = r.group;
      const a = r.a;
      nodes.push(h('div.pal-row', { role: 'option', id: `pal-${i}`, 'aria-selected': String(i === sel), dataset: { i }, on: { pointermove: () => { if (sel !== i) { sel = i; mark(); } }, click: () => run(r) } },
        h('span.pal-ic', icon(r.kind === 'cmd' ? r.c.icon : r.kind === 'item' ? r.it.cat?.icon || 'layers' : assetIcon(a), 15)),
        h('span.pal-title', r.m ? highlight(r.title, r.m.indices) : r.title),
        r.kind === 'item' ? h('span.pal-path', r.it.subtitle) : null,
        r.kind === 'asset' ? h('span.pal-path.mono', r.pm ? highlight(a.path, r.pm.indices) : a.source === 'iso' ? a.path : a.source === 'cdda' ? `CD audio · ${a.name}` : a.path.replace('@docs/', 'docs/')) : null,
        r.kind === 'asset' && a.source === 'iso' ? h('span.pal-size.mono', formatBytes(a.size)) : r.c?.kbd ? h('kbd', r.c.kbd) : null));
      return nodes;
    }) : [h('div.pal-empty', `No results for “${q}”`)]));
    mark();
  }
  function mark() {
    for (const el of results.querySelectorAll('.pal-row')) el.setAttribute('aria-selected', String(Number(el.dataset.i) === sel));
    const cur = results.querySelector(`#pal-${sel}`);
    cur?.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', cur ? cur.id : '');
  }
  function run(r) {
    close(false);
    if (r.kind === 'cmd') r.c.run();
    else if (r.kind === 'item') app.router.navigate(routes.item(r.it.cat.id, r.it.key));
    else app.router.navigate(routes.asset(r.a));
  }
  function close(restore = true) {
    scrim.remove(); openInstance = null;
    if (restore) prevFocus?.focus?.();
  }
  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(rows.length - 1, sel + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[sel]) run(rows[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') e.preventDefault();
  });
  render();
  input.focus();
  openInstance = { input, close };
}
