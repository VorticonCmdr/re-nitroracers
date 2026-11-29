// Shared helpers for the sprite / font / collision plug-in: cached decoding, palettes (IFF CMAP donors,
// in-race tint), frame rendering (LUT, mirroring, hotspot alignment), exports and small UI pieces.
import { parseSprites } from '../../formats/sprite.js';
import { spriteMeta, LIVERIES } from '../../formats/sprite-meta.js';
import { paletteLut } from '../../ui/stage.js';
import { h, download } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { popover } from '../../ui/controls.js';

export { LIVERIES };
export const TRACK = (n) => `TRACKS/TRACK${String(n).padStart(2, '0')}.LB_`;
export const trackNumber = (path) => { const m = /TRACKS\/TRACK(\d\d)\.LB_$/i.exec(path || ''); return m ? +m[1] : null; };

// ------------------------------------------------------------------ decoding (session cache)

/** { frames, layout, meta, groups (normalised, gap-filled), dims } for a SPRITES/*.SP_ asset. */
export function loadSpriteSet(ctx, asset) {
  return ctx.cache(`sprite.set:${asset.id}`, async () => {
    const { bytes } = await ctx.data.readAsset(asset);
    const { frames, layout } = parseSprites(bytes);
    const meta = spriteMeta(asset.path, frames);
    const groups = normaliseGroups(meta.frameGrouping?.groups || [], frames.length);
    let minW = Infinity, maxW = 0, minH = Infinity, maxH = 0;
    for (const f of frames) { minW = Math.min(minW, f.width); maxW = Math.max(maxW, f.width); minH = Math.min(minH, f.height); maxH = Math.max(maxH, f.height); }
    return { frames, layout, meta, groups, dims: { minW, maxW, minH, maxH }, bytes: bytes.length };
  });
}

/** Sort groups, clamp to the frame count, and add "other frames" groups for uncovered ranges. */
function normaliseGroups(groups, n) {
  const g = groups.filter((x) => x.start < n).map((x, k) => ({ ...x, name: String(x.name), count: Math.min(x.count, n - x.start), key: k })).sort((a, b) => a.start - b.start);
  const out = [];
  let at = 0;
  const gap = (a, b) => out.push({ name: a === 0 && b === n ? 'All frames' : `Frames ${a}–${b - 1}`, start: a, count: b - a, type: 'set', synthetic: true, key: `gap${a}` });
  for (const x of g) {
    if (x.start > at) gap(at, x.start);
    out.push(x);
    at = Math.max(at, x.start + x.count);
  }
  if (at < n) gap(at, n);
  out.forEach((x, i) => { x.id = i; });
  return out;
}

export function groupOf(groups, frameIndex) {
  for (const g of groups) if (frameIndex >= g.start && frameIndex < g.start + g.count) return g;
  return null;
}

/** Split "white/blue — turntable 1" into { livery, label }. */
export function groupLabel(g) {
  if (g.livery != null) return { livery: LIVERIES[g.livery], label: g.name.split(' — ').slice(1).join(' — ') || g.name };
  return { livery: null, label: g.name };
}

/** Collision masks (root CAR2CAR.DA_), or null when absent. */
export function loadCollision(ctx) {
  return ctx.cache('sprite.car2car', async () => {
    const a = ctx.data.get('CAR2CAR.DA_');
    if (!a) return null;
    const { parseCollisionMasks, ZONES } = await import('../../formats/collision.js');
    const { frames } = parseCollisionMasks((await ctx.data.readAsset(a)).bytes);
    return { frames, ZONES, asset: a };
  });
}

export function loadFont(ctx, asset) {
  return ctx.cache(`sprite.font:${asset.id}`, async () => {
    const { parseFont } = await import('../../formats/font.js');
    return parseFont((await ctx.data.readAsset(asset)).bytes);
  });
}

// ------------------------------------------------------------------ palettes

const GREY = (() => { const p = new Uint8Array(768); for (let i = 0; i < 256; i++) p[i * 3] = p[i * 3 + 1] = p[i * 3 + 2] = i; return p; })();

/** 768-byte RGB palette from the CMAP chunk of an IFF picture on the disc ('grey' = index ramp). */
export function loadPalette(ctx, path) {
  if (path === 'grey') return Promise.resolve(GREY);
  return ctx.cache(`sprite.cmap:${path}`, async () => {
    const a = ctx.data.get(path);
    if (!a) throw new Error(`palette donor ${path} not on this disc`);
    const b = (await ctx.data.readAsset(a)).bytes;
    return cmapOf(b, path);
  });
}

