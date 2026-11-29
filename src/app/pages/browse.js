// Category page: thumbnail grid ⇄ dense list of assets, with filter / sort / size, or a plug-in collection.
import { h, formatBytes, formatTime, disposer } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { createSegmented, emptyState, errorState, skeleton } from '../../ui/controls.js';
import { createVirtualGrid } from '../../ui/vgrid.js';
import { fuzzy, highlight } from '../../ui/fuzzy.js';
import { categoryById } from '../categories.js';
import { routes } from '../router.js';
import { glyphTile, thumbCanvas, assetTitle, assetSubtitle, assetIcon } from '../cards.js';
import { createViewContext } from '../context.js';

export const SORTS = {
  name: { label: 'Name', fn: (a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }) },
  size: { label: 'Size', fn: (a, b) => b.size - a.size },
  type: { label: 'Type', fn: (a, b) => a.ext.localeCompare(b.ext) || a.path.localeCompare(b.path) },
  lba: { label: 'Disc order', fn: (a, b) => (a.lba ?? 0) - (b.lba ?? 0) },
};

/** Sorted + filtered asset list for a category (also used by the detail page for prev/next). */
export function categoryList(app, cat, { q = '', sort } = {}) {
  sort = sort || app.settings.get(`browse.sort.${cat}`, cat === 'music' ? 'lba' : 'name');
  let list = app.disc.byCategory(cat).slice().sort((SORTS[sort] || SORTS.name).fn);
  if (cat === 'music') list.sort((a, b) => (a.source === 'cdda' ? 0 : 1) - (b.source === 'cdda' ? 0 : 1));
  if (q) list = list.map((a) => ({ a, m: fuzzy(q, `${assetTitle(a)} ${a.path}`) })).filter((x) => x.m).sort((x, y) => y.m.score - x.m.score).map((x) => x.a);
  return list;
}

/**
 * Generic asset browser used by category pages and the All-Files tree.
 * opts: { items, contextParam, emptyText, toolbarLead: Node, persistKey, q, onFilter(q) }
 */
