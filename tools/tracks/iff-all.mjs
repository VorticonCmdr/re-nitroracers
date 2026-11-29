// Decode every .LB_ from the ORIGINAL game files (LZSS + IFF), report stats, dump PNGs to extracted/png/.
import fs from 'node:fs'; import path from 'node:path';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
import { indexedToRGBA } from '../../src/formats/image.js';
import { writePNG } from './png.mjs';
const root = 'game/NITRO', out = 'extracted/png';
const dump = !process.argv.includes('--nopng');
let ok = 0, fail = 0; const crngStats = {}; const rows = [];
for (const dir of ['PICTURES', 'TRACKS', 'MASKS']) {
  fs.mkdirSync(path.join(out, dir), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.LB_')).sort()) {
    try {
      const img = decodeIFF(decompress(new Uint8Array(fs.readFileSync(path.join(root, dir, f)))));
      ok++;
      const used = new Set(img.pixels);
      const active = img.colorRanges.filter((r) => r.active || r.rate);
      for (const r of img.colorRanges) { const k = `rate=${r.rate} flags=${r.flags} ${r.low}-${r.high}`; crngStats[k] = (crngStats[k] || 0) + 1; }
      rows.push([dir + '/' + f, img.format, img.bmhd.compression, img.bmhd.masking, img.bmhd.transparentColor, img.bmhd.xAspect + ':' + img.bmhd.yAspect, img.chunks.map((c) => c.id).join(','), used.size, img.thumbnail ? img.thumbnail.width + 'x' + img.thumbnail.height : '-', active.map((r) => `${r.low}-${r.high}@${r.rate}/${r.flags}`).join(' ')].join('\t'));
      if (dump) {
        writePNG(path.join(out, dir, f.replace('.LB_', '.png')), img.width, img.height, indexedToRGBA(img.pixels, img.palette));
        if (img.thumbnail) writePNG(path.join(out, dir, f.replace('.LB_', '.tiny.png')), img.thumbnail.width, img.thumbnail.height, indexedToRGBA(img.thumbnail.pixels, img.palette));
      }
    } catch (e) { fail++; console.log('FAIL', dir, f, e.message); }
  }
}
console.log(rows.join('\n'));
console.log('ok', ok, 'fail', fail);
console.log(crngStats);
