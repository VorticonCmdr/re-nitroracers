// Verify the track decoders against every original file and NITRO.EXE; render composites.
// Usage: node tools/tracks/verify-tracks.mjs [--png]   (PNGs -> extracted/png/composite/)
import fs from 'node:fs';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
import { indexedToRGBA } from '../../src/formats/image.js';
import { decodeTrackData, sampleLayer } from '../../src/formats/trackdata.js';
import { decodePath } from '../../src/formats/path.js';
import { decodeGRD } from '../../src/formats/grd.js';
import { trackFiles, readExeTrackTables, gridFor, TRACKS_WITH_CAR_BANKS, headingVector } from '../../src/formats/track.js';
import { writePNG } from './png.mjs';
const ROOT = 'game/NITRO';
const png = process.argv.includes('--png');
const raw = (p) => new Uint8Array(fs.readFileSync(`${ROOT}/${p}`));
const load = (p) => (p.endsWith('_') ? decompress(raw(p)) : raw(p));
const exe = readExeTrackTables(raw('NITRO.EXE'));
if (!exe) throw new Error('EXE tables not recognised');
let problems = 0;
const bad = (m) => { problems++; console.log('  !!', m); };
if (png) fs.mkdirSync('extracted/png/composite', { recursive: true });
// GRD files
for (const f of fs.readdirSync(`${ROOT}/MOTION`)) {
  const g = decodeGRD(raw(`MOTION/${f}`));
  console.log(`GRD ${f.padEnd(11)} n=${g.vectors.length} rot=${g.rotationDeg} normErr=${g.maxNormError}${g.garbled ? ' GARBLED' : ''}`);
  if (g.vectors.length !== 32) bad(`${f}: ${g.vectors.length} vectors`);
}
for (let t = 1; t <= 30; t++) {
  const tf = trackFiles(t);
  for (const f of tf.files) if (!fs.existsSync(`${ROOT}/${f.path}`)) bad(`missing ${f.path}`);
  const get = (role) => tf.files.filter((f) => f.role === role);
  const bg = decodeIFF(load(get('background')[0].path));
  const mask = decodeIFF(load(get('mask')[0].path));
  const td = decodeTrackData(load(get('data')[0].path));
  const paths = get('path').map((f) => decodePath(load(f.path)));
  // EXE cross-checks
  const motion = get('motion').map((f) => f.path);
  if (JSON.stringify(motion) !== JSON.stringify(exe.motion[t])) bad(`motion table mismatch ${motion} vs ${exe.motion[t]}`);
  if (!!exe.cars[t] !== TRACKS_WITH_CAR_BANKS.includes(t)) bad('car bank list mismatch');
  if (JSON.stringify(gridFor(t)) !== JSON.stringify(exe.grids[t])) bad('grid copy mismatch');
  const L0 = td.layers[0].values, uses14 = L0.some((v) => v >= 1 && v <= 4);
  if (uses14 !== TRACKS_WITH_CAR_BANKS.includes(t)) bad(`layer0 1..4 usage ${uses14} vs CARnn`);
  const usedLines = new Set(exe.schedule[t].flat());
  const emptyUsed = [...usedLines].filter((k) => paths[k].empty);
  // path sector agreement with layer 3
  let pts = 0, exact = 0, near = 0;
  for (const p of paths) for (const q of p.points) {
    pts++;
    const v = sampleLayer(td, 3, q.x, q.y);
    if (v === q.sector + 0x11) exact++;
    else if (Math.abs(v - (q.sector + 0x11)) <= 1 || v === 0 || v === 0x10) near++;
  }
  const L1 = td.layers[1].values;
  const cps = L1.filter((v) => v >= 0xf6);
  const sectors = td.layers[3].values.filter((v) => v >= 0x10);
  const maxB = Math.max(...paths.flatMap((p) => p.points.map((q) => q.sector)));
  const grid = exe.grids[t];
  const gridCells = grid.map((g) => `${sampleLayer(td, 1, g.x, g.y).toString(16)}/${sampleLayer(td, 3, g.x, g.y).toString(16)}`);
  console.log(`T${tf.id} ${tf.name.padEnd(13)} lines=${paths.map((p) => p.points.length).join(',')} sched=${[...usedLines].sort().join('')}${emptyUsed.length ? ' (empty used: ' + emptyUsed + ')' : ''}`
    + ` sectorsL3=${sectors.map((v) => v.toString(16)).join(',')} maxB=${maxB} pathSector exact=${(100 * exact / pts).toFixed(0)}% near=${(100 * near / pts).toFixed(0)}%`
    + ` checkpoints=${cps.length} pits=${L1.filter((v) => v >= 0x80 && v <= 0x84).map((v) => v.toString(16)).join(',')} L0=${L0.map((v) => v.toString(16)).join(',')} L2=${td.layers[2].values.join(',')} mask=${[...new Set(mask.pixels)].sort((a, b) => a - b).join(',')}`
    + ` grid(L1/L3)=${gridCells.join(' ')}`);
  if (png) {
    const img = indexedToRGBA(bg.pixels, bg.palette);
    const put = (x, y, c, a = 1) => { if (x < 0 || y < 0 || x >= 640 || y >= 480) return; const i = (y * 640 + x) * 4; for (let k = 0; k < 3; k++) img[i + k] = img[i + k] * (1 - a) + c[k] * a; };
    // walls (L3 bit 1/2/3) hatched red, checkpoints yellow, finish white, pits cyan
    for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) {
      const w = sampleLayer(td, 3, x, y), s = sampleLayer(td, 1, x, y);
      if (s === 0xff) put(x, y, [255, 255, 255], 0.7);
      else if (s >= 0xf6) put(x, y, [255, 230, 0], 0.55);
      else if (s >= 0x80 && s <= 0x84) put(x, y, [0, 230, 255], 0.55);
      else if (w >= 1 && w <= 3 && ((x + y) & 7) === 0) put(x, y, [255, 0, 0], 0.8);
      else if (w >= 4 && w <= 7 && ((x - y) & 7) === 0) put(x, y, [255, 0, 255], 0.8);
    }
    const cols = [[255, 80, 80], [80, 255, 80], [80, 160, 255], [255, 160, 0], [200, 80, 255], [0, 255, 255], [255, 255, 255], [255, 0, 160]];
    paths.forEach((p, k) => {
      for (let i = 0; i < p.points.length; i++) {
        const a = p.points[i], b = p.points[(i + 1) % p.points.length];
        const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) || 1;
        if (i === p.points.length - 1) continue;
        for (let s = 0; s <= n; s++) put(Math.round(a.x + (b.x - a.x) * s / n), Math.round(a.y + (b.y - a.y) * s / n), cols[k]);
      }
    });
    grid.forEach((g, k) => {
      const v = headingVector(g.heading);
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) put(g.x + dx, g.y + dy, k === 0 ? [255, 255, 0] : [255, 255, 255]);
      for (let s = 0; s < 12; s++) put(Math.round(g.x + v.x * s), Math.round(g.y + v.y * s), [0, 0, 0]);
    });
    writePNG(`extracted/png/composite/T${tf.id}.png`, 640, 480, img);
  }
}
console.log(problems ? `${problems} problems` : 'all checks passed');
