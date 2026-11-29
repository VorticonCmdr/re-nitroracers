// Autocorrelation F0 (in samples) over windows; prints period and Hz at 11025/22050.
import fs from 'node:fs';
import { parseRawPcm } from '../../src/formats/pcm.js';
const [file, from = 0, to] = process.argv.slice(2);
const p = parseRawPcm(fs.readFileSync(file));
const s = p.samples;
const W = 1024;
const end = to ? +to : s.length - W;
for (let o = +from; o + W <= Math.min(end + W, s.length); o += 1024) {
  let e = 0; for (let i = 0; i < W; i++) e += (s[o + i] - p.dcOffset) ** 2;
  if (e / W < 1e-4) continue;
  let best = 0, bl = 0; const r0 = e;
  for (let lag = 20; lag < 400; lag++) {
    let r = 0; for (let i = 0; i < W - lag; i++) r += (s[o + i] - p.dcOffset) * (s[o + i + lag] - p.dcOffset);
    r /= r0 * (W - lag) / W; if (r > best) { best = r; bl = lag; }
  }
  console.log(`@${o} (${(o / 11025).toFixed(2)}s) lag=${bl} corr=${best.toFixed(2)} -> ${(11025 / bl).toFixed(1)}Hz@11k / ${(22050 / bl).toFixed(1)}Hz@22k`);
}
