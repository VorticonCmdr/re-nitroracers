// Tracks category page (cards), the loading-screen tab and the item inspector.
import * as M from './model.js';
import { TRACK_NAMES, trackFiles } from '../../formats/track.js';
import { LINE_COLORS } from './layers.js';

const pad2 = M.pad2;

export async function trackMeta(ctx) {
  return ctx.cache('track:meta', async () => {
    const gd = await ctx.gamedata();
    return Array.from({ length: 30 }, (_, i) => {
      const n = i + 1, g = gd?.tracks?.find((t) => t.number === n) || {};
      return { n, name: TRACK_NAMES[n], theme: M.THEMES[n] || g.theme, mode: g.mode || null, modeOrder: g.modeOrder ?? null, laps: g.laps ?? null, cdCode: g.cdCode ?? null, cdTrack: g.cdAudioTrackGuess ?? null, tint: g.spritePaletteTint || null };
    });
  });
}

export function sortTracks(meta, sort) {
  const list = meta.slice();
  if (sort === 'game') list.sort((a, b) => (a.mode === b.mode ? 0 : a.mode === 'arcade' ? -1 : 1) || (a.modeOrder ?? 99) - (b.modeOrder ?? 99) || a.n - b.n);
  else list.sort((a, b) => a.n - b.n);
  return list;
}

/** Card thumbnail: background downscaled to 320x240 (ImageBitmap), cached for the session. */
export function thumbnail(ctx, n) {
  return ctx.cache(`track:thumb:${n}`, async () => {
    const bg = await M.background(ctx, n);
    const c = document.createElement('canvas'); c.width = bg.width; c.height = bg.height;
    c.getContext('2d').putImageData(ctx.ui.indexedToImageData(bg.pixels, bg.width, bg.height, bg.palette), 0, 0);
    try { return await createImageBitmap(c, { resizeWidth: 320, resizeHeight: 240, resizeQuality: 'high' }); } catch { return c; }
  });
}
const factsFor = (ctx, n) => ctx.cache(`track:facts:${n}`, async () => M.dataFacts(await M.trackData(ctx, n)));

export function badgesFor(f, h) {
  const out = [];
  if (f.bridge) out.push(h('span.trk-badge.b-bridge', { attrs: { 'data-tip': 'Multi-level: DATA layer 2 has upper-level cells (bridge / overpass)' } }, 'bridge'));
  if (f.pits) out.push(h('span.trk-badge.b-pits', { attrs: { 'data-tip': `Pit stalls ${f.stalls.join(', ')} (DATA layer 1, 0x80..0x83)` } }, `pits ×${f.stalls.length}`));
  if (f.snow) out.push(h('span.trk-badge.b-snow', { attrs: { 'data-tip': 'Deep snow (surface 13)' } }, 'snow'));
  if (f.ice) out.push(h('span.trk-badge.b-ice', { attrs: { 'data-tip': 'Ice surface (15)' } }, 'ice'));
  if (f.sand) out.push(h('span.trk-badge.b-sand', { attrs: { 'data-tip': 'Sand / gravel traps (surface 3, 20% top speed)' } }, 'sand'));
  if (f.toxic) out.push(h('span.trk-badge.b-toxic', { attrs: { 'data-tip': 'Toxic waste pools (surface 12)' } }, 'toxic'));
  if (f.zones.some((z) => z >= 1 && z <= 4)) out.push(h('span.trk-badge.b-ramp', { attrs: { 'data-tip': 'Ramps / banking: CARnn tilted car sprites (DATA layer 0 = 1..4)' } }, 'ramps'));
  return out;
}

