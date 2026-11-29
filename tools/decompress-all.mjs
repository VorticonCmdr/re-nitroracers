#!/usr/bin/env node
// Decompress every LZSS-compressed "*_" asset under game/NITRO into extracted/,
// mirroring the directory tree and dropping the trailing "_" of the extension
// (TITLE.LB_ -> extracted/PICTURES/TITLE.LB). InstallShield *.EX_ files are skipped.
// Usage: node tools/decompress-all.mjs [srcDir=game/NITRO] [outDir=extracted]
import fs from 'node:fs';
import path from 'node:path';
import { decompress, isCompressed } from '../src/formats/lz.js';

const src = process.argv[2] || 'game/NITRO';
const out = process.argv[3] || 'extracted';

function* walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

let n = 0, bytes = 0, skipped = 0;
for (const p of walk(src)) {
  if (!p.endsWith('_')) continue;
  const data = new Uint8Array(fs.readFileSync(p));
  if (!isCompressed(data, path.basename(p))) { skipped++; console.log(`skip ${p}`); continue; }
  const dec = decompress(data);
  const dst = path.join(out, path.relative(src, p)).replace(/_$/, '');
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, dec);
  n++; bytes += dec.length;
}
console.log(`decompressed ${n} files (${(bytes / 1048576).toFixed(1)} MiB) into ${out}/, skipped ${skipped}`);
