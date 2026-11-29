// node tools/sprites/render.mjs SPRITES/X.SP PALETTE.LB [cols] [scale] [first] [count] [outname]
import { parseSprites } from '../../src/formats/sprite.js';
import { load, cmap, sheet, OUT, grey } from './lib.mjs';
const [file, palf, cols = 16, scale = 1, first = 0, count = 100000, name] = process.argv.slice(2);
const s = parseSprites(load(file));
const pal = palf === 'grey' ? grey : cmap(palf);
const fr = s.frames.slice(+first, +first + +count);
const out = `${OUT}/${name || file.split('/').pop() + '__' + palf.split('/').pop()}.png`;
sheet(out, fr, pal, { cols: +cols, scale: +scale });
console.log(out, fr.length);