export async function renderCollection(container, ctx) {
  const { h, createSegmented, icon } = ctx.ui;
  const meta = await trackMeta(ctx);
  if (ctx.disposed) return;
  let sort = ctx.settings.get('track.sort', 'number');
  let q = '';
  const root = h('div.trk-col');
  const filter = h('input.input.browse-filter', { type: 'search', placeholder: 'Filter tracks…', 'aria-label': 'Filter tracks', spellcheck: false });
  const count = h('span.browse-count.mono');
  const seg = createSegmented({ items: [{ value: 'number', label: 'By number' }, { value: 'game', label: 'Game order' }], value: sort, ariaLabel: 'Order',
    onChange: (v) => { sort = v; ctx.settings.set('track.sort', v); build(); } });
  const toolbar = h('div.browse-toolbar', h('span.dim', '30 tracks · each one TRACK + MASK + DATA + 8 PATHS + EXE tables'), h('div.spacer'), h('label.filter-wrap', icon('search', 14), filter), count, seg.el);
  const body = h('div.trk-col-body', { tabindex: '-1' });
  root.append(toolbar, body);
  container.append(root);
  const cards = new Map();

  function card(t) {
    if (cards.has(t.n)) return cards.get(t.n);
    const thumb = h('div.trk-card-thumb', h('div.skel.skel-fill'));
    const badges = h('div.trk-badges');
    const modeChip = t.mode ? h('span.trk-chip', { class: `m-${t.mode}`, attrs: { 'data-tip': `${t.mode === 'arcade' ? 'ARCADE TRACK' : 'MANAGEMENT TRACK'} menu list, position ${t.modeOrder} of 15 (NITRO.EXE)` } }, `${t.mode === 'arcade' ? 'Arcade' : 'Management'} #${t.modeOrder}`) : null;
    const el = h('a.trk-card', { href: ctx.routes.item('tracks', pad2(t.n)), attrs: { 'aria-label': `Track ${t.n}, ${t.name}` }, dataset: { n: String(t.n) } },
      thumb,
      h('div.trk-card-num', pad2(t.n)),
      h('div.trk-card-meta',
        h('div.trk-card-title', h('span', t.name), t.laps ? h('span.trk-laps.mono', { attrs: { 'data-tip': 'Laps per race (NITRO.EXE)' } }, `${t.laps} laps`) : null),
        h('div.trk-card-theme', t.theme || ''),
        h('div.trk-card-row', modeChip, badges)));
    const job = ctx.scheduler.schedule(async () => {
      const [bmp, f] = await Promise.all([thumbnail(ctx, t.n), factsFor(ctx, t.n)]);
      return { bmp, f };
    }, { key: `trk-card-${t.n}`, priority: t.n });
    job.then(({ bmp, f }) => {
      const c = h('canvas.trk-thumb'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
      thumb.replaceChildren(c);
      badges.replaceChildren(...badgesFor(f, h));
    }).catch((e) => { if (e?.name !== 'AbortError') { console.warn('[track] card', t.n, e); thumb.replaceChildren(h('div.glyph', icon('track', 22))); } });
    cards.set(t.n, el);
    return el;
  }

  function build() {
    const list = sortTracks(meta, sort).filter((t) => !q || `${t.n} ${pad2(t.n)} ${t.name} ${t.theme} ${t.mode}`.toLowerCase().includes(q));
    count.textContent = q ? `${list.length} / 30` : '30';
    const groups = sort === 'game'
      ? [['arcade', 'Arcade', 'Single races: the ARCADE TRACK list in the main menu'], ['management', 'Management', 'The championship, in the order it is raced (shop between races)']].map(([id, title, sub]) => ({ title, sub, items: list.filter((t) => t.mode === id) }))
      : [{ title: null, items: list }];
    body.replaceChildren(...groups.filter((g) => g.items.length).map((g) => h('section.trk-group',
      g.title ? h('h2.trk-group-t', g.title, h('span.dim', g.sub)) : null,
      h('div.trk-grid', g.items.map(card)))));
    if (!list.length) body.append(ctx.ui.emptyState({ icon: 'search', title: 'No matches', body: `No track matches “${q}”.`, compact: true }));
  }
  let ft = 0;
  filter.addEventListener('input', () => { clearTimeout(ft); ft = setTimeout(() => { q = filter.value.trim().toLowerCase(); build(); }, 60); });
  filter.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); body.querySelector('.trk-card')?.focus(); } if (e.key === 'Escape') { filter.value = ''; q = ''; build(); filter.blur(); e.stopPropagation(); } });
  // 2-D arrow navigation between cards
  body.addEventListener('keydown', (e) => {
    const cur = document.activeElement?.closest?.('.trk-card');
    if (!cur || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const all = [...body.querySelectorAll('.trk-card')];
    let i = all.indexOf(cur);
    if (e.key === 'Home') i = 0; else if (e.key === 'End') i = all.length - 1;
    else if (e.key === 'ArrowLeft') i = Math.max(0, i - 1); else if (e.key === 'ArrowRight') i = Math.min(all.length - 1, i + 1);
    else {
      const r = cur.getBoundingClientRect(), cx = r.left + r.width / 2, dir = e.key === 'ArrowDown' ? 1 : -1;
      let best = null, bd = Infinity;
      for (const c of all) { const cr = c.getBoundingClientRect(); const dy = (cr.top - r.top) * dir; if (dy <= 4) continue; const d = dy * 4 + Math.abs(cr.left + cr.width / 2 - cx); if (d < bd) { bd = d; best = c; } }
      if (best) i = all.indexOf(best);
    }
    e.preventDefault(); e.stopPropagation();
    all[i].focus(); all[i].scrollIntoView({ block: 'nearest' });
  });
  build();
  requestAnimationFrame(() => body.querySelector('.trk-card')?.focus({ preventScroll: true }));
  return () => { for (const n of cards.keys()) ctx.scheduler.cancel?.(`trk-card-${n}`); };
}

