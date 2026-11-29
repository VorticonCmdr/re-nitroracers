// Detail view: viewer centre stage (+ alternates as tabs), a Raw/hex tab for every asset, a collapsible
// inspector, and prev/next within the collection the user came from. Also hosts plug-in collection items.
import { h, formatBytes, formatInt, formatTime, disposer, download, copyText, hex } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { button, createTabs, createSplit, createSegmented, emptyState, errorState, skeleton, toast } from '../../ui/controls.js';
import { renderInspector } from '../../ui/inspector.js';
import { createHexView } from '../../ui/hexview.js';
import { categoryById } from '../categories.js';
import { routes } from '../router.js';
import { createViewContext } from '../context.js';
import { categoryList } from './browse.js';
import { relatedAssets } from '../related.js';
import { docsMentioning } from '../docs.js';
import { assetTitle, assetIcon } from '../cards.js';

function contextList(app, asset, inParam, q) {
  if (inParam === 'tree') return app.disc.assets.filter((a) => a.source === 'iso' && a.dir === asset.dir).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const cat = categoryById[inParam] ? inParam : asset.category;
  if (!categoryById[cat]) return [asset];
  return categoryList(app, cat, { q });
}

/** Built-in Raw tab: hex of the bytes as stored on the CD, or after LZSS decompression. */
/** ?tab=raw&offset=&length=&bytes=raw|decoded -> { offset, length, initial } (offsets accept 0x…). */
function rawTarget(params) {
  const num = (v) => (v == null || v === '' ? NaN : Number(v));
  const offset = num(params.offset), length = num(params.length);
  if (!Number.isFinite(offset) || offset < 0) return {};
  return { offset, length: Number.isFinite(length) && length > 0 ? length : 1, ...(params.bytes ? { initial: params.bytes } : { initial: 'decoded' }) };
}

/**
 * Built-in Raw tab: hex of the bytes as stored on the CD, or after LZSS decompression.
 * `offset`/`length` (route: ?tab=raw&offset=&length=) scroll to and highlight a byte range; for
 * compressed files offsets refer to the decompressed bytes unless `initial: 'raw'` (?bytes=raw).
 */
export function renderRaw(host, asset, ctx, { initial = 'raw', offset, length = 1 } = {}) {
  const dispose = disposer();
  const wrap = h('div.raw');
  host.append(wrap);
  let hv = null;
  const show = async (which) => {
    try {
      const src = await ctx.data.sourceFor(asset, { decoded: which === 'decoded' });
      if (ctx.disposed) return;
      const target = offset != null && which === targetBytes && offset < src.size;
      const highlights = target ? [{ start: offset, end: Math.min(src.size, offset + length), color: 'var(--cyan)', label: 'linked range' }] : [];
      if (!hv) { hv = createHexView(wrap, { source: src, toolbarExtra: seg?.el, highlights }); dispose.add(() => hv.dispose()); } else { hv.setSource(src); hv.setHighlights(highlights); }
      if (target) { hv.goto(offset); hv.select(offset, Math.min(src.size, offset + length) - 1); }
      if (offset == null) ctx.settings.set('raw.view', which);
    } catch (e) { wrap.replaceChildren(errorState(e, { title: 'Could not read bytes' })); }
  };
  const targetBytes = asset.compressed ? initial : 'raw';
  const seg = asset.compressed ? createSegmented({
    items: [{ value: 'raw', label: 'On disc (LZSS)' }, { value: 'decoded', label: 'Decompressed' }], value: initial, ariaLabel: 'Bytes', onChange: show,
  }) : null;
  show(asset.compressed ? initial : 'raw');
  return dispose;
}

