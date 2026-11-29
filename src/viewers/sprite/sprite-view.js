// Sprite-set viewer: Sheet / Frame / Turntable / Animate modes over one shared state (palette, backdrop,
// focused frame), deep-linkable (?m=&f=&pal=&tint=), keyboard-first.
import { headingBearing } from '../../formats/sprite-meta.js';
import {
  loadSpriteSet, loadPalette, applyTint, trackTint, trackNumber, paletteChoices, paletteName, lutFor, emitter,
  groupOf, groupLabel, openPalettePicker, paletteStrip, backdropSwatches,
  frameCanvas, exportCanvas, scaled, sheetCanvas, stripCanvas, LIVERIES, CATEGORY_INFO,
} from './shared.js';

const MODES = [
  { value: 'sheet', label: 'Sheet', icon: 'grid', key: 's' },
  { value: 'frame', label: 'Frame', icon: 'image', key: 'f' },
  { value: 'turntable', label: 'Turntable', icon: 'loop', key: 'o' },
  { value: 'animate', label: 'Animate', icon: 'film', key: 'a' },
];

export async function renderSprites(container, asset, ctx) {
  const { h, createSegmented, button, menu, formatInt } = ctx.ui;
  const set = await loadSpriteSet(ctx, asset);
  if (ctx.disposed) return;
  const { frames, meta, groups } = set;
  const params = ctx.params;
  const used = new Uint32Array(256);
  for (const f of frames) for (let i = 0; i < f.pixels.length; i++) used[f.pixels[i]]++;
  used[0] = 0;

  const ttGroups = groups.filter((g) => g.type === 'turntable');
  const animGroups = groups.filter((g) => g.type === 'animation');
  const modes = MODES.filter((m) => (m.value === 'turntable' ? ttGroups.length : m.value === 'animate' ? animGroups.length : true));
  const defaultMode = meta.category === 'cars' ? 'turntable' : animGroups.length && meta.category !== 'cars' ? 'animate' : 'sheet';
  const choices = paletteChoices(ctx, meta);

  // ---------------------------------------------------------------- state
  const ev = emitter();
  const S = {
    ctx, asset, set, frames, meta, groups, ttGroups, animGroups, used, ev,
    palPath: params.pal && (params.pal === 'grey' || ctx.data.get(params.pal)) ? params.pal : meta.defaultPalettePath,
    tint: params.tint === '1' || (params.tint == null && ctx.settings.get('sprite.tint', false)),
    bg: ctx.settings.get('sprite.bg', 'checker'),
    focus: Math.min(frames.length - 1, Math.max(0, Number(params.f) || 0)),
    rawPal: null, pal: null, lut: null, tintInfo: null,
    mode: null,
    setFocus(i, from) {
      i = Math.max(0, Math.min(frames.length - 1, i | 0));
      if (i === S.focus && from !== 'force') return;
      S.focus = i; ev.emit('focus', i, from); scheduleInspector(); persist();
    },
    groupAt: (i) => groupOf(groups, i),
    switchMode, setPalette, setBg,
    exportFrame, exportSheet, exportGroup,
  };

  // ---------------------------------------------------------------- layout
  const bar = h('div.spr-bar');
  const modeBar = h('div.spr-modebar');
  const body = h('div.spr-body');
  const root = h('div.spr', bar, body);
  container.append(root);

  const palBtn = h('button.btn.btn-subtle.btn-sm.spr-palbtn', { type: 'button', attrs: { 'data-tip': 'Palette donor (P / ⇧P cycles tracks)', 'data-kbd': 'P' } });
  let closePicker = null;
  palBtn.addEventListener('click', () => closePicker = openPalettePicker(palBtn, { current: S.palPath, choices, defaultPath: meta.defaultPalettePath, onPick: setPalette }));
  const tintBtn = button({ icon: 'sun', label: 'Race tint', size: 'sm', title: 'Apply the in-race sprite tint of this track (NITRO.EXE multiplies entries 128–191 by per-track R/G/B % and derives the shade range 192–255)', pressed: S.tint, onClick: () => { S.tint = !S.tint; ctx.settings.set('sprite.tint', S.tint); tintBtn.setPressed(S.tint); applyPalette(); } });
  const rtWarn = h('span.pill.spr-rt', { attrs: { 'data-tip': '' } });
  const bdSw = backdropSwatches(S.bg, (id) => setBg(id));
  const modeSeg = createSegmented({ items: modes.map((m) => ({ value: m.value, label: m.label, icon: m.icon, title: `${m.label} (${m.key.toUpperCase()})` })), value: null, ariaLabel: 'Sprite view mode', onChange: (v) => switchMode(v) });
  bar.append(palBtn, tintBtn, rtWarn, h('span.spr-sep'), bdSw, h('span.spr-sep'), modeBar);
  if (ctx.tabsExtra) ctx.tabsExtra.append(modeSeg.el); else bar.prepend(modeSeg.el);

  // Export menu in the detail header
  const expBtn = button({ icon: 'download', label: 'Export', size: 'sm', variant: 'subtle', title: 'Export PNG (E)', kbd: 'E', onClick: () => openExport() });
  ctx.setActions([expBtn]);
  function openExport() {
    const g = S.groupAt(S.focus);
    menu(expBtn, [
      { heading: `Frame ${S.focus}` },
      { label: 'Frame PNG (1×)', icon: 'image', onSelect: () => exportFrame(1) },
      { label: 'Frame PNG (4×)', icon: 'image', onSelect: () => exportFrame(4) },
      { divider: true },
      { heading: 'Whole set' },
      { label: `Sheet PNG — ${formatInt(frames.length)} frames, one row per group`, icon: 'grid', onSelect: () => exportSheet() },
      { divider: true },
      { heading: g ? `Group “${g.name}”` : 'Group' },
      { label: 'Group as sprite strip (hotspot-aligned)', icon: 'film', onSelect: () => exportGroup(g, false) },
      g?.type === 'turntable' ? { label: 'Turntable strip, 32 headings (mirrors resolved)', icon: 'loop', onSelect: () => exportGroup(g, true) } : null,
    ].filter(Boolean), { placement: 'bottom-end' });
  }

  // ---------------------------------------------------------------- palette
  let palGen = 0;
  async function applyPalette() {
    const gen = ++palGen;
    const raw = await loadPalette(ctx, S.palPath);
    const tn = trackNumber(S.palPath);
    const tint = tn ? await trackTint(ctx, tn) : null;
    if (gen !== palGen || ctx.disposed) return;
    const usesSpriteRange = used.slice(128).some(Boolean);
    S.rawPal = raw;
    S.tintInfo = tint;
    S.pal = S.tint && tint && usesSpriteRange ? applyTint(raw, tint) : raw;
    S.lut = lutFor(S.pal, 0);
    palBtn.replaceChildren(paletteStrip(S.pal, used), h('span.spr-palname', paletteName(S.palPath)), S.palPath === meta.defaultPalettePath ? h('span.spr-paldef', 'default') : null, ctx.ui.icon('chevronDown', 12));
    tintBtn.hidden = !(tint && usesSpriteRange);
    if (tint) tintBtn.dataset.tip = `In-race tint of track ${tn}: R ${tint.r}% · G ${tint.g}% · B ${tint.b}% · shade ${tint.shade}% (NITRO.EXE 0x23b5c)`;
    const rr = meta.runtimePaletteRange;
    const rtUsed = rr && used.slice(rr[0], rr[1] + 1).some(Boolean);
    rtWarn.hidden = !rtUsed;
    if (rtUsed) { rtWarn.textContent = `${rr[0]}–${rr[1]} set at run time`; rtWarn.dataset.tip = `This set uses palette entries ${rr[0]}–${rr[1]}, which every track CMAP stores as a flat placeholder; the game overwrites them while racing. Shown as stored.`; }
    ev.emit('palette');
    persist();
    scheduleInspector();
  }
  function setPalette(p) { S.palPath = p; applyPalette(); }
  function cyclePalette(d) {
    const list = [...new Set([...choices.recommended, ...choices.tracks])];
    const i = list.indexOf(S.palPath);
    setPalette(list[(i + d + list.length) % list.length]);
    ctx.toast(`Palette: ${paletteName(S.palPath)}`, { timeout: 900 });
  }
  function setBg(id) { S.bg = id; ctx.settings.set('sprite.bg', id); bdSw.set(id); ev.emit('bg', id); }

  // ---------------------------------------------------------------- modes
  let cur = null, loadGen = 0;
  const loaders = {
    sheet: () => import('./sheet.js').then((m) => m.createSheet),
    frame: () => import('./frame.js').then((m) => m.createFrameMode),
    turntable: () => import('./turntable.js').then((m) => m.createTurntable),
    animate: () => import('./animate.js').then((m) => m.createAnimate),
  };
  async function switchMode(m, opts = {}) {
    if (!modes.some((x) => x.value === m)) m = 'sheet';
    if (m === S.mode && !opts.force) { if (opts.group != null) ev.emit('group', opts.group); return; }
    const gen = ++loadGen;
    const create = await loaders[m]();
    if (gen !== loadGen || ctx.disposed) return;
    try { cur?.dispose(); } catch (e) { console.error(e); }
    body.replaceChildren(); modeBar.replaceChildren();
    S.mode = m; modeSeg.set(m);
    root.dataset.mode = m;
    if (!opts.keepModePref) ctx.settings.set(`sprite.mode.${meta.category}`, m);
    cur = create(body, modeBar, S, opts);
    persist();
    scheduleInspector();
  }

  // ---------------------------------------------------------------- inspector
  let inspRaf = 0;
  function scheduleInspector() { if (!inspRaf) inspRaf = requestAnimationFrame(paintInspector); }
  function paintInspector() {
    inspRaf = 0;
    if (ctx.disposed || !S.lut) return;
    const f = frames[S.focus], g = S.groupAt(S.focus);
    const cat = CATEGORY_INFO[meta.category];
    const d = set.dims;
    const prev = h('div.spr-insp-prev');
    const c = frameCanvas(f, S.lut); c.className = 'pixelated';
    const z = Math.max(1, Math.min(6, Math.floor(260 / Math.max(f.width, f.height * 1.4, 1))));
    c.style.width = `${f.width * z}px`; c.style.height = `${f.height * z}px`;
    prev.style.background = bgCss(S.bg);
    prev.append(c);
    const fu = new Set(); for (const p of f.pixels) if (p) fu.add(p);
    const gl = g ? groupLabel(g) : null;
    ctx.setInspector([
      { title: 'Sprite set', rows: [
        { label: 'Kind', value: cat?.title || meta.category },
        { label: 'About', value: meta.description },
        { label: 'Frames', value: `${formatInt(frames.length)} · ${set.layout === 'table' ? 'offset table' : 'frame chain'}`, mono: true },
        { label: 'Sizes', value: d.minW === d.maxW && d.minH === d.maxH ? `${d.maxW} × ${d.maxH}` : `${d.minW}–${d.maxW} × ${d.minH}–${d.maxH}`, mono: true },
        { label: 'Colours', value: `${used.filter(Boolean).length} indices used`, mono: true },
        { label: 'Palette', value: h('a.link', { href: ctx.routes.asset(meta.defaultPalettePath) }, meta.defaultPalettePath), hint: `Default donor CMAP (${meta.confidence?.palette || '?'})` },
        { label: 'Grouping', value: `${groups.filter((x) => !x.synthetic).length} groups · ${meta.confidence?.grouping || '?'}`, tone: /guess/.test(meta.confidence?.grouping || '') ? 'warn' : undefined },
        meta.frameGrouping?.notes ? { label: 'Notes', value: meta.frameGrouping.notes, tone: 'muted' } : null,
        { label: 'Findings', value: h('a.link', { href: ctx.docs.route('findings/sprites.md') }, 'docs/findings/sprites.md') },
      ].filter(Boolean) },
      { title: `Frame ${S.focus}`, body: prev, rows: [] },
      { title: 'Frame details', rows: [
        { label: 'Index', value: `${S.focus} / ${frames.length - 1}`, mono: true, copy: String(S.focus) },
        { label: 'Size', value: `${f.width} × ${f.height}`, mono: true },
        { label: 'Hot spot', value: `${f.hotX}, ${f.hotY}`, mono: true, hint: 'Draw position = pos − hot spot' },
        { label: 'Offset', value: `0x${f.offset.toString(16).toUpperCase()}`, mono: true, hint: 'Byte offset of the frame header in the decompressed file' },
        { label: 'Colours', value: `${fu.size} indices`, mono: true },
        g ? { label: 'Group', value: gl.livery ? `${gl.livery} · ${gl.label}` : gl.label } : null,
        g ? { label: 'In group', value: `${S.focus - g.start + 1} / ${g.count} (${g.type})`, mono: true } : null,
        g?.type === 'turntable' ? { label: 'Heading', value: headingText(S.focus - g.start, g), mono: true } : null,
      ].filter(Boolean) },
    ]);
  }
  const bgCss = (id) => (id === 'checker' ? 'repeating-conic-gradient(var(--checker-a) 0 25%, var(--checker-b) 0 50%) 0 0 / 16px 16px' : id);

  // ---------------------------------------------------------------- exports
  function exportFrame(s = 1) { exportCanvas(scaled(frameCanvas(frames[S.focus], S.lut), s), `${asset.base}_${String(S.focus).padStart(4, '0')}${s > 1 ? `@${s}x` : ''}`); }
  function exportSheet() { exportCanvas(sheetCanvas(frames, groups, S.lut), `${asset.base}_sheet_${paletteName(S.palPath)}`); }
  function exportGroup(g, turntable) {
    if (!g) return;
    let items;
    if (turntable) items = headingsOf(g).map((x) => ({ frame: frames[x.frame], flip: x.flip }));
    else items = frames.slice(g.start, g.start + g.count).map((f) => ({ frame: f, flip: false }));
    exportCanvas(stripCanvas(items, S.lut, 1), `${asset.base}_${g.name}${turntable ? '_32h' : ''}`);
  }

  // ---------------------------------------------------------------- url state
  let pT = 0;
  function persist() {
    clearTimeout(pT);
    pT = setTimeout(() => {
      if (ctx.disposed) return;
      ctx.setParams({ m: S.mode === defaultMode ? null : S.mode, f: S.focus || null, pal: S.palPath === meta.defaultPalettePath ? null : S.palPath, tint: null });
    }, 150);
  }

  // ---------------------------------------------------------------- keys
  const keyMap = {
    p: { fn: () => cyclePalette(1), desc: 'Next palette (tracks)' },
    'shift+p': { fn: () => cyclePalette(-1), desc: 'Previous palette' },
    e: { fn: () => openExport(), desc: 'Export menu' },
  };
  for (const m of modes) keyMap[m.key] = { fn: () => switchMode(m.value), desc: `${m.label} mode` };
  ctx.keys(keyMap);

  await applyPalette();
  if (ctx.disposed) return;
  await switchMode(modes.some((m) => m.value === params.m) ? params.m : (ctx.settings.get(`sprite.mode.${meta.category}`, null) && modes.some((m) => m.value === ctx.settings.get(`sprite.mode.${meta.category}`))) ? ctx.settings.get(`sprite.mode.${meta.category}`) : defaultMode, { keepModePref: true });

  return () => {
    loadGen++; palGen++;
    cancelAnimationFrame(inspRaf); clearTimeout(pT);
    try { cur?.dispose(); } catch (e) { console.error(e); }
    modeSeg.el.remove();
    try { closePicker?.(); } catch { /* already closed */ }
  };
}

