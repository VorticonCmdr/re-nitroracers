// Decoding + analysis of one ANIMS/*.AN_ file, shared by the player, the gallery cards and thumbnails.
// Everything is decoded in the browser from the CD image (ctx.data.readAsset → LZSS → LPF).
import { parseLpf, applyRecord } from '../../formats/lpf.js';
import { animPurpose, isPanelAnim, panelBoxFor } from './meta.js';

/**
 * Walk a RunSkipDump stream without writing it; calls span(start, n) for every written span
 * (dump or run) and returns op statistics. Mirrors applyRunSkipDump in src/formats/lpf.js.
 */
export function walkRecord(anim, index, span) {
  const r = anim.records[index];
  const st = { bytes: r.recordSize, written: 0, runs: 0, dumps: 0, skips: 0, end: 0 };
  if (!r.size) return st;
  const src = anim.bytes, end = r.offset + r.size;
  let ip = r.offset, op = 0;
  while (ip < end) {
    const cnt = src[ip++];
    if (cnt === 0) { const n = src[ip]; ip += 2; span?.(op, n); op += n; st.written += n; st.runs++; }
    else if (cnt < 0x80) { span?.(op, cnt); ip += cnt; op += cnt; st.written += cnt; st.dumps++; }
    else if (cnt > 0x80) { op += cnt & 0x7f; st.skips++; }
    else {
      const w = src[ip] | (src[ip + 1] << 8); ip += 2;
      if (w === 0) break;
      if (w < 0x8000) { op += w; st.skips++; }
      else if (w < 0xc000) { const n = w & 0x3fff; span?.(op, n); ip += n; op += n; st.written += n; st.dumps++; }
      else { const n = w & 0x3fff; span?.(op, n); ip++; op += n; st.written += n; st.runs++; }
    }
  }
  st.end = op;
  return st;
}

/** Mark the pixels written by record `index` into mask (Uint8Array, 1 = written). */
export function touchedMask(anim, index, mask) {
  mask.fill(0);
  walkRecord(anim, index, (s, n) => mask.fill(1, s, Math.min(mask.length, s + n)));
  return mask;
}

const MODEL_LRU = new Map(); // asset id -> Promise<model>; full models keep every frame, so only a few are kept
const MODEL_KEEP = 4;

/** Read + parse (the decompressed bytes live in ctx.data's LRU; the parse is tiny). */
export function parseAnim(asset, ctx) {
  return ctx.cache(`anim:parse:${asset.id}`, async () => {
    const t0 = performance.now();
    const read = await ctx.data.readAsset(asset);
    const anim = parseLpf(read.bytes);
    return { anim, sizes: { disc: read.size ?? asset.size, decoded: read.bytes.length }, readMs: performance.now() - t0 };
  });
}

/**
 * Light analysis (no frames kept): boxes, histogram, per-record stats, representative frame.
 * Cached for the session — used by thumbnails, gallery cards and the compare view.
 */
export function summarize(asset, ctx) {
  return ctx.cache(`anim:summary:${asset.id}`, async () => {
    const p = await parseAnim(asset, ctx);
    return { ...p, ...scan(p.anim, asset.base, false) };
  });
}

/**
 * Full model: every frame decoded and kept (≤ 201 × 64000 bytes = 12.9 MB for TITLE), so scrubbing
 * and the filmstrip are O(1). Small LRU (4 animations).
 */
export function loadAnim(asset, ctx) {
  const hit = MODEL_LRU.get(asset.id);
  if (hit) { MODEL_LRU.delete(asset.id); MODEL_LRU.set(asset.id, hit); return hit; }
  const pr = (async () => {
    const p = await parseAnim(asset, ctx);
    const t1 = performance.now();
    const res = scan(p.anim, asset.base, true);
    const model = { asset, ...p, ...res, purpose: animPurpose(asset.base), timing: { readMs: p.readMs, decodeMs: performance.now() - t1 } };
    return model;
  })();
  pr.catch(() => MODEL_LRU.delete(asset.id));
  MODEL_LRU.set(asset.id, pr);
  while (MODEL_LRU.size > MODEL_KEEP) MODEL_LRU.delete(MODEL_LRU.keys().next().value);
  return pr;
}

