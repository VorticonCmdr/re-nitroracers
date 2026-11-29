// Parse TEST.HMP + TEST.HMI, compare note content, write SMF to extracted/audio/, walk the SMF back.
import fs from 'node:fs';
import path from 'node:path';
import { parseHmiSong, toStandardMidi, songNotes, DEVICE_FM, DEVICE_NAMES } from '../../src/formats/hmp.js';

const root = path.resolve(import.meta.dirname, '../..');
const out = path.join(root, 'extracted/audio');
fs.mkdirSync(out, { recursive: true });
const songs = {};
for (const f of ['TEST.HMP', 'TEST.HMI']) {
  const s = parseHmiSong(new Uint8Array(fs.readFileSync(path.join(root, 'game/NITRO', f))));
  songs[f] = s;
  console.log(`${f}: ${s.format} v${s.version} tps=${s.ticksPerSecond} tracks=${s.tracks.length} duration=${s.duration.toFixed(2)}s songLengthSec=${s.songLengthSec ?? '-'}`);
  for (const t of s.tracks) {
    const c = {}; for (const e of t.events) c[e.type] = (c[e.type] || 0) + 1;
    const progs = t.events.filter((e) => e.type === 'program').map((e) => e.program);
    const ccs = [...new Set(t.events.filter((e) => e.type === 'controller').map((e) => e.controller))];
    console.log(`  t${t.index} ch${t.channel} dev[${t.devices.map((d) => DEVICE_NAMES[d] || d.toString(16)).join(',')}] "${t.name}" prog=${progs} cc=${ccs} ${JSON.stringify(c)} end=${t.endTick}`);
  }
  const smf = toStandardMidi(s);
  fs.writeFileSync(path.join(out, f.replace('.', '_') + '.mid'), smf);
  fs.writeFileSync(path.join(out, f.replace('.', '_') + '_fm.mid'), toStandardMidi(s, { device: DEVICE_FM }));
  // SMF walk
  const dv = new DataView(smf.buffer);
  let p = 14, ntr = 0, nnotes = 0;
  if (String.fromCharCode(...smf.subarray(0, 4)) !== 'MThd') throw new Error('MThd');
  while (p < smf.length) {
    if (String.fromCharCode(...smf.subarray(p, p + 4)) !== 'MTrk') throw new Error('MTrk at ' + p);
    const len = dv.getUint32(p + 4); let q = p + 8; const end = q + len; let rs = 0, eot = false;
    while (q < end) {
      let v = 0, c; do { c = smf[q++]; v = (v << 7) | (c & 0x7f); } while (c & 0x80);
      let st = smf[q]; if (st & 0x80) q++; else st = rs;
      if (st === 0xff) { const t = smf[q++]; let l = 0; do { c = smf[q++]; l = (l << 7) | (c & 0x7f); } while (c & 0x80); q += l; if (t === 0x2f) eot = true; }
      else if (st === 0xf0) { let l = 0; do { c = smf[q++]; l = (l << 7) | (c & 0x7f); } while (c & 0x80); q += l; }
      else { rs = st; if ((st & 0xf0) === 0x90 && smf[q + 1]) nnotes++; q += ((st & 0xf0) === 0xc0 || (st & 0xf0) === 0xd0) ? 1 : 2; }
    }
    if (q !== end || !eot) throw new Error('track walk mismatch');
    p = end; ntr++;
  }
  console.log(`  SMF ok: ${smf.length} bytes, ${ntr} MTrk, ${nnotes} note-ons`);
}
// compare HMP vs HMI note content per channel
const a = songNotes(songs['TEST.HMP']), b = songNotes(songs['TEST.HMI']);
const byCh = (ns) => { const m = {}; for (const n of ns) (m[n.channel] ||= []).push(n); return m; };
const A = byCh(a), B = byCh(b);
for (const ch of new Set([...Object.keys(A), ...Object.keys(B)])) {
  const x = A[ch] || [], y = B[ch] || [];
  let same = 0, dStart = 0, dEnd = 0;
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i].note === y[i].note) same++;
    dStart = Math.max(dStart, Math.abs(x[i].start - y[i].start));
    dEnd = Math.max(dEnd, Math.abs((x[i].end - x[i].start) - (y[i].end - y[i].start)));
  }
  console.log(`ch${ch}: HMP ${x.length} notes, HMI ${y.length} notes, same pitch ${same}, max |Δstart| ${(dStart * 1000).toFixed(1)} ms, max |Δdur| ${(dEnd * 1000).toFixed(1)} ms`);
}
