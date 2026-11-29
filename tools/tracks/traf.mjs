// Render SPRITES/TRAFnn.SP_ (single frame) with the TRACKS/TRACKnn palette for identification.
import fs from 'node:fs';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
import { parseFrameTable } from '../../src/formats/detect.js';
import { indexedToRGBA } from '../../src/formats/image.js';
import { writePNG } from './png.mjs';
const nn = process.argv[2] || '01';
const pre = decodeIFF(decompress(new Uint8Array(fs.readFileSync(`game/NITRO/TRACKS/TRACK${nn}.LB_`))));
const sp = decompress(new Uint8Array(fs.readFileSync(`game/NITRO/SPRITES/TRAF${nn}.SP_`)));
const fr = parseFrameTable(sp);
console.log(fr);
const f = fr[0];
writePNG(`extracted/png/TRAF${nn}.png`, f.w, f.h, indexedToRGBA(sp.subarray(f.offset + 8, f.offset + 8 + f.w * f.h), pre.palette));