export function assetBrowser(host, app, opts) {
  const { settings, registry, ctx } = app;
  const dispose = disposer();
  const layoutKey = 'browse.layout', sizeKey = 'browse.size';
  let layout = settings.get(layoutKey, 'grid');
  let size = settings.get(sizeKey, 168);
  let items = opts.items;
  let q = opts.q || '';
  let view = items;

  const filter = h('input.input.browse-filter', { type: 'search', placeholder: 'Filter…', value: q, 'aria-label': 'Filter items', spellcheck: false });
  const countEl = h('span.browse-count.mono');
  const sortSel = opts.sortable === false ? null : h('select.select', { 'aria-label': 'Sort by', on: { change: () => { settings.set(`browse.sort.${opts.persistKey}`, sortSel.value); opts.onSort?.(sortSel.value); } } },
    Object.entries(SORTS).map(([k, s]) => h('option', { value: k, selected: k === (opts.sort || 'name') }, s.label)));
  const layoutSeg = createSegmented({
    items: [{ value: 'grid', icon: 'grid', title: 'Grid' }, { value: 'list', icon: 'list', title: 'List' }], value: layout, ariaLabel: 'Layout',
    onChange: (v) => { layout = v; settings.set(layoutKey, v); applyLayout(); },
  });
  const sizeRange = h('input.size-range', { type: 'range', min: '96', max: '320', step: '8', value: String(size), 'aria-label': 'Thumbnail size', attrs: { 'data-tip': 'Thumbnail size' } });
  sizeRange.addEventListener('input', () => { size = Number(sizeRange.value); settings.set(sizeKey, size); grid.setLayout({ itemWidth: size, itemHeight: (w) => Math.round(w * 0.75) + 52 }); });
  const toolbar = h('div.browse-toolbar', opts.toolbarLead || null, h('div.spacer'),
    h('label.filter-wrap', icon('search', 14), filter), countEl, sortSel, h('span.size-wrap', icon('image', 12), sizeRange), layoutSeg.el);
  const listHeader = h('div.list-head', { 'aria-hidden': 'true' }, h('span'), h('span', 'Name'), h('span', 'Folder'), h('span', 'Type'), h('span.r', 'Size'), h('span.r', 'LBA'));
  const body = h('div.browse-body');
  host.append(toolbar, body);

  const grid = createVirtualGrid(body, {
    count: view.length, layout, itemWidth: size, itemHeight: (w) => Math.round(w * 0.75) + 52, rowHeight: 34, gap: 14, padding: 20,
    header: listHeader, ariaLabel: opts.ariaLabel || 'Assets',
    renderItem: (i, el) => (layout === 'grid' ? renderCard(view[i], el, i) : renderRow(view[i], el)),
    onActivate: (i) => app.router.navigate(routes.asset(view[i], { in: opts.contextParam })),
  });
  dispose.add(() => grid.dispose());

  function renderCard(a, el, i) {
    el.className = 'vgrid-item card';
    const thumb = h('div.card-thumb');
    const t = registry.thumbnail(a, ctx, { priority: i });
    if (t) {
      thumb.append(h('div.skel.skel-fill'));
      t.then((bmp) => {
        if (Number(el.dataset.index) !== i || view[i] !== a) return;
        thumb.replaceChildren(bmp ? thumbCanvas(bmp) : glyphTile(a));
      });
    } else thumb.append(glyphTile(a));
    const title = assetTitle(a);
    el.replaceChildren(thumb,
      h('div.card-meta',
        h('div.card-title', { title: a.path }, q ? highlight(title, fuzzy(q, title)?.indices) : title),
        h('div.card-sub', assetSubtitle(a))));
    el.setAttribute('aria-label', `${title}, ${assetSubtitle(a)}`);
  }
  function renderRow(a, el) {
    el.className = 'vgrid-item row';
    const title = assetTitle(a);
    el.replaceChildren(
      h('span.row-icon', icon(assetIcon(a), 14)),
      h('span.row-name', q ? highlight(title, fuzzy(q, title)?.indices) : title),
      h('span.row-dir.dim', a.source === 'iso' ? a.dir || '/' : a.source === 'cdda' ? 'CD audio' : 'docs'),
      h('span.row-type.dim', a.source === 'cdda' ? formatTime(a.duration) : a.label.split(/[,(]/)[0]),
      h('span.row-size.mono.r', formatBytes(a.size)),
      h('span.row-lba.mono.r.dim', a.lba != null ? String(a.lba) : ''));
    el.setAttribute('aria-label', `${title}, ${formatBytes(a.size)}`);
  }
  function applyLayout() {
    host.dataset.layout = layout;
    grid.setLayout({ layout });
  }
  function applyFilter() {
    view = q ? items.map((a) => ({ a, m: fuzzy(q, `${assetTitle(a)} ${a.path}`) })).filter((x) => x.m).sort((x, y) => y.m.score - x.m.score).map((x) => x.a) : items;
    countEl.textContent = q ? `${view.length} / ${items.length}` : `${items.length}`;
    grid.setCount(view.length);
    grid.scroller.scrollTop = 0;
    empty.hidden = view.length > 0;
  }
  const empty = h('div.browse-empty', emptyState({ icon: 'search', title: 'No matches', body: `Nothing here matches “${q}”.`, compact: true }));
  body.append(empty);
  let ft = 0;
  filter.addEventListener('input', () => { clearTimeout(ft); ft = setTimeout(() => { q = filter.value.trim(); opts.onFilter?.(q); applyFilter(); }, 60); });
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); grid.scroller.focus(); if (grid.selected < 0) grid.select(0); else if (e.key === 'Enter') app.router.navigate(routes.asset(view[grid.selected], { in: opts.contextParam })); }
    if (e.key === 'Escape') { if (filter.value) { filter.value = ''; q = ''; opts.onFilter?.(''); applyFilter(); } else filter.blur(); e.stopPropagation(); }
  });
  applyLayout(); applyFilter();
  if (opts.focusId) { const i = view.findIndex((a) => a.id === opts.focusId); if (i >= 0) requestAnimationFrame(() => { grid.select(i, { fire: false }); grid.scrollToIndex(i, 'center'); }); }
  return { dispose, grid, setItems(next) { items = next; applyFilter(); } };
}

