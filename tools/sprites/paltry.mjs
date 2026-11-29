// node tools/sprites/paltry.mjs FILE frameIdx out PAL1 PAL2 ... -> one row per palette
import { parseSprites } from '../../src/formats/sprite.js';
import { load, cmap, OUT, writePNG } from './lib.mjs';
const [file, idx, name, ...pals] = process.argv.slice(2);
const f = parseSprites(load(file)).frames[+idx];
const W = f.width, H = f.height * pals.length;
const img = new Uint8Array(W * H * 4);
pals.forEach((p, r) => { const pal = cmap(p); for (let i = 0; i < f.width * f.height; i++) { const c = f.pixels[i], o = (r * f.width * f.height + i) * 4; img[o] = pal[c*3]; img[o+1] = pal[c*3+1]; img[o+2] = pal[c*3+2]; img[o+3] = 255; } });
writePNG(`${OUT}/${name}.png`, W, H, img); console.log(pals.join(' '));