export function cmapOf(b, label = 'IFF') {
  const be32 = (o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'FORM') throw new Error(`${label}: not an IFF picture`);
  let o = 12;
  while (o + 8 <= b.length) {
    const id = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]), len = be32(o + 4);
    if (id === 'CMAP') { const p = new Uint8Array(768); p.set(b.subarray(o + 8, o + 8 + Math.min(len, 768))); return p; }
    o += 8 + len + (len & 1);
  }
  throw new Error(`${label}: no CMAP chunk`);
}

/**
 * In-race sprite tint (NITRO.EXE 0x23b5c, docs/findings/exe.md §3): entries 128..191 are multiplied by R/G/B %
 * (6-bit, clamped at 63) and a copy scaled by shade % is written to 192..255.
 */
export function applyTint(pal, t) {
  if (!t) return pal;
  const out = new Uint8Array(pal);
  const to6 = (v) => v >> 2, to8 = (v) => (v << 2) | (v >> 4);
  for (let i = 128; i < 192; i++) {
    const r = Math.min(63, Math.floor((to6(pal[i * 3]) * t.r) / 100));
    const g = Math.min(63, Math.floor((to6(pal[i * 3 + 1]) * t.g) / 100));
    const b = Math.min(63, Math.floor((to6(pal[i * 3 + 2]) * t.b) / 100));
    out[i * 3] = to8(r); out[i * 3 + 1] = to8(g); out[i * 3 + 2] = to8(b);
    const j = i + 64;
    out[j * 3] = to8(Math.floor((r * t.shade) / 100)); out[j * 3 + 1] = to8(Math.floor((g * t.shade) / 100)); out[j * 3 + 2] = to8(Math.floor((b * t.shade) / 100));
  }
  return out;
}

export async function trackTint(ctx, n) {
  const gd = await ctx.gamedata();
  return gd?.tracks?.find((t) => t.number === n)?.spritePaletteTint || null;
}

/** Palette choices for a sprite set: recommended (default + alternates), 30 tracks, all pictures. */
export function paletteChoices(ctx, meta) {
  const rec = [meta.defaultPalettePath, ...(meta.alternatePalettePaths || []).filter((p) => !trackNumber(p))];
  const pictures = ctx.data.find(/^PICTURES\/[^/]+\.LB_$/i).map((a) => a.path).sort();
  return { recommended: [...new Set(rec)], tracks: Array.from({ length: 30 }, (_, i) => TRACK(i + 1)), pictures };
}

export const paletteName = (p) => (p === 'grey' ? 'Index ramp' : p.split('/').pop().replace(/\.LB_$/i, ''));

// ------------------------------------------------------------------ rendering

export const lutFor = (pal, transparent = 0) => paletteLut(pal, transparent);

/** Frame -> ImageData through a Uint32 LUT. flip = mirror horizontally (game's heading 17..31). */
export function frameImageData(f, lut, flip = false) {
  const w = Math.max(1, f.width), hh = Math.max(1, f.height);
  const img = new ImageData(w, hh);
  const out = new Uint32Array(img.data.buffer), px = f.pixels;
  if (!flip) for (let i = 0; i < f.width * f.height; i++) out[i] = lut[px[i]];
  else for (let y = 0; y < f.height; y++) { const r = y * f.width; for (let x = 0; x < f.width; x++) out[r + x] = lut[px[r + f.width - 1 - x]]; }
  return img;
}

export function frameCanvas(f, lut, flip = false) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, f.width); c.height = Math.max(1, f.height);
  if (f.width && f.height) c.getContext('2d').putImageData(frameImageData(f, lut, flip), 0, 0);
  return c;
}

/** Union box of frames aligned on their hot spots: { left, top, width, height } (left/top <= 0 relative to the hotspot). */
export function hotspotUnion(frames, extra = []) {
  let l = 0, t = 0, r = 1, b = 1;
  for (const f of [...frames, ...extra]) {
    if (!f) continue;
    l = Math.min(l, -f.hotX); t = Math.min(t, -f.hotY);
    r = Math.max(r, f.width - f.hotX); b = Math.max(b, f.height - f.hotY);
  }
  return { left: l, top: t, width: r - l, height: b - t };
}

