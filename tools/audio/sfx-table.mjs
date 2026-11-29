// Print the per-file SFX markdown table used in docs/findings/audio.md.
import fs from 'node:fs';
import path from 'node:path';
import { parseRawPcm } from '../../src/formats/pcm.js';
import { sfxMeta } from '../../src/formats/sfx-meta.js';
const root = path.resolve(import.meta.dirname, '../../game/NITRO');
const files = [...fs.readdirSync(path.join(root, 'SFX')).map((f) => 'SFX/' + f), 'MENU.RAW', 'TEST.RAW'];
console.log('| File | Bytes | Set/slot | Rate | Duration | Label | Category | Peak | Loop seam score | Conf. |');
console.log('|---|---:|---|---:|---:|---|---|---:|---:|---|');
for (const f of files) {
  const m = sfxMeta(f);
  const p = parseRawPcm(fs.readFileSync(path.join(root, f)), { sampleRate: m.rate });
  console.log(`| ${f} | ${p.length} | ${m.set}${m.slot != null ? '/' + m.slot : ''} | ${m.rate} | ${p.duration.toFixed(2)} s | ${m.label} | ${m.category} | ${p.peak.toFixed(2)} | ${p.loopScore.toFixed(2)} | ${m.confidence} |`);
}