/** Loading-screen tab: PICTURES/PREnn.LB_ in the pixel stage. */
export async function renderPreview(container, n, ctx) {
  const img = await M.preview(ctx, n);
  if (ctx.disposed) return;
  const stage = ctx.ui.createStage(container, { settings: ctx.settings, exportName: `PRE${pad2(n)}` });
  stage.setImage({ width: img.width, height: img.height, indices: img.pixels, palette: img.palette });
  ctx.setActions([ctx.ui.h('a.btn.btn-subtle.btn-sm', { href: ctx.routes.asset(`PICTURES/PRE${pad2(n)}.LB_`) }, 'Open PRE file')]);
  stage.el.focus({ preventScroll: true });
  return () => stage.dispose();
}

/** Inspector sections for a track item. */
export async function trackInspector(ctx, n) {
  const { h, formatBytes, formatInt } = ctx.ui;
  const T = await M.loadTrack(ctx, n);
  const t = (await trackMeta(ctx))[n - 1];
  const R = ctx.routes;
  const f = T.facts;
  const sections = [];
  sections.push({ title: 'Track', rows: [
    { label: 'Number', value: pad2(n), mono: true },
    { label: 'Name', value: T.name, hint: 'As painted on PICTURES/PRE' + pad2(n) },
    { label: 'Theme', value: t.theme },
    t.mode ? { label: 'Game mode', value: `${t.mode === 'arcade' ? 'Arcade' : 'Management'} · #${t.modeOrder} of 15` } : null,
    { label: 'Laps', value: t.laps, mono: true },
    t.cdTrack ? { label: 'Music', value: h('a.link', { href: R.asset(`@audio/${pad2(t.cdTrack)}`) }, `CD track ${t.cdTrack}`), hint: `EXE CD code ${t.cdCode}; track = code + 1 is a guess (exe.md §6)` } : null,
    t.tint ? { label: 'Sprite tint', value: `R${t.tint.r} G${t.tint.g} B${t.tint.b} · shade ${t.tint.shade}%`, mono: true, hint: 'Palette entries 128..191 scaled by R/G/B %, 192..255 = shade copy (applied to the car sprites here)' } : null,
    { label: 'EXE tables', value: T.exe ? 'read from NITRO.EXE' : 'fallback copy (EXE unreadable)', tone: T.exe ? 'good' : 'warn' },
  ] });
  sections.push({ title: 'Layout', rows: [
    { label: 'Surfaces', value: f.surfaces.map((s) => `${s} ${T.surfaceTable[s].name} (${T.surfaceTable[s].p[3]}%)`).join(' · ') },
    { label: 'Pit stalls', value: f.pits ? f.stalls.join(', ') : 'none' },
    { label: 'Multi-level', value: f.bridge ? 'yes (bridge / overpass)' : 'no' },
    { label: 'Lap sectors', value: f.sectors, mono: true },
    { label: 'Car zones', value: f.zones.length ? f.zones.map((z) => '0x' + z.toString(16)).join(', ') : 'none', mono: true },
    { label: 'Pole', value: T.grid ? `${T.grid[0].x}, ${T.grid[0].y} · heading ${T.grid[0].heading}` : null, mono: true },
  ] });
  // surface cell counts
  const L1 = T.data.layers[1];
  const surfRows = L1.values.filter((v) => v >= 1 && v <= 15).map((v) => ({ v, n: L1.histogram[v] }));
  const total = 19200;
  sections.push({ title: 'Surface cells', body: ctx.ui.table({ columns: [
    { key: 'v', label: '#', mono: true }, { key: 'name', label: 'Surface' }, { key: 'speed', label: 'Top', align: 'right', mono: true }, { key: 'n', label: 'Cells', align: 'right', mono: true }, { key: 'pct', label: '%', align: 'right', mono: true }],
  rows: surfRows.map(({ v, n: c }) => ({ v, name: T.surfaceTable[v].name, speed: `${T.surfaceTable[v].p[3]}%`, n: formatInt(c), pct: ((c / total) * 100).toFixed(1) })) }) });
  // racing lines
  sections.push({ title: 'Racing lines', body: ctx.ui.table({ columns: [
    { key: 'k', label: 'Line', format: (v) => h('span.trk-tline', h('i', { style: { background: LINE_COLORS[v] } }), String(v)) }, { key: 'pts', label: 'Pts', align: 'right', mono: true }, { key: 'len', label: 'Px', align: 'right', mono: true }, { key: 'spd', label: 'Speed %', align: 'right', mono: true }, { key: 'sec', label: 'Sect.', mono: true }],
  rows: T.paths.map((p) => ({ k: p.index, pts: p.empty ? '—' : p.points.length, len: p.empty ? 'empty' : formatInt(p.length), spd: p.empty ? '' : `${Math.min(...p.points.map((x) => x.speed))}–${Math.max(...p.points.map((x) => x.speed))}`, sec: p.empty ? '' : `${p.sectors[0]}–${p.sectors[p.sectors.length - 1]}` })),
  onRowClick: (r) => ctx.navigate(R.asset(`PATHS/P_${pad2(n)}_0${r.k}.BI_`)) }) });
  // files
  const roleName = { background: 'background', mask: 'mask', data: 'logic grid', path: 'racing line', motion: 'motion', preview: 'loading screen', lights: 'start lights', crowd: 'crowd', cars: 'car banks', carsDefault: 'cars', pitmen: 'pit crew', pickups: 'pickups', font: 'HUD font', car2car: 'car collision' };
  const seen = new Set();
  const fileRowsMap = new Map();
  const fileRows = trackFiles(n).files.map((fl) => {
    const a = ctx.data.get(fl.path);
    const key = fl.role === 'motion' ? `${fl.path}` : `${fl.role}:${fl.path}`;
    const role = fl.role === 'motion' ? `motion ${fl.slot}` : `${roleName[fl.role] || fl.role}${fl.index != null ? ` ${fl.index}` : ''}`;
    if (fl.role === 'motion' && seen.has(key)) { const prev = fileRowsMap.get(key); if (prev) prev.role += `,${fl.slot}`; return null; }
    seen.add(key);
    const row = { role, path: fl.path, size: a ? formatBytes(a.size) : 'missing', shared: fl.shared, a };
    if (fl.role === 'motion') fileRowsMap.set(key, row);
    return row;
  });
  sections.push({ title: 'Files', body: h('ul.trk-files', fileRows.filter(Boolean).map((r) => h('li', { class: r.shared ? 'shared' : '' },
    h('span.trk-f-role', r.role), r.a ? h('a.link.mono', { href: R.asset(r.a) }, r.path) : h('span.mono.dim', r.path), h('span.trk-f-size.mono', r.size)))) });
  sections.push({ title: 'Findings', body: h('ul.rel-list', [
    ['findings/tracks.md', 'Track anatomy', 'every layer, value and table'], ['findings/sprites.md', 'Sprites', 'CARDD / CARnn / TRAF'], ['findings/exe.md', 'NITRO.EXE', 'laps, music, tint, menus'], ['findings/pictures.md', 'Pictures', 'IFF backgrounds & masks'],
  ].filter(([p]) => ctx.docs.list?.some?.((d) => d.path === p) ?? true).map(([p, title, why]) => h('li', h('a', { href: ctx.docs.route(p) }, ctx.ui.icon('book', 12), h('span.rel-name', title), h('span.rel-why.dim', why))))) });
  return sections;
}