/** One sequential decode pass over all records, computing everything the UI needs. */
function scan(anim, base, keepFrames) {
  const { width: W, height: H, frameCount: n } = anim;
  const N = W * H;
  const fb = new Uint8Array(N);
  let prev = new Uint8Array(N); // frame 0 is drawn on a zero-filled screen
  const frames = keepFrames ? new Array(n) : null;
  const used = new Uint32Array(256);
  const stats = new Array(n);
  const motion = [W, H, -1, -1];
  const cb = [W, H, -1, -1];
  let first = null, bg = 0;
  let best = 0, bestScore = -1, bestFrame = null;
  const panel = isPanelAnim(base);
  const seen = new Uint8Array(256);
  const cbStep = Math.max(1, Math.floor(n / 24));
  for (let k = 0; k < n; k++) {
    applyRecord(anim, k, fb);
    const f = keepFrames ? fb.slice() : fb;
    if (keepFrames) frames[k] = f;
    const st = walkRecord(anim, k);
    let changed = 0;
    for (let i = 0; i < N; i++) {
      const v = f[i];
      used[v]++;
      if (v !== prev[i]) {
        changed++;
        if (k > 0) {
          const x = i % W, y = (i / W) | 0;
          if (x < motion[0]) motion[0] = x; if (x > motion[2]) motion[2] = x;
          if (y < motion[1]) motion[1] = y; if (y > motion[3]) motion[3] = y;
        }
      }
    }
    st.changed = changed;
    stats[k] = st;
    if (k === 0) { first = f.slice(); bg = first[N - 1]; }
    // content box: pixels that differ from the background colour (bottom-right pixel of frame 0)
    if (!panel && k % cbStep === 0) {
      for (let y = 0; y < H; y++) {
        const row = y * W;
        for (let x = 0; x < W; x++) {
          if (f[row + x] !== bg) {
            if (x < cb[0]) cb[0] = x; if (x > cb[2]) cb[2] = x;
            if (y < cb[1]) cb[1] = y; if (y > cb[3]) cb[3] = y;
          }
        }
      }
    }
    // representative frame: most distinct colours inside the visible box (later frames win ties)
    const b = panel ? panelBoxFor(base) : { x: 0, y: 0, w: W, h: H };
    seen.fill(0);
    let distinct = 0, lit = 0;
    for (let y = b.y; y < b.y + b.h; y += 2) {
      for (let x = b.x, i = y * W + b.x; x < b.x + b.w; x += 2, i += 2) {
        const v = f[i];
        if (v) lit++;
        if (!seen[v]) { seen[v] = 1; distinct++; }
      }
    }
    const score = distinct * 4 + lit / 200;
    if (score >= bestScore) { bestScore = score; best = k; bestFrame = keepFrames ? f : f.slice(); }
    if (!keepFrames) prev.set(f); else prev = f;
  }
  // loop delta: apply the last record to the last frame and compare with frame 0
  let loop = null;
  if (anim.hasLastDelta) {
    const t = keepFrames ? frames[n - 1].slice() : fb.slice();
    const lastFrame = t.slice();
    applyRecord(anim, n, t);
    let diff = 0, changed = 0;
    for (let i = 0; i < N; i++) { if (t[i] !== first[i]) diff++; if (t[i] !== lastFrame[i]) changed++; }
    loop = { ...walkRecord(anim, n), changed, diff, exact: diff === 0, flag: anim.lastDeltaValid, frame: keepFrames ? t : null };
  }
  const boxOf = (q) => (q[2] < 0 ? null : { x: q[0], y: q[1], w: q[2] - q[0] + 1, h: q[3] - q[1] + 1 });
  let cropBox = panel ? panelBoxFor(base) : boxOf(cb);
  if (!cropBox || (cropBox.w >= W - 2 && cropBox.h >= H - 2)) cropBox = null; // nothing worth cropping
  let lo = 255, hi = 0, count = 0;
  for (let i = 0; i < 256; i++) if (used[i]) { count++; if (i < lo) lo = i; if (i > hi) hi = i; }
  return {
    anim, frames, stats, loop, used, first,
    width: W, height: H, frameCount: n, fps: anim.fps,
    motionBox: boxOf(motion), cropBox,
    usedRange: { lo, hi, count },
    thumbFrame: best, thumbIndices: bestFrame,
  };
}

/** Draw indices (full frame, W wide) cropped to box into a canvas at 1×. */
export function indicesCanvas(indices, W, H, palette, box, canvas = document.createElement('canvas'), lutCache) {
  const b = box || { x: 0, y: 0, w: W, h: H };
  if (canvas.width !== b.w) canvas.width = b.w;
  if (canvas.height !== b.h) canvas.height = b.h;
  const g = canvas.getContext('2d');
  const img = g.createImageData(b.w, b.h);
  const u = new Uint32Array(img.data.buffer);
  const lut = lutCache || lut32(palette);
  for (let y = 0, o = 0; y < b.h; y++) {
    let i = (b.y + y) * W + b.x;
    for (let x = 0; x < b.w; x++) u[o++] = lut[indices[i++]];
  }
  g.putImageData(img, 0, 0);
  return canvas;
}

/** Crop an indexed frame to a box (returns a new Uint8Array), or the frame itself when box is null. */
export function cropIndices(frame, W, box, out) {
  if (!box) return frame;
  out = out && out.length === box.w * box.h ? out : new Uint8Array(box.w * box.h);
  for (let y = 0; y < box.h; y++) out.set(frame.subarray((box.y + y) * W + box.x, (box.y + y) * W + box.x + box.w), y * box.w);
  return out;
}

/** Palette as a Uint32 LUT (little-endian RGBA). */
export function lut32(palette) {
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = 0xff000000 | (palette[i * 3 + 2] << 16) | (palette[i * 3 + 1] << 8) | palette[i * 3];
  return lut;
}

/** Draw frame k of a full model (optionally cropped) into a canvas at 1×. */
export function frameCanvas(model, k, box = model.cropBox, canvas = document.createElement('canvas')) {
  return indicesCanvas(model.frames[k], model.width, model.height, model.anim.palette, box, canvas, model.lut || (model.lut = lut32(model.anim.palette)));
}

export const fmtTime = (sec) => {
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
};
