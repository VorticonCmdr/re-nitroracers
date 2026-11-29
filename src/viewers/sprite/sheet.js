// Sheet mode: virtualised contact sheet of every frame, sectioned by frameGrouping (livery / segment /
// object), uniform or true-size cells, integer zoom, keyboard navigation. Handles CARDD's 2152 frames by
// laying out rows arithmetically and only materialising the cells in view.
import { frameImageData, groupLabel, LIVERIES, frameCanvas, backdropCss } from './shared.js';

const PAD = 20, GAP = 6, HEAD_H = 44, LABEL_H = 16, CELL_PAD = 6;

export function createSheet(host, bar, S) {
  const { ctx, frames, groups, set } = S;
  const { h, createSegmented, icon } = ctx.ui;
  const isCars = S.meta.category === 'cars' && groups.some((g) => g.livery != null);
  let fit = ctx.settings.get(`sprite.sheet.fit.${S.meta.category}`, S.meta.category === 'cars' ? 'uniform' : 'true');
  const autoZoom = set.dims.maxW <= 24 ? 4 : set.dims.maxW <= 64 ? 3 : set.dims.maxW <= 140 ? 2 : 1;
  let zoom = ctx.settings.get(`sprite.sheet.zoom.${S.meta.category}`, 0) || autoZoom;
  let livery = -1, segment = '';

  // ---------------------------------------------------------------- controls
  const fitSeg = createSegmented({ items: [{ value: 'uniform', label: 'Uniform', title: 'Same cell size for every frame' }, { value: 'true', label: 'True size', title: 'Cells shrink-wrap each frame' }], value: fit, ariaLabel: 'Cell size', onChange: (v) => { fit = v; ctx.settings.set(`sprite.sheet.fit.${S.meta.category}`, v); relayout(true); } });
  const zoomSeg = createSegmented({ items: [1, 2, 3, 4, 6].map((z) => ({ value: z, label: `${z}×`, title: `Zoom ${z}×` })), value: zoom, ariaLabel: 'Zoom', onChange: (v) => { zoom = v; ctx.settings.set(`sprite.sheet.zoom.${S.meta.category}`, v); relayout(true); } });
  bar.append(fitSeg.el, zoomSeg.el);
  if (isCars) {
    const segs = [...new Set(groups.filter((g) => g.livery != null).map((g) => groupLabel(g).label))];
    const chips = h('div.spr-chips', { role: 'radiogroup', 'aria-label': 'Livery filter' });
    const mk = (v, label, tip) => h('button.spr-chip', { type: 'button', role: 'radio', dataset: { v }, attrs: { 'data-tip': tip }, on: { click: () => { livery = v; syncChips(); relayout(true); } } }, label);
    chips.append(mk(-1, 'All', 'All liveries'));
    LIVERIES.forEach((l, i) => chips.append(mk(i, String(i + 1), `Livery ${i + 1}: ${l}`)));
    const syncChips = () => chips.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.v) === livery)));
    syncChips();
    const sel = h('select.select.spr-select', { 'aria-label': 'Segment filter', on: { change: () => { segment = sel.value; relayout(true); } } },
      h('option', { value: '' }, 'All segments'), segs.map((s) => h('option', { value: s }, s)));
    bar.append(h('span.spr-sep'), chips, sel);
  }

  // ---------------------------------------------------------------- DOM
  const scroller = h('div.spr-sheet', { tabindex: '0', role: 'grid', 'aria-label': 'Frames' });
  const sizer = h('div.spr-sheet-sizer');
  const pin = h('div.spr-sheet-pin');
  scroller.append(sizer);
  const wrap = h('div.spr-sheet-wrap', scroller, pin);
  host.append(wrap);

  let rows = [], W = 0, H = 0, visGroups = [];
  const cellPos = new Map(); // frame index -> { row, x, w }
  const captions = new Map(); // frame index -> group name, for merged single-frame sections
  function visibleGroups() {
    const gs = groups.filter((g) => (livery < 0 || g.livery == null || g.livery === livery) && (!segment || groupLabel(g).label === segment));
    // merge runs of consecutive single-frame groups (UI buttons, RACEP liveries…) into one section with captions
    const out = [];
    captions.clear();
    for (const g of gs) {
      const prev = out[out.length - 1];
      if (g.count === 1 && !g.synthetic) {
        captions.set(g.start, groupLabel(g).livery ? `${g.livery + 1} · ${groupLabel(g).livery}` : g.name);
        if (prev?.merged && prev.start + prev.count === g.start) { prev.count++; prev.members.push(g); continue; }
        out.push({ name: '', start: g.start, count: 1, type: 'static', merged: true, id: `m${g.start}`, members: [g] });
      } else out.push(g);
    }
    for (const x of out) {
      if (!x.merged) continue;
      const m = x.members;
      x.name = x.count === 1 ? captions.get(x.start) : m.every((g) => g.livery != null) ? `${x.count} liveries` : m.every((g) => /^button/i.test(g.name)) ? `${x.count} buttons` : `${x.count} single frames`;
    }
    return out;
  }
  function relayout(keepFocus) {
    visGroups = visibleGroups();
    rows = []; cellPos.clear();
    const inner = Math.max(100, W - PAD * 2);
    let y = PAD - 8;
    const maxW = Math.max(...visGroups.flatMap((g) => frames.slice(g.start, g.start + g.count).map((f) => f.width)), 1);
    const maxH = Math.max(...visGroups.flatMap((g) => frames.slice(g.start, g.start + g.count).map((f) => f.height)), 1);
    for (const g of visGroups) {
      rows.push({ type: 'head', g, y, h: HEAD_H }); y += HEAD_H;
      let row = null, x = 0;
      const minW = g.merged ? 112 : 44;
      const uw = Math.max(maxW * zoom + CELL_PAD * 2, minW), uh = maxH * zoom + CELL_PAD * 2 + LABEL_H;
      for (let i = g.start; i < g.start + g.count; i++) {
        const f = frames[i];
        const cw = fit === 'uniform' ? uw : Math.max(f.width * zoom + CELL_PAD * 2, g.merged ? 112 : 36);
        const ch = fit === 'uniform' ? uh : f.height * zoom + CELL_PAD * 2 + LABEL_H;
        if (!row || x + cw > inner + 0.5) {
          if (row) y += row.h + GAP;
          row = { type: 'cells', g, y, h: 0, cells: [] }; rows.push(row); x = 0;
        }
        row.cells.push({ i, x: PAD + x, w: cw });
        row.h = Math.max(row.h, ch);
        cellPos.set(i, { row, x: PAD + x, w: cw });
        x += cw + GAP;
      }
      if (row) y += row.h + 18;
    }
    sizer.style.height = `${y + PAD}px`;
    for (const el of pool.values()) el.remove();
    pool.clear();
    render();
    if (keepFocus) reveal(S.focus, 'center');
  }

  // ---------------------------------------------------------------- virtual render
  const pool = new Map(); // key -> el
  let raf = 0, imgCache = new Map();
  const schedule = () => { if (!raf) raf = requestAnimationFrame(render); };
  function rowRange(top, bottom) {
    let lo = 0, hi = rows.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].y + rows[m].h < top) lo = m + 1; else hi = m; }
    const out = [];
    for (let k = lo; k < rows.length && rows[k].y <= bottom; k++) out.push(k);
    return out;
  }
  function render() {
    raf = 0;
    const top = scroller.scrollTop, need = new Set();
    for (const k of rowRange(top - 300, top + H + 300)) {
      const r = rows[k];
      if (r.type === 'head') {
        const key = `h${r.g.id}`; need.add(key);
        if (!pool.has(key)) { const el = headEl(r.g); el.style.transform = `translateY(${r.y}px)`; sizer.append(el); pool.set(key, el); }
      } else {
        for (const c of r.cells) {
          const key = c.i; need.add(key);
          let el = pool.get(key);
          if (!el) { el = cellEl(c.i, c.w, r.h); sizer.append(el); pool.set(key, el); }
          el.style.transform = `translate(${c.x}px, ${r.y}px)`;
        }
      }
    }
    for (const [k, el] of pool) if (!need.has(k)) { el.remove(); pool.delete(k); }
    // pinned section title
    let cur = null;
    for (const k of rowRange(top, top + 1)) { cur = rows[k].g; break; }
    const headRow = cur && rows.find((r) => r.type === 'head' && r.g === cur);
    if (cur && headRow && headRow.y < top - 4) { if (pin._g !== cur) { pin.replaceChildren(...headContent(cur, true)); pin._g = cur; } pin.classList.add('show'); }
    else pin.classList.remove('show');
  }

  function headContent(g, compact = false) {
    const gl = groupLabel(g);
    const typeIcon = { turntable: 'loop', animation: 'film', static: 'image', set: 'grid' }[g.type] || 'grid';
    const lv = g.livery != null ? h('span.spr-livery', { style: { '--lv': `var(--lv-${g.livery})` } }, h('span.spr-livery-dot', liveryDot(g)), gl.livery) : null;
    const actions = compact ? [] : [
      g.type === 'animation' ? h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: (e) => { e.stopPropagation(); S.setFocus(g.start, 'sheet'); S.switchMode('animate', { group: g.id }); } } }, icon('play', 12), h('span', 'Animate')) : null,
      g.type === 'turntable' ? h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: (e) => { e.stopPropagation(); S.setFocus(g.start, 'sheet'); S.switchMode('turntable', { group: g.id }); } } }, icon('loop', 12), h('span', 'Turntable')) : null,
      h('button.btn.btn-ghost.btn-sm.btn-icon', { type: 'button', attrs: { 'data-tip': 'Export this group as a sprite strip', 'aria-label': 'Export group strip' }, on: { click: (e) => { e.stopPropagation(); S.exportGroup(g, false); } } }, icon('download', 12)),
    ];
    return [
      h('span.spr-head-ic', icon(typeIcon, 13)), lv, h('span.spr-head-t', gl.label),
      h('span.spr-head-r.mono', `#${g.start}–${g.start + g.count - 1}`), h('span.spr-head-n', `${g.count} frame${g.count > 1 ? 's' : ''} · ${g.synthetic ? 'ungrouped' : g.type}`),
      h('span.spacer'), ...actions,
    ];
  }
  const dots = new Map();
  function liveryDot(g) {
    // tiny car at heading 3 of this livery's first group
    const c = h('canvas.pixelated');
    const f = frames[g.start + Math.min(3, g.count - 1)];
    c.width = f.width; c.height = f.height;
    if (S.lut) c.getContext('2d').putImageData(frameImageData(f, S.lut), 0, 0);
    dots.set(c, g);
    return c;
  }
  function headEl(g) {
    const el = h('div.spr-head', { on: { click: () => { S.setFocus(g.start, 'sheet'); } } }, headContent(g));
    el.style.width = `calc(100% - ${PAD * 2}px)`; el.style.left = `${PAD}px`;
    return el;
  }
  function imageFor(i) {
    let d = imgCache.get(i);
    if (!d) { d = frameImageData(frames[i], S.lut); imgCache.set(i, d); }
    return d;
  }
  function cellEl(i, w, rh) {
    const f = frames[i];
    const c = h('canvas.pixelated.spr-cell-c');
    c.width = Math.max(1, f.width); c.height = Math.max(1, f.height);
    c.style.width = `${f.width * zoom}px`; c.style.height = `${f.height * zoom}px`;
    if (f.width && f.height && S.lut) c.getContext('2d').putImageData(imageFor(i), 0, 0);
    const el = h('div.spr-cell', { role: 'gridcell', dataset: { i }, attrs: { 'aria-selected': String(i === S.focus), 'data-tip': `#${i}${captions.has(i) ? ` · ${captions.get(i)}` : ''} · ${f.width}×${f.height} · hot ${f.hotX},${f.hotY}` } },
      h('div.spr-cell-art', { style: { background: backdropCss(S.bg) } }, c),
      captions.has(i) ? h('div.spr-cell-l', h('span.mono', String(i)), h('span.spr-cell-cap', captions.get(i))) : h('div.spr-cell-l', h('span.mono', String(i)), w >= 70 ? h('span.mono.dim', `${f.width}×${f.height}`) : null));
    el.style.width = `${w}px`; el.style.height = `${rh}px`;
    return el;
  }
  function repaintAll() {
    imgCache = new Map();
    for (const [k, el] of pool) {
      if (typeof k !== 'number') { el.querySelectorAll('canvas').forEach((c) => { const g = dots.get(c); if (g) { const f = frames[g.start + Math.min(3, g.count - 1)]; c.getContext('2d').putImageData(frameImageData(f, S.lut), 0, 0); } }); continue; }
      const c = el.querySelector('canvas'); const f = frames[k];
      if (f.width && f.height) c.getContext('2d').putImageData(imageFor(k), 0, 0);
    }
    if (pin._g) { pin._g = null; render(); }
  }

  // ---------------------------------------------------------------- selection & keys
  function reveal(i, align = 'nearest') {
    const p = cellPos.get(i);
    if (!p) return;
    const y = p.row.y, hh = p.row.h;
    if (align === 'center') scroller.scrollTop = y - H / 2 + hh / 2;
    else if (y - 44 < scroller.scrollTop) scroller.scrollTop = y - 52;
    else if (y + hh > scroller.scrollTop + H) scroller.scrollTop = y + hh - H + 12;
    schedule();
  }
  function markSelected(prev, next) {
    pool.get(prev)?.setAttribute('aria-selected', 'false');
    pool.get(next)?.setAttribute('aria-selected', 'true');
  }
  let lastFocus = S.focus;
  const offFocus = S.ev.on('focus', (i, from) => { markSelected(lastFocus, i); lastFocus = i; if (from !== 'sheet-click') reveal(i); });
  const offPal = S.ev.on('palette', repaintAll);
  const offBg = S.ev.on('bg', () => { for (const el of pool.values()) { const a = el.querySelector('.spr-cell-art'); if (a) a.style.background = backdropCss(S.bg); } });

  scroller.addEventListener('scroll', schedule, { passive: true });
  scroller.addEventListener('click', (e) => {
    const el = e.target.closest('.spr-cell'); if (!el) return;
    S.setFocus(Number(el.dataset.i), 'sheet-click');
  });
  scroller.addEventListener('dblclick', (e) => { const el = e.target.closest('.spr-cell'); if (el) { S.setFocus(Number(el.dataset.i), 'sheet-click'); S.switchMode('frame'); } });
  function moveVertical(dir) {
    const p = cellPos.get(S.focus); if (!p) return;
    let k = rows.indexOf(p.row) + dir;
    while (k >= 0 && k < rows.length && rows[k].type !== 'cells') k += dir;
    if (k < 0 || k >= rows.length) return;
    const cx = p.x + p.w / 2;
    let best = rows[k].cells[0];
    for (const c of rows[k].cells) if (Math.abs(c.x + c.w / 2 - cx) < Math.abs(best.x + best.w / 2 - cx)) best = c;
    S.setFocus(best.i, 'sheet');
  }
  const visibleIdx = () => visGroups.flatMap((g) => [g.start, g.start + g.count - 1]);
  function step(d) {
    // step within visible groups only
    const order = [];
    for (const g of visGroups) order.push([g.start, g.start + g.count - 1]);
    let i = S.focus + d;
    const inVis = (x) => order.some(([a, b]) => x >= a && x <= b);
    if (!inVis(i)) {
      const flat = visibleIdx();
      if (d > 0) i = order.find(([a]) => a > S.focus)?.[0] ?? S.focus;
      else i = [...order].reverse().find(([, b]) => b < S.focus)?.[1] ?? S.focus;
      void flat;
    }
    S.setFocus(i, 'sheet');
  }
  scroller.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === 'ArrowRight') step(e.shiftKey ? 10 : 1);
    else if (k === 'ArrowLeft') step(e.shiftKey ? -10 : -1);
    else if (k === 'ArrowDown') moveVertical(1);
    else if (k === 'ArrowUp') moveVertical(-1);
    else if (k === 'Home') S.setFocus(visGroups[0]?.start ?? 0, 'sheet');
    else if (k === 'End') { const g = visGroups[visGroups.length - 1]; if (g) S.setFocus(g.start + g.count - 1, 'sheet'); }
    else if (k === 'PageDown') scroller.scrollTop += H * 0.9;
    else if (k === 'PageUp') scroller.scrollTop -= H * 0.9;
    else if (k === 'Enter') S.switchMode('frame');
    else return;
    e.preventDefault(); e.stopPropagation();
  });

  const offResize = ctx.ui.onResize(scroller, (w, hh) => { const changed = Math.round(w) !== W; W = Math.round(w); H = hh; if (changed) relayout(false); else schedule(); });
  requestAnimationFrame(() => { reveal(S.focus, 'center'); scroller.focus({ preventScroll: true }); });
  void frameCanvas;

  return {
    dispose() { cancelAnimationFrame(raf); offFocus(); offPal(); offBg(); offResize(); wrap.remove(); },
  };
}
