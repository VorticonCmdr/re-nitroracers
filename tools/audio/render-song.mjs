// Offline render of TEST.HMP / TEST.HMI with the FM synth -> extracted/audio/*.wav + level/pitch checks.
import fs from 'node:fs';
import path from 'node:path';
import { parseHmiSong } from '../../src/formats/hmp.js';
import { parseBnk } from '../../src/formats/bnk.js';
import { renderSong, FmRenderer } from '../../src/audio/fm-synth.js';
import { toWav } from '../../src/formats/pcm.js';

const root = path.resolve(import.meta.dirname, '../..');
const g = (f) => new Uint8Array(fs.readFileSync(path.join(root, 'game/NITRO', f)));
const banks = { melodic: parseBnk(g('MELODIC.BNK')), drum: parseBnk(g('DRUM.BNK')) };
fs.mkdirSync(path.join(root, 'extracted/audio'), { recursive: true });

// 1) pitch check: one sustained note per used program, autocorrelation F0
function f0(s, sr) {
  const W = 4096, o = Math.floor(sr * 0.3); let best = 0, bl = 0;
  for (let lag = Math.floor(sr / 1000); lag < sr / 30; lag++) {
    let r = 0, e1 = 0, e2 = 0;
    for (let i = 0; i < W; i++) { r += s[o + i] * s[o + i + lag]; e1 += s[o + i] ** 2; e2 += s[o + i + lag] ** 2; }
    r /= Math.sqrt(e1 * e2) || 1; if (r > best + 1e-3) { best = r; bl = lag; } if (best > 0.95 && r < best - 0.2) break;
  }
  return { hz: sr / bl, corr: best };
}
for (const [prog, note] of [[38, 45], [62, 60], [51, 57], [29, 52], [103, 72], [52, 64]]) {
  const song = { ticksPerSecond: 120, duration: 1, tracks: [{ devices: [], events: [
    { tick: 0, type: 'program', channel: 0, program: prog }, { tick: 0, type: 'noteOn', channel: 0, note, velocity: 127 },
    { tick: 110, type: 'noteOff', channel: 0, note, velocity: 0 }] }] };
  const r = renderSong(song, banks, { tail: 0.2 });
  const { hz, corr } = f0(r.samples, r.sampleRate);
  const exp = 440 * 2 ** ((note - 69) / 12);
  console.log(`prog ${prog} ${banks.melodic.instruments[prog].name.padEnd(9)} note ${note}: expected ${exp.toFixed(1)} Hz, measured ${hz.toFixed(1)} Hz (corr ${corr.toFixed(2)}) peak ${r.peak.toFixed(2)}`);
}

// 2) full songs
for (const f of ['TEST.HMP', 'TEST.HMI']) {
  const song = parseHmiSong(g(f));
  const t0 = performance.now();
  const r = renderSong(song, banks, {});
  const ms = performance.now() - t0;
  const sr = r.sampleRate, s = r.samples;
  let clip = 0; for (const v of s) if (Math.abs(v) >= 1) clip++;
  const secs = []; for (let k = 0; k + sr <= s.length; k += sr) { let e = 0; for (let i = k; i < k + sr; i++) e += s[i] * s[i]; secs.push((10 * Math.log10(e / sr + 1e-12)).toFixed(0)); }
  console.log(`${f}: ${(s.length / sr).toFixed(2)} s @ ${sr} Hz, render ${ms.toFixed(0)} ms, peak ${r.peak.toFixed(3)}, clipped ${clip}, voices stolen ${r.stolen}, notes without patch ${r.skipped}`);
  console.log('  RMS dBFS per second:', secs.join(' '));
  fs.writeFileSync(path.join(root, 'extracted/audio', f.replace('.', '_') + '_fm.wav'), toWav({ channels: 1, length: s.length, sampleRate: sr, samples: s }));
}
