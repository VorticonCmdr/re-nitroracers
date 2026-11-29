// Rank candidate palettes per sprite file by neighbour-pixel colour smoothness (lower = better).
// node tools/sprites/palrank.mjs [filter]
import fs from 'node:fs';
import { parseSprites } from '../../src/formats/sprite.js';
import { load, cmap, EX } from './lib.mjs';
const pals = [...fs.readdirSync(EX + '/TRACKS').map((f) => 'TRACKS/' + f), ...fs.readdirSync(EX + '/PICTURES').map((f) => 'PICTURES/' + f)].filter((f) => f.endsWith('.LB'));
const P = pals.map((p) => [p, cmap(p)]);
const filt = process.argv[2] ? new RegExp(process.argv[2]) : /./;
for (const f of fs.readdirSync(EX + '/SPRITES').filter((x) => filt.test(x)).sort()) {
  const s = parseSprites(load('SPRITES/' + f));
  // pair histogram (a,b) of horizontally+vertically adjacent opaque pixels
  const pairs = new Map();
  let n = 0;
  for (const fr of s.frames.slice(0, 300)) {
    const { width: w, height: h, pixels: px } = fr;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = px[y * w + x]; if (!a) continue;
      if (x + 1 < w && px[y * w + x + 1]) { const k = a * 256 + px[y * w + x + 1]; pairs.set(k, (pairs.get(k) || 0) + 1); n++; }
      if (y + 1 < h && px[(y + 1) * w + x]) { const k = a * 256 + px[(y + 1) * w + x]; pairs.set(k, (pairs.get(k) || 0) + 1); n++; }
    }
  }
  const used = new Set(); for (const k of pairs.keys()) { used.add(k >> 8); used.add(k & 255); }
  const scores = P.filter(([, p]) => { const d = new Set([...used].map((i) => p[i*3] + ',' + p[i*3+1] + ',' + p[i*3+2])); return d.size >= used.size * 0.6; }).map(([name, p]) => {
    let t = 0;
    for (const [k, c] of pairs) { const a = k >> 8, b = k & 255; t += c * (Math.abs(p[a*3]-p[b*3]) + Math.abs(p[a*3+1]-p[b*3+1]) + Math.abs(p[a*3+2]-p[b*3+2])); }
    return [name, t / Math.max(n, 1)];
  }).sort((a, b) => a[1] - b[1]);
  console.log(f.padEnd(13), scores.slice(0, 5).map(([a, b]) => `${a.replace(/^.*\//, '')}:${b.toFixed(1)}`).join('  '));
}
