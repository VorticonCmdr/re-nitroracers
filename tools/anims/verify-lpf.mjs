// Verify every record of every ANIMS/*.AN_ decodes cleanly (reads ORIGINAL game files).
// Usage: node tools/anims/verify-lpf.mjs [gameDir]
import fs from 'node:fs';
import path from 'node:path';
import { decompress } from '../../src/formats/lz.js';
import { parseLpf, applyRecord, createLpfPlayer } from '../../src/formats/lpf.js';

const dir = path.join(process.argv[2] || 'game/NITRO', 'ANIMS');
let fail = 0;
const rows = [];
for (const name of fs.readdirSync(dir).filter((f) => /\.AN_$/i.test(f)).sort()) {
  const raw = new Uint8Array(fs.readFileSync(path.join(dir, name)));
  const bytes = decompress(raw);
  const a = parseLpf(bytes);
  const N = a.width * a.height;
  const fb = new Uint8Array(N);
  const frames = [];
  const ids = new Set(), flags = new Set(), words = new Set();
  let empty = 0, fullPix = 0, maxPix = 0;
  const errs = [];
  for (let i = 0; i < a.header.nRecords; i++) {
    const r = a.records[i];
    if (r.recordSize === 0) empty++;
    else {
      ids.add(bytes[r.offset - 4]); flags.add(r.flags); words.add(bytes[r.offset - 2] | (bytes[r.offset - 1] << 8));
    }
    try {
      const res = applyRecord(a, i, fb);
      if (r.size && res.consumed !== r.size) errs.push(`rec ${i}: consumed ${res.consumed} of ${r.size}`);
      if (res.pixels > N) errs.push(`rec ${i}: ${res.pixels} px`);
      if (res.pixels === N) fullPix++;
      maxPix = Math.max(maxPix, res.pixels);
    } catch (e) { errs.push(`rec ${i}: ${e.message}`); }
    frames.push(fb.slice());
  }
  // loop delta check: record nRecords-1 applied to frame nRecords-2 should equal frame 0
  let loopEq = null, lastDiff = null;
  if (a.header.nRecords > 1) {
    const last = frames[a.header.nRecords - 1];
    let d = 0; for (let k = 0; k < N; k++) if (last[k] !== frames[0][k]) d++;
    loopEq = d;
  }
  // frame 0 completeness: does record 0 cover the whole screen with writes?
  // player sanity: two full loops via player produce identical frames to the linear decode
  const p = createLpfPlayer(a, { snapshotInterval: 8 });
  const pfb = new Uint8Array(N);
  let playerMismatch = 0;
  for (let k = 0; k < a.frameCount * 2 + 3; k++) {
    const f = p.decodeNext(pfb);
    const ref = frames[f];
    for (let q = 0; q < N; q++) if (pfb[q] !== ref[q]) { playerMismatch++; break; }
  }
  // random seeks
  for (let k = 0; k < 40; k++) {
    const n = Math.floor(Math.random() * a.frameCount);
    p.seek(n, pfb);
    const ref = frames[n];
    for (let q = 0; q < N; q++) if (pfb[q] !== ref[q]) { playerMismatch++; break; }
  }
  if (errs.length || playerMismatch) fail++;
  rows.push({ name, frames: a.frameCount, nRecords: a.header.nRecords, fps: a.fps, hasLD: a.header.hasLastDelta, ldValid: a.header.lastDeltaValid,
    empty, ids: [...ids].map((x) => x.toString(16)).join(), flags: [...flags].join(), words: [...words].join(), fullPix, maxPix,
    loopDiffPx: loopEq, playerMismatch, errs: errs.slice(0, 3).join('; ') });
}
console.table(rows);
console.log(fail ? `${fail} FAILED` : 'all OK');
process.exit(fail ? 1 : 0);