export function renderBrowse(page, app, route) {
  const cat = categoryById[route.cat];
  const dispose = disposer();
  const collection = app.registry.collectionFor(cat.id);
  const mode = route.params.view === 'files' || !collection ? 'files' : 'collection';
  app.setCrumbs([{ label: 'Overview', href: '#/' }, { label: cat.title }]);
  page.classList.add('browse');

  const items = categoryList(app, cat.id);
  const head = h('div.page-head',
    h('div.page-title', h('span.page-icon', icon(cat.icon, 18)), h('h1', cat.title), cat.badge ? h('span.rail-badge', cat.badge) : null),
    h('p.page-blurb', cat.blurb || ''));
  if (collection && items.length) {
    const seg = createSegmented({
      items: [{ value: 'collection', label: collection.title || 'Collection' }, { value: 'files', label: `Files (${items.length})` }], value: mode, ariaLabel: 'View',
      onChange: (v) => app.router.navigate(routes.category(cat.id, v === 'files' ? { view: 'files' } : {})),
    });
    head.querySelector('.page-title').append(h('div.spacer'), seg.el);
  }
  page.append(head);
  const host = h('div.browse-host');
  page.append(host);

  if (mode === 'files') {
    if (!items.length) {
      // A game folder has neither the CD-only extras nor (for Music) the CD audio; say where they are.
      const folderGap = app.disc.kind === 'folder' && cat.id === 'extras';
      host.append(emptyState({
        icon: cat.icon, title: folderGap ? 'Only on the CD' : 'Nothing in this category',
        body: folderGap ? 'The manual, GameGuru and the bundled installers are on the CD but not in a game folder. Open the CD image to see them.' : 'No files here were assigned to this category.',
        actions: folderGap ? h('a.btn.btn-subtle.btn-md', { href: `?src=pick${location.hash}` }, 'Change game data…') : null,
      }));
      return dispose;
    }
    const b = assetBrowser(host, app, {
      items, contextParam: cat.id, persistKey: cat.id, q: route.params.q || '', sort: app.settings.get(`browse.sort.${cat.id}`, cat.id === 'music' ? 'lba' : 'name'),
      onFilter: (q) => app.router.setParams({ q }), onSort: () => b.setItems(categoryList(app, cat.id)), focusId: route.params.focus, ariaLabel: cat.title,
    });
    dispose.add(b.dispose);
    return dispose;
  }

  // ---- plug-in collection
  const vctx = createViewContext(app.ctx, {});
  dispose.add(vctx.dispose);
  const focus = route.params.focus;
  if (typeof collection.render === 'function') {
    Promise.resolve().then(() => collection.render(host, vctx)).then((d) => {
      if (vctx.disposed) { if (typeof d === 'function') d(); return; }
      if (typeof d === 'function') dispose.add(d);
      if (focus) focusCard(host, focus, cat.id, vctx);
    }).catch((e) => { console.error(e); host.replaceChildren(errorState(e, { title: `${collection.title} failed` })); });
    return dispose;
  }
  host.append(skeleton({ kind: 'grid', count: 12 }));
  Promise.resolve().then(() => collection.items(vctx)).then((list) => {
    if (vctx.disposed) return;
    host.replaceChildren();
    const body = h('div.browse-body.collection-body');
    const tcache = new Map();
    host.append(body);
    const g = createVirtualGrid(body, {
      count: list.length, itemWidth: app.settings.get('browse.size', 168) + 40, itemHeight: (w) => Math.round(w * 0.75) + 56, gap: 16, padding: 20,
      ariaLabel: collection.title,
      renderItem: (i, el) => {
        const it = list[i];
        el.className = 'vgrid-item card';
        const thumb = h('div.card-thumb', h('div.skel.skel-fill'));
        if (it.thumbnail) {
          if (!tcache.has(it.key)) tcache.set(it.key, app.itemScheduler.schedule(() => it.thumbnail(vctx), { key: `col:${collection.id}:${it.key}`, priority: i }));
          tcache.get(it.key)
            .then((bmp) => { if (Number(el.dataset.index) === i) thumb.replaceChildren(bmp ? thumbCanvas(bmp) : h('div.glyph', icon(cat.icon, 22))); })
            .catch(() => thumb.replaceChildren(h('div.glyph', icon(cat.icon, 22))));
        } else thumb.replaceChildren(h('div.glyph', icon(cat.icon, 22)));
        el.replaceChildren(thumb, h('div.card-meta', h('div.card-title', it.title), it.subtitle ? h('div.card-sub', it.subtitle) : null));
      },
      onActivate: (i) => app.router.navigate(routes.item(cat.id, list[i].key)),
    });
    dispose.add(() => g.dispose());
    const fi = focus ? list.findIndex((x) => x.key === focus) : -1;
    if (fi >= 0) requestAnimationFrame(() => { g.select(fi, { fire: false }); g.scrollToIndex(fi, 'center'); });
  }).catch((e) => { console.error(e); host.replaceChildren(errorState(e, { title: `${collection.title} failed to load` })); });
  return dispose;
}

/**
 * Back from a detail page (?focus=<asset id | item key>): focus the card that links to it in a plug-in
 * rendered collection page. Cards are found by href (asset or item route); plug-ins that already
 * focused the right element themselves are left alone. Waits briefly for lazily built cards.
 */
function focusCard(host, focus, catId, ctx) {
  const assetHref = routes.asset(focus), itemHref = routes.item(catId, focus);
  const matches = (a) => { const href = a.getAttribute('href') || ''; const base = href.split('?')[0]; return base === assetHref || base === itemHref; };
  let tries = 0;
  const attempt = () => {
    if (ctx.disposed || !host.isConnected) return;
    const active = document.activeElement;
    if (active && host.contains(active) && (active.matches?.('a[href]') ? matches(active) : active.dataset?.id === focus)) return;
    const el = [...host.querySelectorAll('a[href]')].find(matches);
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center' }); return; }
    if (++tries < 20) setTimeout(attempt, 100);
  };
  requestAnimationFrame(() => requestAnimationFrame(attempt));
}