export function renderDetail(page, app, route) {
  const { disc, registry, settings } = app;
  const dispose = disposer();
  const isItem = route.page === 'item';
  const collection = isItem ? registry.collectionFor(route.cat) : null;
  const asset = isItem ? null : disc.get(route.id);
  const cat = isItem ? categoryById[route.cat] : categoryById[route.params.in] || categoryById[asset?.category];

  if ((!isItem && !asset) || (isItem && !collection)) {
    page.append(emptyState({ icon: 'alert', title: isItem ? 'No such collection' : 'Asset not found', body: isItem ? `No plug-in provides a collection for “${route.cat}”.` : `“${route.id}” is not on this disc.`, actions: [h('a.btn.btn-subtle.btn-md', { href: '#/' }, 'Go to overview')] }));
    app.setCrumbs([{ label: 'Overview', href: '#/' }, { label: 'Not found' }]);
    return null;
  }
  page.classList.add('detail');

  // ---------------- collection context for prev/next
  // Uncategorised files (NITRO.EXE, drivers…) live in the All Files tree: that is their list.
  const inParam = route.params.in || (isItem ? null : categoryById[asset.category] ? asset.category : 'tree');
  let list = [], idx = -1, itemMeta = null;
  // Back / Esc: the list the user came from (collection page or Files grid, remembered by the shell),
  // focused on this asset / item. Deep links fall back to the category's default page.
  const listHref = isItem ? app.listHref(route.cat, route.key)
    : inParam === 'tree' ? routes.files(asset.dir, { focus: asset.id })
    : categoryById[inParam || asset.category] ? app.listHref(inParam || asset.category, asset.id, { q: route.params.q })
      : routes.files(asset.dir, { focus: asset.id });
  const backLabel = inParam === 'tree' && !isItem ? (asset.dir ? asset.dir.split('/').pop() : 'All Files') : cat?.title || 'Back';
  const hrefFor = (x) => (isItem ? routes.item(route.cat, x.key) : routes.asset(x, { in: inParam, q: route.params.q }));

  // ---------------- header
  const posEl = h('span.pager-pos.mono');
  const prevBtn = button({ icon: 'chevronLeft', title: 'Previous', kbd: '[', size: 'sm', onClick: () => go(-1) });
  const nextBtn = button({ icon: 'chevronRight', title: 'Next', kbd: ']', size: 'sm', onClick: () => go(1) });
  const inspBtn = button({ icon: 'panel', title: 'Toggle inspector', kbd: 'I', size: 'sm', onClick: () => split.toggle() });
  const actions = h('div.detail-actions');
  const title = isItem ? route.key : assetTitle(asset);
  const titleEl = h('h1.detail-title', title);
  const subEl = h('div.detail-sub.mono', isItem ? '' : asset.source === 'iso' ? asset.path : asset.source === 'cdda' ? `CD audio · ${asset.track.startMSF}` : asset.path.replace('@docs/', 'docs/'));
  const head = h('div.detail-head',
    h('a.back', { href: listHref, attrs: { 'data-tip': `Back to ${backLabel}`, 'data-kbd': 'Esc' } }, icon('chevronLeft', 16), h('span', backLabel)),
    h('div.detail-id', h('span.detail-icon', icon(isItem ? cat?.icon || 'file' : assetIcon(asset), 18)), h('div.detail-names', titleEl, subEl)),
    !isItem ? h('span.pill', asset.source === 'cdda' ? 'CD-DA' : asset.ext || 'FILE') : null,
    !isItem && asset.compressed ? h('span.pill.pill-accent', { attrs: { 'data-tip': 'Stored LZSS-compressed; decompressed in the browser' } }, 'LZSS') : null,
    !isItem && asset.cdOnly ? h('span.pill', { attrs: { 'data-tip': 'Only on the CD, not installed with the game' } }, 'CD-only') : null,
    h('div.spacer'), actions,
    !isItem && asset.source === 'iso' ? button({ icon: 'download', title: disc.kind === 'cd' ? 'Download original file from the CD' : 'Download original file', size: 'sm', onClick: async () => download(new Blob([await disc.readFile(asset)]), asset.name) }) : null,
    button({ icon: 'hash', title: 'Copy link to this view', size: 'sm', onClick: async () => { if (await copyText(location.href)) toast('Link copied', { timeout: 1500 }); } }),
    h('div.pager', prevBtn, posEl, nextBtn), inspBtn);

  // ---------------- tabs
  let tabsDef;
  if (isItem) tabsDef = (collection.itemTabs || [{ id: 'view', label: collection.itemTabLabel || 'View' }]);
  else {
    const matches = registry.viewersFor(asset);
    const specific = matches.filter((m) => m.viewer.id !== 'hex');
    tabsDef = (specific.length ? specific : matches).map((m) => ({ id: m.viewer.id, label: m.viewer.tabLabel || m.viewer.title, viewer: m.viewer }));
    if (specific.length || !matches.length || asset.compressed) tabsDef.push({ id: 'raw', label: 'Raw', icon: 'binary' });
  }
  let activeTab = tabsDef.some((t) => t.id === route.params.tab) ? route.params.tab : tabsDef[0].id;
  // Switching tabs keeps only the shell's list context (in, q); a tab's own sub-state params
  // (ctx.setParams, Raw offset/length) belong to the tab that set them.
  const tabs = createTabs({ items: tabsDef, value: activeTab, ariaLabel: 'Viewers', onChange: (id) => {
    const { in: inP, q } = app.router.current.params;
    app.router.setParams({ in: inP, q, tab: id === tabsDef[0].id ? undefined : id }, { replace: true });
    mountTab(id);
  } });
  const tabsRow = h('div.detail-tabs', tabs.el, h('div.spacer'), h('div.detail-tabs-extra'));
  if (tabsDef.length < 2) tabsRow.classList.add('single');

  page.append(head, tabsRow);
  const body = h('div.detail-body');
  page.append(body);
  const split = createSplit(body, { side: 'end', size: 320, min: 240, max: 560, storageKey: 'inspector', collapsed: innerWidth < 900, autoCollapseBelow: 640 });
  inspBtn.setPressed(!split.collapsed);
  const origToggle = split.setCollapsed;
  split.setCollapsed = (v) => { origToggle(v); inspBtn.setPressed(!v); };
  const host = h('div.viewer-host', { role: 'tabpanel', 'aria-labelledby': `tab-${activeTab}` });
  split.main.append(host);
  const insp = h('aside.inspector', { 'aria-label': 'Inspector' });
  split.side.append(insp);

  // ---------------- inspector
  // Inspector = shell file facts + the viewer's static inspector() result + its live setInspector()
  // sections + related/findings. inspector() and setInspector() never overwrite each other.
  let staticSections = [], liveSections = [], baseSections = [], lateSections = [];
  const paint = () => renderInspector(insp, [...baseSections, ...staticSections, ...liveSections, ...lateSections]);

  function assetSections(extra = {}) {
    const a = asset;
    if (a.source === 'cdda') {
      const t = a.track;
      return [{ title: 'CD audio track', rows: [
        { label: 'Title', value: a.title }, { label: 'Credits', value: t.credits },
        { label: 'Track', value: t.number }, { label: 'Duration', value: formatTime(t.durationSec), mono: true },
        { label: 'Start', value: `${t.startMSF} (LBA ${t.startLba})`, mono: true }, { label: 'Length', value: `${t.lengthMSF} (${formatInt(t.lengthSectors)} sectors)`, mono: true },
        { label: 'Bin offset', value: `0x${t.offset.toString(16).toUpperCase()}`, mono: true, copy: String(t.offset) },
        { label: 'Bytes', value: formatBytes(t.length) }, { label: 'Format', value: '16-bit LE stereo, 44 100 Hz' },
      ] }];
    }
    if (a.source === 'doc') return [{ title: 'Document', rows: [{ label: 'Title', value: a.title }, { label: 'Path', value: a.path.replace('@docs/', 'docs/'), mono: true, copy: true }, { label: 'Size', value: formatBytes(a.size) }] }];
    // Sector facts exist only when the file was read out of a CD image; a folder has none.
    const onCd = disc.kind === 'cd' && a.lba != null;
    const binOff = onCd ? (disc.dataTrack.startLba + a.lba) * (disc.dataTrack.sectorSize || 2352) : 0;
    return [
      { title: 'File', rows: [
        { label: onCd ? 'CD path' : 'Path', value: a.path, mono: true, copy: true },
        { label: 'Folder', value: h('a.link', { href: routes.files(a.dir, { focus: a.id }) }, a.dir ? `${a.dir}/` : '/ (root)') },
        { label: 'Category', value: categoryById[a.category] ? h('a.link', { href: routes.category(a.category) }, categoryById[a.category].title) : 'Uncategorised' },
        onCd ? { label: 'LBA', value: `${a.lba} (${disc.msf(a.lba)})`, mono: true, hint: 'Logical block address inside the data track' } : null,
        onCd ? { label: 'Bin offset', value: `0x${binOff.toString(16).toUpperCase()}`, mono: true, copy: String(binOff), hint: `Byte offset of the first sector in ${disc.label}` } : null,
        onCd ? { label: 'Sectors', value: formatInt(a.sectors), mono: true } : null,
        onCd ? null : { label: 'Source', value: disc.local ? `chosen folder “${disc.label}”` : `folder ${disc.dirUrl}`, hint: 'Read as a plain file, not out of a CD image' },
        { label: 'Date', value: a.date && !isNaN(a.date) ? a.date.toISOString().slice(0, 16).replace('T', ' ') : null, mono: true },
        a.cdOnly ? { label: 'Origin', value: 'CD-only extra', tone: 'warn' } : null,
      ] },
      { title: 'Size', rows: [
        { label: 'On disc', value: `${formatBytes(a.size)} (${formatInt(a.size)} B)` },
        extra.uncompressed != null ? { label: 'Decompressed', value: `${formatBytes(extra.uncompressed)} (${formatInt(extra.uncompressed)} B)` } : null,
        extra.uncompressed != null ? { label: 'Ratio', value: `${((a.size / extra.uncompressed) * 100).toFixed(1)}% · ${(extra.uncompressed / a.size).toFixed(2)}:1`, tone: 'accent' } : null,
      ] },
      { title: 'Format', rows: [
        { label: 'By extension', value: a.label },
        { label: 'Detected', value: extra.detected ? (extra.detected.kind === 'unknown' ? null : extra.detected.label) : (extra.detecting ? '…' : null) },
        { label: 'Magic', value: extra.detected?.magic, mono: true },
      ] },
    ];
  }

  function relatedSections() {
    if (isItem) return [];
    const rel = relatedAssets(asset, disc);
    const extraRel = [];
    for (const t of tabsDef) if (t.viewer?.related) { try { extraRel.push(...(t.viewer.related(asset, app.ctx) || [])); } catch (e) { console.error(e); } }
    const docs = docsMentioning(asset);
    const relNodes = [...extraRel.map((r) => ({ href: r.href || routes.asset(r.path || r.id), label: r.label || r.path, why: r.why || '' })),
      ...rel.map((r) => ({ href: routes.asset(r.asset), label: assetTitle(r.asset), why: r.why, dir: r.asset.dir }))];
    const out = [];
    if (relNodes.length) out.push({ title: 'Related', body: h('ul.rel-list', relNodes.map((r) => h('li', h('a', { href: r.href }, h('span.rel-name', r.label), r.dir ? h('span.rel-dir.dim', r.dir) : null, h('span.rel-why.dim', r.why))))) });
    if (docs.length) out.push({ title: 'Findings', body: h('ul.rel-list', docs.map((d) => h('li', h('a', { href: routes.asset(`@docs/${d.doc.path}`) }, icon('book', 12), h('span.rel-name', d.doc.title), h('span.rel-why.dim', d.why))))) });
    return out;
  }

  if (isItem) {
    baseSections = [];
  } else {
    baseSections = assetSections({ detecting: asset.source === 'iso' });
    lateSections = relatedSections();
    paint();
    if (asset.source === 'iso') {
      disc.readAsset(asset).then(async (r) => {
        let detected = null;
        try { detected = await disc.detect(asset); } catch { /* */ }
        if (page.isConnected) { baseSections = assetSections({ uncompressed: r.compressed ? r.uncompressedSize : null, detected }); paint(); }
      }).catch((e) => { baseSections = assetSections({}); baseSections.push({ title: 'Error', rows: [{ label: 'Read failed', value: e.message, tone: 'warn' }] }); paint(); });
    }
  }

  // ---------------- mounting viewers
  let vctx = null, viewDispose = null, mountGen = 0;
  function unmount() {
    mountGen++;
    try { viewDispose?.(); } catch (e) { console.error(e); }
    viewDispose = null;
    vctx?.dispose(); vctx = null;
    actions.replaceChildren();
    tabsRow.querySelector('.detail-tabs-extra').replaceChildren();
  }
  function mountTab(id) {
    unmount();
    activeTab = id;
    tabs.set(id);
    host.setAttribute('aria-labelledby', `tab-${id}`);
    host.replaceChildren();
    host.dataset.viewer = id;
    const gen = mountGen;
    const t = tabsDef.find((x) => x.id === id);
    vctx = createViewContext(app.ctx, {
      asset, item: isItem ? { key: route.key, collection } : null,
      setInspector: (sections) => { if (gen === mountGen) { liveSections = normalizeSections(sections || [], t?.label || 'View'); paint(); } },
      setActions: (nodes) => { if (gen === mountGen) actions.replaceChildren(...[].concat(nodes || [])); },
    });
    vctx.tabsExtra = tabsRow.querySelector('.detail-tabs-extra');
    staticSections = []; liveSections = [];
    paint();
    const loading = h('div.viewer-loading', skeleton({ kind: 'stage' }));
    host.append(loading);
    let p;
    try {
      if (isItem) p = collection.renderItem(host, route.key, vctx, id);
      else if (id === 'raw') p = renderRaw(host, asset, vctx, { initial: settings.get('raw.view', 'raw'), ...rawTarget(app.router.current.params) });
      else p = t.viewer.render(host, asset, vctx);
    } catch (e) { p = Promise.reject(e); }
    Promise.resolve(p).then((d) => {
      if (gen !== mountGen) { if (typeof d === 'function') d(); return; }
      loading.remove();
      viewDispose = typeof d === 'function' ? d : null;
    }, (e) => {
      if (gen !== mountGen) return;
      console.error(e);
      host.replaceChildren(errorState(e, { title: `${t?.label || 'Viewer'} could not display this`, retry: () => mountTab(id) }),
        !isItem && id !== 'raw' ? h('div.state-actions.center', button({ label: 'Show raw bytes', variant: 'subtle', onClick: () => tabs.set('raw', true) })) : null);
    });
    // Viewer-provided inspector rows
    if (!isItem && t?.viewer?.inspector) {
      Promise.resolve().then(() => t.viewer.inspector(asset, vctx)).then((secs) => { if (gen === mountGen && secs) { staticSections = normalizeSections(secs, t.label); paint(); } }).catch((e) => console.warn('inspector failed', e));
    } else if (isItem && collection.itemInspector) {
      Promise.resolve().then(() => collection.itemInspector(route.key, vctx)).then((secs) => { if (gen === mountGen && secs) { staticSections = normalizeSections(secs, collection.title); paint(); } }).catch((e) => console.warn('inspector failed', e));
    }
  }
  function normalizeSections(secs, label) {
    if (!Array.isArray(secs)) secs = [secs];
    secs = secs.filter(Boolean);
    return secs.length && secs[0] && !(secs[0] instanceof Node) && 'label' in secs[0] ? [{ title: label, rows: secs }] : secs;
  }

  // ---------------- prev / next
  function updatePager() {
    const n = list.length;
    posEl.textContent = n && idx >= 0 ? `${idx + 1} / ${n}` : '';
    prevBtn.disabled = !(n > 1 && idx >= 0); nextBtn.disabled = prevBtn.disabled;
  }
  function go(d) {
    if (!(list.length > 1) || idx < 0) return;
    const x = list[(idx + d + list.length) % list.length];
    app.router.navigate(hrefFor(x), { replace: true });
  }
  if (isItem) {
    Promise.resolve().then(() => collection.items(app.ctx)).then((items) => {
      if (!page.isConnected) return;
      list = items; idx = items.findIndex((x) => x.key === route.key);
      itemMeta = items[idx];
      if (itemMeta) { titleEl.textContent = itemMeta.title; subEl.textContent = itemMeta.subtitle || ''; app.setCrumbs([{ label: 'Overview', href: '#/' }, { label: cat.title, href: routes.category(cat.id) }, { label: itemMeta.title }]); }
      updatePager();
    }).catch((e) => console.warn(e));
    app.setCrumbs([{ label: 'Overview', href: '#/' }, { label: cat?.title || route.cat, href: routes.category(route.cat) }, { label: route.key }]);
  } else {
    list = contextList(app, asset, inParam, route.params.q);
    idx = list.indexOf(asset);
    const crumbs = [{ label: 'Overview', href: '#/' }];
    if (inParam === 'tree') { crumbs.push({ label: 'All Files', href: routes.files('') }); if (asset.dir) crumbs.push({ label: asset.dir, href: routes.files(asset.dir) }); }
    else if (cat) crumbs.push({ label: cat.title, href: listHref });
    crumbs.push({ label: assetTitle(asset) });
    app.setCrumbs(crumbs);
  }
  updatePager();
  if (!isItem) settings.set('recent', [asset.id, ...(settings.get('recent', []) || []).filter((x) => x !== asset.id)].slice(0, 12));
  document.title = `${isItem ? route.key : assetTitle(asset)} — Nitro Racers Workbench`;

  dispose.add(app.keys.layer({
    '[': { fn: () => go(-1), desc: 'Previous asset' }, ']': { fn: () => go(1), desc: 'Next asset' },
    'alt+ArrowLeft': () => go(-1), 'alt+ArrowRight': () => go(1),
    i: { fn: () => split.toggle(), desc: 'Toggle inspector' },
    r: { fn: () => tabsDef.some((t) => t.id === 'raw') && tabs.set(activeTab === 'raw' ? tabsDef[0].id : 'raw', true), desc: 'Toggle Raw (hex) tab' },
    Escape: { fn: () => { if (document.querySelector('.popover, .modal')) return false; app.router.navigate(listHref); }, desc: 'Back to list' },
  }, 'Asset'));

  mountTab(activeTab);
  dispose.add(unmount);
  dispose.add(() => { document.title = 'Nitro Racers — Asset Workbench'; });

  // Same page, only the tab param changed: switch in place.
  dispose.update = (next, prev) => {
    if (next.page !== route.page || (next.page === 'asset' && next.id !== route.id) || (next.page === 'item' && (next.key !== route.key || next.cat !== route.cat))) return false;
    if ((next.params.in || null) !== (route.params.in || null)) return false;
    const want = tabsDef.some((t) => t.id === next.params.tab) ? next.params.tab : tabsDef[0].id;
    const own = (p) => JSON.stringify(Object.entries(p || {}).filter(([k]) => !['tab', 'in', 'q'].includes(k)).sort());
    if (want !== activeTab || own(next.params) !== own(prev?.params)) { tabs.set(want); mountTab(want); }
    return true;
  };
  void hex;
  return dispose;
}
