// Application shell: layout, left rail, top bar, page routing, global shortcuts.
import { h, replace, formatBytes, formatInt } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { button, installTooltips, toast } from '../ui/controls.js';
import { CATEGORIES, categoryById } from './categories.js';
import { netStats } from './source.js';
import { renderOverview } from './pages/overview.js';
import { renderBrowse } from './pages/browse.js';
import { renderDetail } from './pages/detail.js';
import { renderFiles } from './pages/files.js';
import { mountPlayer } from './player.js';
import { openPalette } from './palette.js';
import { openShortcuts } from './shortcuts.js';
import { isMac } from './keys.js';
import { routes } from './router.js';

export function mountShell(root, app) {
  const { disc, router, settings, keys } = app;
  installTooltips();

  // ---------- theme
  const applyTheme = () => {
    const t = settings.get('theme', 'dark');
    document.documentElement.dataset.theme = t;
    themeBtn?.setIcon(t === 'dark' ? 'sun' : 'moon');
  };

  // ---------- counts
  const counts = {};
  for (const a of disc.assets) counts[a.category] = (counts[a.category] || 0) + 1;
  const isoCount = disc.assets.filter((a) => a.source === 'iso').length;
  counts.files = isoCount;

  // ---------- top bar
  const crumbs = h('nav.crumbs', { 'aria-label': 'Breadcrumb' });
  const meterTip = disc.kind === 'cd'
    ? (disc.local ? `Bytes read from ${disc.label} (a local file) this session` : `Bytes read from ${disc.label} via HTTP Range requests this session`)
    : (disc.local ? 'Bytes read from the chosen game folder this session' : 'Bytes fetched from the game folder (whole files) this session');
  const net = h('div.netmeter.mono', { attrs: { 'data-tip': meterTip } });
  const updateNet = () => { net.replaceChildren(h('span.net-dot', { class: netStats.inflight ? 'busy' : '' }), `${formatBytes(netStats.bytes)}`, h('span.dim', ` · ${formatInt(netStats.requests)} req`)); };
  netStats.on('change', (() => { let t = 0; return () => { if (!t) t = setTimeout(() => { t = 0; updateNet(); }, 150); }; })());
  updateNet();
  const searchBtn = h('button.searchbtn', { type: 'button', on: { click: () => openPalette(app) }, attrs: { 'aria-label': 'Search assets and commands' } },
    icon('search', 15), h('span.searchbtn-label', 'Search assets & commands'), h('span.kbds', h('kbd', isMac ? '⌘' : 'Ctrl'), h('kbd', 'K')));
  const railBtn = button({ icon: 'list', title: 'Toggle sidebar', cls: 'rail-toggle', onClick: () => root.classList.toggle('rail-open') });
  const themeBtn = button({ icon: 'sun', title: 'Toggle light / dark theme', onClick: () => { settings.set('theme', settings.get('theme', 'dark') === 'dark' ? 'light' : 'dark'); applyTheme(); } });
  const topbar = h('header.topbar',
    railBtn,
    h('a.brand', { href: '#/', 'aria-label': 'Nitro Racers asset workbench — overview' },
      h('span.brand-mark', h('span', 'NITRO'), h('span', 'RACERS')),
      h('span.brand-sub', 'Asset Workbench')),
    crumbs, h('div.spacer'), searchBtn, net, themeBtn,
    button({ icon: 'keyboard', title: 'Keyboard shortcuts', kbd: '?', onClick: () => openShortcuts(app) }));

  // ---------- rail
  const railItems = new Map();
  const rail = h('nav.rail', { 'aria-label': 'Categories' },
    h('ul.rail-list', { role: 'list' }, CATEGORIES.map((c) => {
      const li = h('li', c.id === 'files' || c.id === 'extras' ? { class: 'rail-gap' } : null,
        h('a.rail-item', { href: c.id === 'overview' ? '#/' : c.id === 'files' ? '#/tree/' : `#/c/${c.id}`, dataset: { cat: c.id }, attrs: { 'data-kbd': c.key ? c.key.toUpperCase() : null } },
          icon(c.icon, 16), h('span.rail-label', c.title),
          c.badge ? h('span.rail-badge', c.badge) : null,
          counts[c.id] ? h('span.rail-count', formatInt(counts[c.id])) : null));
      railItems.set(c.id, li.firstChild);
      return li;
    })),
    h('div.rail-foot',
      h('div.rail-disc', icon(disc.kind === 'cd' ? 'disc' : 'folder', 14), h('span', `${disc.volume.id || 'CD'} · ${formatBytes(disc.size)}`)),
      h('div.rail-disc.dim', disc.kind === 'cd' ? `${isoCount} files · ${disc.audioTracks.length} audio tracks` : `${isoCount} files · folder, no CD audio`),
      // Reloads onto the chooser: a page cannot keep access to local files, and a fresh start drops every cache.
      h('a.rail-src', { href: '#', attrs: { 'data-tip': 'Read the game from another CD image or folder' }, on: { click: (e) => { e.preventDefault(); const u = new URL(location.href); u.searchParams.set('src', 'pick'); location.assign(u); } } }, 'Change game data…')));
  rail.addEventListener('click', (e) => { if (e.target.closest('a')) root.classList.remove('rail-open'); });

  const outlet = h('main.outlet', { id: 'main', tabindex: '-1' });
  const playerHost = h('footer.player-host');
  const scrim = h('div.scrim', { on: { click: () => root.classList.remove('rail-open') } });
  replace(root, h('a.skip', { href: '#main', on: { click: (e) => { e.preventDefault(); outlet.focus(); } } }, 'Skip to content'), topbar, rail, scrim, outlet, playerHost);
  root.classList.add('app');
  applyTheme();

  mountPlayer(playerHost, app);

  // ---------- breadcrumbs
  function setCrumbs(list) {
    crumbs.replaceChildren(...list.flatMap((c, i) => [
      i ? h('span.crumb-sep', { 'aria-hidden': 'true' }, '/') : null,
      c.href && i < list.length - 1 ? h('a.crumb', { href: c.href }, c.label) : h('span.crumb.current', { 'aria-current': i === list.length - 1 ? 'page' : null }, c.label),
    ]));
  }
  app.setCrumbs = setCrumbs;

  // ---------- "back to list" memory
  // The last list page the user saw per category (collection or Files grid, with its filter), so the
  // detail page's Back link / Esc return exactly there, focused on the asset or item they came from.
  const lastList = new Map();
  /** href of the list an asset / item of category `catId` returns to, focused on `focus`. */
  app.listHref = (catId, focus, { q } = {}) => {
    const last = lastList.get(catId);
    const hasFiles = disc.byCategory(catId).length > 0;
    let params;
    if (last) params = { ...last };
    else if (q && hasFiles) params = { view: app.registry.collectionFor(catId) ? 'files' : undefined, q };
    else params = {};
    return routes.category(catId, { ...params, focus });
  };

  // ---------- routing
  let disposePage = null, pageKind = null;
  function render(route, prev) {
    if (prev?.page === 'category') { const { focus, ...rest } = prev.params; void focus; lastList.set(prev.cat, rest); }
    // Same detail page with only params changed (tab switch) is handled inside the page.
    if (disposePage?.update && disposePage.update(route, prev)) return;
    try { disposePage?.(); } catch (e) { console.error(e); }
    disposePage = null;
    outlet.replaceChildren();
    const cat = route.page === 'overview' ? 'overview' : route.page === 'files' ? 'files'
      : route.page === 'category' || route.page === 'item' ? route.cat
      : route.page === 'asset' ? (route.params.in && categoryById[route.params.in] ? route.params.in : route.params.in === 'tree' ? 'files' : categoryById[disc.get(route.id)?.category] ? disc.get(route.id).category : 'files') : null;
    for (const [id, a] of railItems) { a.classList.toggle('active', id === cat); if (id === cat) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    const page = h('div.page');
    outlet.append(page);
    try {
      if (route.page === 'overview') disposePage = renderOverview(page, app);
      else if (route.page === 'category') disposePage = categoryById[route.cat] && !categoryById[route.cat].special ? renderBrowse(page, app, route) : notFound(page);
      else if (route.page === 'item') disposePage = renderDetail(page, app, route);
      else if (route.page === 'asset') disposePage = renderDetail(page, app, route);
      else if (route.page === 'files') disposePage = renderFiles(page, app, route);
      else disposePage = notFound(page);
    } catch (e) {
      console.error(e);
      page.append(app.ctx.ui.errorState(e, { title: 'This page failed to render' }));
    }
    if (pageKind !== route.page || route.page !== 'asset') outlet.scrollTop = 0;
    pageKind = route.page;
  }
  function notFound(page) {
    page.append(app.ctx.ui.emptyState({ icon: 'alert', title: 'Nothing here', body: 'That link does not point to anything on this disc.', actions: [h('a.btn.btn-subtle.btn-md', { href: '#/' }, 'Go to overview')] }));
    setCrumbs([{ label: 'Not found' }]);
    return null;
  }
  router.on(render);
  render(router.current);

  // ---------- global keys
  keys.bind('mod+k', () => openPalette(app), { desc: 'Search assets & commands', group: 'General', allowInInput: true });
  keys.bind('/', () => { const f = document.querySelector('.browse-filter, .page input[type=search], .page input[placeholder^="Filter"]'); if (f) { f.focus(); f.select(); } else openPalette(app); }, { desc: 'Filter current list', group: 'General' });
  keys.bind('?', () => openShortcuts(app), { desc: 'Keyboard shortcuts', group: 'General' });
  keys.bind('t', () => themeBtn.click(), { desc: 'Toggle theme', group: 'General' });
  for (const c of CATEGORIES) {
    if (!c.key) continue;
    keys.bind(c.key, () => router.navigate(c.id === 'overview' ? '#/' : c.id === 'files' ? '#/tree/' : `#/c/${c.id}`), { desc: `Go to ${c.title}`, group: 'Navigate' });
  }
  keys.bind('m', () => app.audio.music.toggle(), { desc: 'Play / pause CD music', group: 'Music' });
  keys.bind('.', () => app.audio.music.step(1), { desc: 'Next CD track', group: 'Music' });
  keys.bind(',', () => app.audio.music.step(-1), { desc: 'Previous CD track', group: 'Music' });

  if (app.registry.errors.length) {
    toast(`${app.registry.errors.length} viewer plug-in(s) failed to load — see console`, { kind: 'error', timeout: 6000 });
  }
  return { render };
}
