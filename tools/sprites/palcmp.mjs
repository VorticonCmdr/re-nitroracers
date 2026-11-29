import fs from 'node:fs';
import { cmap, EX } from './lib.mjs';
const list = [...fs.readdirSync(EX + '/TRACKS').map((f) => 'TRACKS/' + f), ...fs.readdirSync(EX + '/PICTURES').map((f) => 'PICTURES/' + f), ...fs.readdirSync(EX + '/MASKS').slice(0,2).map((f) => 'MASKS/' + f)].filter(f=>f.endsWith('.LB'));
const ref = cmap('TRACKS/TRACK01.LB');
const eqRange = (a, b, s, e) => { let n = 0; for (let i = s; i < e; i++) if (a[i*3]===b[i*3]&&a[i*3+1]===b[i*3+1]&&a[i*3+2]===b[i*3+2]) n++; return n; };
for (const f of list) {
  const p = cmap(f);
  console.log(f.padEnd(24), p.length, '0-127 same as T01:', eqRange(p, ref, 0, 128), ' 128-191:', eqRange(p, ref, 128, 192), ' 192-255:', eqRange(p, ref, 192, 256), ' c0=', [...p.slice(0,3)].join(','));
}
