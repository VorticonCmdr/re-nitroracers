import fs from 'node:fs';
import path from 'node:path';
import { parseSprites } from '../../src/formats/sprite.js';
import { EX, load } from './lib.mjs';
const files = fs.readdirSync(path.join(EX, 'SPRITES')).filter((f) => f.endsWith('.SP')).sort();
let ok = 0;
for (const f of files) {
  const b = load('SPRITES/' + f);
  const s = parseSprites(b);
  const sizes = {};
  const hist = new Uint32Array(256);
  for (const fr of s.frames) { const k = fr.width + 'x' + fr.height; sizes[k] = (sizes[k] || 0) + 1; for (const p of fr.pixels) hist[p]++; }
  const used = [...hist].map((n, i) => n ? i : -1).filter((i) => i >= 0);
  const top = Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k}×${n}`).join(' ');
  const ranges = []; for (const i of used) { const r = ranges[ranges.length - 1]; if (r && r[1] === i - 1) r[1] = i; else ranges.push([i, i]); }
  console.log(f.padEnd(13), s.layout.padEnd(8), String(s.frames.length).padStart(5), top.padEnd(40), 'idx:', ranges.map(([a, b]) => a === b ? a : a + '-' + b).join(','));
  ok++;
}
console.log('parsed', ok, '/', files.length);
