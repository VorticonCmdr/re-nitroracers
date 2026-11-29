// Per-file stats: bounding box of non-zero pixels & of changing pixels, per-frame record sizes, decode timing.
import fs from 'node:fs';
import path from 'node:path';
import { decompress } from '../../src/formats/lz.js';
import { parseLpf, createLpfPlayer } from '../../src/formats/lpf.js';
const dir = 'game/NITRO/ANIMS';
const rows = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.AN_')).sort()) {
  const raw = new Uint8Array(fs.readFileSync(path.join(dir, f)));
  let t0 = performance.now();
  const bytes = decompress(raw);
  const tLz = performance.now() - t0;
  t0 = performance.now();
  const a = parseLpf(bytes);
  const tParse = performance.now() - t0;
  const W = a.width, N = W * a.height;
  const p = createLpfPlayer(a), fb = new Uint8Array(N), prev = new Uint8Array(N);
  const nz = [1e9, 1e9, -1, -1], ch = [1e9, 1e9, -1, -1];
  const grow = (b, i) => { const x = i % W, y = (i / W) | 0; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; };
  const sizes = [];
  for (let k = 0; k < a.frameCount; k++) {
    p.decodeNext(fb);
    sizes.push(a.records[k].recordSize);
    for (let i = 0; i < N; i++) { if (fb[i]) grow(nz, i); if (k > 0 && fb[i] !== prev[i]) grow(ch, i); }
    prev.set(fb);
  }
  // timing: decode 20 full loops
  const loops = Math.max(1, Math.ceil(2000 / a.frameCount));
  p.reset(fb);
  t0 = performance.now();
  for (let k = 0; k < loops * a.frameCount; k++) p.decodeNext(fb);
  const per = (performance.now() - t0) / (loops * a.frameCount);
  const used = new Set(); for (let i = 0; i < N; i++) used.add(fb[i]);
  rows.push({ f, frames: a.frameCount, fps: a.fps, dur: +(a.duration).toFixed(2), anSize: raw.length, decSize: bytes.length,
    nonzeroBox: nz.join(','), changeBox: ch[2] < 0 ? '-' : ch.join(','), maxRec: Math.max(...sizes), lzMs: +tLz.toFixed(1), parseMs: +tParse.toFixed(2), usPerFrame: +(per * 1000).toFixed(0), colours: used.size });
}
console.table(rows);
