// Analyse SFX/*.RAW: stereo test, spectral rolloff, pitch, loop seam. Node only.
// usage: node tools/audio/analyze-sfx.mjs [--wav RATE]   (WAVs go to extracted/audio/)
import fs from 'node:fs';
import path from 'node:path';
import { parseRawPcm, toWav } from '../../src/formats/pcm.js';

const root = path.resolve(import.meta.dirname, '../../game/NITRO');
const files = [...fs.readdirSync(path.join(root, 'SFX')).map((f) => 'SFX/' + f), 'MENU.RAW', 'TEST.RAW']
  .filter((f) => /\.RAW$/i.test(f));
const wavRate = process.argv.includes('--wav') ? +process.argv[process.argv.indexOf('--wav') + 1] : 0;

function fftMag(x) { // radix-2, returns |X|^2 for N/2 bins
  const N = x.length, re = Float64Array.from(x), im = new Float64Array(N);
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k), u = i + k, v = u + len / 2;
      const tr = re[v] * c - im[v] * s, ti = re[v] * s + im[v] * c;
      re[v] = re[u] - tr; im[v] = im[u] - ti; re[u] += tr; im[u] += ti;
    }
  }
  const m = new Float64Array(N / 2); for (let i = 0; i < N / 2; i++) m[i] = re[i] ** 2 + im[i] ** 2; return m;
}
function avgSpectrum(s, N = 1024) {
  const acc = new Float64Array(N / 2); let frames = 0;
  for (let o = 0; o + N <= s.length; o += N / 2) {
    const w = new Float64Array(N); let e = 0;
    for (let i = 0; i < N; i++) { w[i] = s[o + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); e += w[i] ** 2; }
    if (e < 1e-4) continue;
    const m = fftMag(w); for (let i = 0; i < N / 2; i++) acc[i] += m[i]; frames++;
  }
  return { acc, frames };
}
const rows = [];
const total = new Float64Array(512);
for (const f of files) {
  const b = fs.readFileSync(path.join(root, f));
  const p = parseRawPcm(b);
  const s = p.samples.map((v) => v - p.dcOffset);
  let d1 = 0, d2 = 0; for (let i = 2; i < s.length; i++) { d1 += (s[i] - s[i - 1]) ** 2; d2 += (s[i] - s[i - 2]) ** 2; }
  const { acc } = avgSpectrum(s);
  let tot = 0; for (const v of acc) tot += v; let c = 0, r95 = 0, r99 = 0;
  for (let i = 0; i < acc.length; i++) { c += acc[i]; if (!r95 && c >= 0.95 * tot) r95 = i; if (!r99 && c >= 0.99 * tot) r99 = i; total[i] += acc[i] / (tot || 1); }
  // energy in top 10% of band (dB rel. peak band)
  let pk = 0; for (const v of acc) pk = Math.max(pk, v);
  let top = 0; for (let i = 460; i < 512; i++) top += acc[i]; top /= 52;
  rows.push({ f, bytes: b.length, d1d2: +(d1 / d2).toFixed(3), r95: +(r95 / 512).toFixed(3), r99: +(r99 / 512).toFixed(3),
    topdB: +(10 * Math.log10(top / pk + 1e-20)).toFixed(1), loop: +p.loopScore.toFixed(2), peak: +p.peak.toFixed(2), rms: +p.rms.toFixed(3),
    first: b[0], last: b[b.length - 1] });
  if (wavRate) {
    fs.mkdirSync(path.resolve(import.meta.dirname, '../../extracted/audio'), { recursive: true });
    fs.writeFileSync(path.resolve(import.meta.dirname, '../../extracted/audio', path.basename(f, '.RAW') + `_${wavRate}.wav`), toWav(parseRawPcm(b, { sampleRate: wavRate })));
  }
}
console.table(rows);
let tt = 0; for (const v of total) tt += v;
const line = []; for (let i = 0; i < 512; i += 32) { let e = 0; for (let k = i; k < i + 32; k++) e += total[k]; line.push((10 * Math.log10(e / tt)).toFixed(1)); }
console.log('aggregate spectrum per 1/16 of Nyquist (dB share):', line.join(' '));