/** Backdrops shared with the pixel stage (same ids). */
export const BACKDROPS = [
  { id: 'checker', label: 'Checkerboard' },
  { id: '#000000', label: 'Black' },
  { id: '#16181c', label: 'Graphite' },
  { id: '#808080', label: 'Grey' },
  { id: '#ffffff', label: 'White' },
  { id: '#ff00ff', label: 'Magenta' },
  { id: '#2f7d32', label: 'Grass' },
];

/** CSS background for an element showing transparent sprite pixels on the chosen backdrop. */
export function backdropCss(id) {
  if (id === 'checker') return 'repeating-conic-gradient(var(--checker-a) 0 25%, var(--checker-b) 0 50%) 0 0 / 16px 16px';
  return id;
}

/** Fill a 2D context region with the backdrop (checker in device px). */
export function paintBackdrop(g, id, x, y, w, hh, cell = 8) {
  if (id !== 'checker') { g.fillStyle = id; g.fillRect(x, y, w, hh); return; }
  const cs = getComputedStyle(document.documentElement);
  const a = cs.getPropertyValue('--checker-a').trim() || '#1a1d21', b = cs.getPropertyValue('--checker-b').trim() || '#24282d';
  g.fillStyle = a; g.fillRect(x, y, w, hh);
  g.fillStyle = b;
  g.save(); g.beginPath(); g.rect(x, y, w, hh); g.clip();
  for (let yy = 0; yy * cell < hh; yy++) for (let xx = yy & 1; xx * cell < w; xx += 2) g.fillRect(x + xx * cell, y + yy * cell, cell, cell);
  g.restore();
}

// ------------------------------------------------------------------ exports

const pngName = (s) => s.replace(/[^\w.-]+/g, '_');
export function exportCanvas(c, name) { return download(c, `${pngName(name)}.png`); }

/** Scale a canvas by an integer factor (nearest neighbour). */
export function scaled(c, s) {
  if (s === 1) return c;
  const o = document.createElement('canvas'); o.width = c.width * s; o.height = c.height * s;
  const g = o.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(c, 0, 0, o.width, o.height);
  return o;
}

/** Horizontal strip of frames in hotspot-aligned uniform cells. items: [{ frame, flip }] */
export function stripCanvas(items, lut, pad = 0) {
  const u = hotspotUnion(items.map((x) => x.frame));
  const c = document.createElement('canvas');
  c.width = Math.max(1, items.length * (u.width + pad) - pad); c.height = u.height;
  const g = c.getContext('2d');
  items.forEach((it, i) => {
    const f = it.frame; if (!f.width) return;
    const hx = it.flip ? f.width - f.hotX : f.hotX;
    g.drawImage(frameCanvas(f, lut, it.flip), i * (u.width + pad) + (-u.left - hx), -u.top - f.hotY);
  });
  return c;
}

/** Packed sheet: every group starts a new row, wrapping at `cols` cells; cell = group's max frame size. */
export function sheetCanvas(frames, groups, lut, { cols = 32, pad = 1 } = {}) {
  const rows = [];
  for (const g of groups) {
    const fs = frames.slice(g.start, g.start + g.count);
    const cw = Math.max(1, ...fs.map((f) => f.width)), ch = Math.max(1, ...fs.map((f) => f.height));
    for (let i = 0; i < fs.length; i += cols) rows.push({ fs: fs.slice(i, i + cols), cw, ch });
  }
  const W = Math.max(...rows.map((r) => r.fs.length * (r.cw + pad))) + pad, H = rows.reduce((a, r) => a + r.ch + pad, pad);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  let y = pad;
  for (const r of rows) {
    r.fs.forEach((f, i) => { if (f.width) g.drawImage(frameCanvas(f, lut), pad + i * (r.cw + pad) + ((r.cw - f.width) >> 1), y + ((r.ch - f.height) >> 1)); });
    y += r.ch + pad;
  }
  return c;
}

// ------------------------------------------------------------------ UI bits

