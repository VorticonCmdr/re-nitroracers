import { tryTable } from '../../src/formats/sprite.js';
import { load, cmap, sheet, OUT } from './lib.mjs';
const [n, palf, scale = 2] = process.argv.slice(2);
const fr = tryTable(load(`FONTS/${n}.FN`), 2, 256).map((f) => f.width ? f : { width: 1, height: 1, pixels: new Uint8Array(1) });
let pal;
if (palf === 'ramp') { pal = new Uint8Array(768); const c = [[0,0,0],[255,255,255],[255,0,0],[0,200,0],[0,0,255],[255,255,0],[0,255,255],[255,128,0],[128,128,128],[255,0,128]]; for (let i = 0; i < 256; i++) { const k = c[i] || [200, 100, 50]; pal.set(k, i * 3); } }
else pal = cmap(palf);
sheet(`${OUT}/font_${n}_${palf.split('/').pop()}.png`, fr, pal, { cols: 16, scale: +scale, bg: [60, 60, 90] });
console.log('ok');