// ------------------------------------------------------------------ headings

const COMPASS = ['N', 'NbE', 'NNE', 'NEbN', 'NE', 'NEbE', 'ENE', 'EbN', 'E', 'EbS', 'ESE', 'SEbE', 'SE', 'SEbS', 'SSE', 'SbE', 'S', 'SbW', 'SSW', 'SWbS', 'SW', 'SWbW', 'WSW', 'WbS', 'W', 'WbN', 'WNW', 'NWbW', 'NW', 'NWbN', 'NNW', 'NbW'];
/** Heading k (game units, 0 = down the screen, clockwise on screen) -> compass bearing in degrees (0 = up/north). */
export const bearing = (k) => headingBearing(((k % 32) + 32) % 32);
export const compass = (k) => COMPASS[Math.round(bearing(k) / 11.25) % 32];

/**
 * Resolve the 32 headings of a turntable group to stored frames. 17-frame half turns (CARDD) store
 * headings 0..16 (S→W→N, heading 0 = facing down the screen); NITRO.EXE draws 17..31 as horizontal mirrors of 32−k (docs/findings/exe.md §4.1).
 */
export function headingsOf(g) {
  const out = [];
  for (let k = 0; k < 32; k++) {
    if (g.count >= 32) out.push({ heading: k, frame: g.start + k, flip: false });
    else if (k < g.count) out.push({ heading: k, frame: g.start + k, flip: false });
    else out.push({ heading: k, frame: g.start + (32 - k), flip: true });
  }
  return out;
}

function headingText(k, g) {
  const deg = bearing(k);
  return `${k} · faces ${deg.toFixed(deg % 1 ? 2 : 0)}° ${compass(k)}${g.count < 32 ? ' (stored half)' : ''}`;
}
export { LIVERIES };
