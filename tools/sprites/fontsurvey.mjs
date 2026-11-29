import { tryTable } from '../../src/formats/sprite.js';
import { load } from './lib.mjs';
for (const n of ['INFO', 'INGAME', 'MENU', 'SHOP', 'STANDARD']) {
  const b = load(`FONTS/${n}.FN`);
  const fr = tryTable(b, 2, 256);
  const hist = new Uint32Array(256);
  const def = [];
  for (const f of fr) { if (f.width * f.height) def.push(f.index); for (const p of f.pixels) hist[p]++; }
  const used = [...hist].map((c, i) => c ? `${i}:${c}` : '').filter(Boolean);
  console.log(n, 'hdr', b[0], b[1], 'defined', def.length, 'codes', JSON.stringify(def));
  console.log('  colours', used.join(' '));
  console.log('  dims', fr.filter((f) => f.width).map((f) => `${f.index}:${f.width}x${f.height}@${f.hotX},${f.hotY}`).slice(0, 200).join(' '));
}
