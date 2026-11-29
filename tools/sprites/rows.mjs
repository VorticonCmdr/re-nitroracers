// node tools/sprites/rows.mjs FILE PAL scale out start,end start,end ...  -> one row per range
import { parseSprites } from '../../src/formats/sprite.js';
import { load, cmap, sheet, OUT } from './lib.mjs';
const [file, palf, scale, name, ...ranges] = process.argv.slice(2);
const s = parseSprites(load(file)); const pal = cmap(palf);
const rs = ranges.map((r) => r.split(',').map(Number));
const cols = Math.max(...rs.map(([a, b]) => b - a));
const blank = { width: 1, height: 1, pixels: new Uint8Array(1) };
const fr = []; for (const [a, b] of rs) { for (let i = a; i < a + cols; i++) fr.push(i < b ? s.frames[i] : blank); }
sheet(`${OUT}/${name}.png`, fr, pal, { cols, scale: +scale }); console.log(name);
