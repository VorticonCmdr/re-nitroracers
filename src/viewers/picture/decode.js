// Decoding helpers for the Pictures viewer. All data comes from ctx.data (the CD image); results are
// memoised per session with ctx.cache so the grid, detail views and comparisons share work.
import { decodeIFF, isIFF } from '../../formats/iff.js';

const ascii4 = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

/** Walk the FORM without decoding pixels: [{ id, offset, size }], plus CMAP / BMHD / TINY locations. */
export function scanChunks(b) {
  if (!isIFF(b)) throw new Error('Not an IFF FORM PBM/ILBM file');
  const end = Math.min(b.length, 8 + be32(b, 4));
  const chunks = [];
  let o = 12;
  while (o + 8 <= end) {
    const id = ascii4(b, o), size = be32(b, o + 4);
    chunks.push({ id, offset: o, size });
    o += 8 + size + (size & 1);
  }
  return { format: ascii4(b, 8) === 'PBM ' ? 'PBM' : 'ILBM', formSize: be32(b, 4), chunks };
}

export function histogram(px) { const h = new Uint32Array(256); for (let i = 0; i < px.length; i++) h[px[i]]++; return h; }

/** Full decode (+ histogram), cached. */
export function loadPicture(asset, ctx) {
  return ctx.cache(`picture:${asset.id}`, async () => {
    const r = await ctx.data.readAsset(asset);
    const img = decodeIFF(r.bytes);
    return { ...img, bytes: r.bytes, used: histogram(img.pixels), diskSize: r.size ?? asset.size, uncompressedSize: r.bytes.length };
  });
}

/** Palette only (no pixel decode): Uint8Array(768). */
export function loadPalette(asset, ctx) {
  return ctx.cache(`picture-cmap:${asset.id}`, async () => {
    const { bytes } = await ctx.data.readAsset(asset);
    const { chunks } = scanChunks(bytes);
    const c = chunks.find((x) => x.id === 'CMAP');
    const pal = new Uint8Array(768);
    if (c) pal.set(bytes.subarray(c.offset + 8, c.offset + 8 + Math.min(768, c.size)));
    return pal;
  });
}

/**
 * The embedded TINY thumbnail, decoded with the real IFF decoder by wrapping its payload in a minimal
 * FORM (BMHD with the tiny size + CMAP + BODY). Returns { width, height, pixels, palette } or null.
 */
export function tinyFromBytes(b) {
  const { format, chunks } = scanChunks(b);
  const bm = chunks.find((c) => c.id === 'BMHD'), cm = chunks.find((c) => c.id === 'CMAP'), ti = chunks.find((c) => c.id === 'TINY');
  if (!bm || !ti || ti.size < 8) return null;
  const d = ti.offset + 8;
  const tw = (b[d] << 8) | b[d + 1], th = (b[d + 2] << 8) | b[d + 3];
  if (!tw || !th) return null;
  const bmhd = b.slice(bm.offset, bm.offset + 8 + bm.size);
  bmhd[8] = tw >> 8; bmhd[9] = tw & 255; bmhd[10] = th >> 8; bmhd[11] = th & 255;
  const cmap = cm ? b.subarray(cm.offset, cm.offset + 8 + cm.size + (cm.size & 1)) : new Uint8Array(0);
  const bodyLen = ti.size - 4;
  const total = 12 + bmhd.length + cmap.length + 8 + bodyLen + (bodyLen & 1);
  const f = new Uint8Array(total);
  const w32 = (o, v) => { f[o] = v >>> 24; f[o + 1] = (v >>> 16) & 255; f[o + 2] = (v >>> 8) & 255; f[o + 3] = v & 255; };
  f.set([70, 79, 82, 77], 0); w32(4, total - 8); f.set(format === 'PBM' ? [80, 66, 77, 32] : [73, 76, 66, 77], 8);
  let o = 12;
  f.set(bmhd, o); o += bmhd.length;
  f.set(cmap, o); o += cmap.length;
  f.set([66, 79, 68, 89], o); w32(o + 4, bodyLen); o += 8;
  f.set(b.subarray(d + 4, d + 4 + bodyLen), o);
  const img = decodeIFF(f, { thumbnail: false });
  return { width: img.width, height: img.height, pixels: img.pixels, palette: img.palette };
}

export function loadTiny(asset, ctx) {
  return ctx.cache(`picture-tiny:${asset.id}`, async () => tinyFromBytes((await ctx.data.readAsset(asset)).bytes));
}

/** indices → canvas (optionally through a 256-entry Uint32 LUT). */
export function indexedCanvas(pixels, w, h, palette, lut = null) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const id = new ImageData(w, h);
  const out = new Uint32Array(id.data.buffer);
  const L = lut || paletteLut32(palette);
  for (let i = 0; i < w * h; i++) out[i] = L[pixels[i]];
  c.getContext('2d').putImageData(id, 0, 0);
  return c;
}

export function paletteLut32(p, alpha = null) {
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = ((alpha ? alpha[i] : 255) << 24) | (p[i * 3 + 2] << 16) | (p[i * 3 + 1] << 8) | p[i * 3];
  return lut;
}

/** Mask false-colour LUT. `rgbFor(v)` → [r,g,b,a]. */
export function maskLut(rgbFor) {
  const lut = new Uint32Array(256);
  for (let v = 0; v < 256; v++) { const [r, g, b, a = 255] = rgbFor(v); lut[v] = ((a & 255) << 24) | (b << 16) | (g << 8) | r; }
  return lut;
}