/** Palette strip swatch (16 representative colours) for buttons. */
export function paletteStrip(pal, used) {
  const c = h('canvas.spr-palstrip'); c.width = 64; c.height = 1;
  const g = c.getContext('2d'); const d = g.createImageData(64, 1);
  const idx = used ? [...used.keys()].filter((i) => used[i]) : null;
  for (let x = 0; x < 64; x++) {
    const i = idx && idx.length ? idx[Math.floor((x / 64) * idx.length)] : x * 4;
    d.data[x * 4] = pal[i * 3]; d.data[x * 4 + 1] = pal[i * 3 + 1]; d.data[x * 4 + 2] = pal[i * 3 + 2]; d.data[x * 4 + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  return c;
}

/**
 * Palette picker popover: recommended donors, a 30-track grid ("any track"), all pictures, index ramp.
 * opts: { current, choices, defaultPath, onPick(path) }
 */
export function openPalettePicker(anchor, { current, choices, defaultPath, onPick }) {
  let close;
  const pick = (p) => { close(); onPick(p); };
  const item = (p, note) => h('button.spr-pp-item', { type: 'button', 'aria-pressed': String(p === current), on: { click: () => pick(p) } },
    h('span.spr-pp-name', paletteName(p)), note ? h('span.spr-pp-note', note) : null, p === current ? icon('chevronLeft', 12) : null);
  const tracks = h('div.spr-pp-tracks', choices.tracks.map((p, i) => h('button.spr-pp-track.mono', {
    type: 'button', 'aria-pressed': String(p === current), class: p === defaultPath ? 'is-default' : '',
    attrs: { 'data-tip': `TRACK${String(i + 1).padStart(2, '0')}.LB_${p === defaultPath ? ' (default)' : ''}` }, on: { click: () => pick(p) },
  }, String(i + 1).padStart(2, '0'))));
  const body = h('div.spr-pp',
    h('div.spr-pp-h', 'Recommended'),
    choices.recommended.map((p, i) => item(p, i === 0 ? 'default' : 'alternate')),
    h('div.spr-pp-h', 'Any track palette'), tracks,
    h('div.spr-pp-h', 'Pictures'),
    h('div.spr-pp-pics', choices.pictures.filter((p) => !choices.recommended.includes(p)).map((p) => item(p))),
    h('div.spr-pp-h', 'Debug'), item('grey', 'pixel value = grey level'));
  close = popover(anchor, body, { placement: 'bottom-start', cls: 'spr-pp-pop' });
  return close;
}

/** Backdrop picker: row of swatches. */
export function backdropSwatches(current, onPick) {
  const el = h('div.spr-bd', { role: 'radiogroup', 'aria-label': 'Backdrop for transparent pixels' });
  const sync = (v) => el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.id === v)));
  for (const b of BACKDROPS) {
    el.append(h('button.spr-bd-sw', { type: 'button', role: 'radio', dataset: { id: b.id }, style: { background: backdropCss(b.id) }, attrs: { 'data-tip': `Backdrop: ${b.label}`, 'aria-label': b.label }, on: { click: () => { sync(b.id); onPick(b.id); } } }));
  }
  sync(current);
  el.set = sync;
  return el;
}

/** Simple event hub. */
export function emitter() {
  const m = new Map();
  return {
    on(t, fn) { if (!m.has(t)) m.set(t, new Set()); m.get(t).add(fn); return () => m.get(t).delete(fn); },
    emit(t, ...a) { for (const fn of m.get(t) || []) { try { fn(...a); } catch (e) { console.error(e); } } },
  };
}

export const CATEGORY_INFO = {
  cars: { title: 'Cars', icon: 'sprite', blurb: '8 liveries × 32 headings, in tilt variants; CARDD also holds the crash tumble.' },
  crowd: { title: 'Crowds & scenery', icon: 'film', blurb: 'Animated spectators, flags and machinery — one set per track, in that track’s palette.' },
  'traffic-lights': { title: 'Start lights', icon: 'gauge', blurb: 'The 8-lamp start gantry, remapped into each track palette.' },
  pickups: { title: 'Pickups & pit', icon: 'layers', blurb: 'Spinning pickup crates and the pit-lane crew.' },
  pitmen: { title: 'Pickups & pit', icon: 'layers' },
  'shop-ui': { title: 'Shop & menu UI', icon: 'image', blurb: 'Shop buttons and upgrade pictures, controls / names / results screen tiles.' },
  'menu-ui': { title: 'Shop & menu UI', icon: 'image' },
  unused: { title: 'Unused', icon: 'alert', blurb: 'Present on the disc but never loaded by NITRO.EXE.' },
  unknown: { title: 'Other', icon: 'file' },
};
export const CATEGORY_ORDER = ['cars', 'crowd', 'traffic-lights', 'pickups', 'shop-ui', 'unused', 'unknown'];
export const categoryBucket = (c) => (c === 'pitmen' ? 'pickups' : c === 'menu-ui' ? 'shop-ui' : c);
