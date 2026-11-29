// Verify all decoders on every file; write contact sheets + font samples to extracted/sprites-check/.
import fs from 'node:fs';
import { parseSprites } from '../../src/formats/sprite.js';
import { spriteMeta } from '../../src/formats/sprite-meta.js';
import { parseFont, renderText } from '../../src/formats/font.js';
import { parseCollisionMasks } from '../../src/formats/collision.js';
import { EX, load, cmap, sheet, writePNG, OUT } from './lib.mjs';
const sp = fs.readdirSync(EX + '/SPRITES').filter((f) => f.endsWith('.SP')).sort();
let n = 0;
for (const f of sp) {
  const s = parseSprites(load('SPRITES/' + f));
  const m = spriteMeta(f, s.frames);
  const covered = m.frameGrouping.groups.reduce((a, g) => a + g.count, 0);
  const pal = cmap(m.defaultPalettePath.replace(/_$/, ''));
  if (covered !== s.frames.length) console.log('grouping does not cover', f, covered, s.frames.length);
  if (process.argv.includes('--sheets')) sheet(`${OUT}/meta_${f}.png`, s.frames.slice(0, 600), pal, { cols: 32 });
  n++;
}
console.log('sprites ok', n);
for (const f of fs.readdirSync(EX + '/FONTS')) {
  const font = parseFont(load('FONTS/' + f));
  const pal = f === 'INGAME.FN' ? cmap('TRACKS/TRACK01.LB') : null;
  const r = renderText(font, 'NITRO RACERS 1997!\nÇA VA? GRÖßE ÑANDÚ 0123456789', pal || { 1: [255, 255, 255], 2: [200, 30, 30], 3: [30, 160, 30], 4: [40, 40, 220] });
  const rgba = new Uint8Array(r.width * r.height * 4); for (let i = 0; i < r.width * r.height; i++) { const a = r.rgba[i * 4 + 3]; rgba.set(a ? r.rgba.subarray(i * 4, i * 4 + 4) : [40, 40, 60, 255], i * 4); }
  writePNG(`${OUT}/text_${f}.png`, r.width, r.height, rgba);
  console.log(f, 'space', font.spaceWidth, 'line', font.lineHeight, 'glyphs', font.glyphs.length, 'colours', font.colourValues.join(','), 'missing', r.layout.missing.join(''));
}
const cm = parseCollisionMasks(load('CAR2CAR.DA'));
console.log('car2car frames', cm.frames.length, cm.frames.slice(0, 3).map((f) => `${f.width}x${f.height}@${f.hotX},${f.hotY}`).join(' '));
const zp = new Uint8Array(768); zp.set([0, 0, 0, 120, 120, 120, 220, 40, 40, 40, 220, 40]);
sheet(`${OUT}/car2car.png`, cm.frames.map((f) => ({ width: f.width, height: f.height, pixels: f.zones })), zp, { cols: 8, scale: 3, bg: [30, 30, 50] });
