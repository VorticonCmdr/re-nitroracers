#!/usr/bin/env node
// Analysis/dev tool: inventory every file under game/NITRO using the same
// runtime detection the viewer uses (src/formats/detect.js).
// Output: extracted/manifest.json (gitignored; the viewer does NOT depend on it -
// it builds its inventory at runtime). Also prints per-dir / per-extension summaries.
// Usage: node tools/build-manifest.mjs [srcDir=game/NITRO] [out=extracted/manifest.json]
import fs from 'node:fs';
import path from 'node:path';
import { describe } from '../src/formats/detect.js';

const src = process.argv[2] || 'game/NITRO';
const outFile = process.argv[3] || 'extracted/manifest.json';

function* walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

const files = [];
for (const p of walk(src)) {
  const rel = path.relative(src, p).split(path.sep).join('/');
  const raw = new Uint8Array(fs.readFileSync(p));
  let d;
  try { d = describe(raw, rel); } catch (e) { d = { kind: 'error', label: e.message, size: raw.length }; }
  files.push({
    path: rel,
    dir: path.dirname(rel) === '.' ? '' : path.dirname(rel),
    name: path.basename(rel),
    ext: d.ext,
    size: raw.length,
    compressed: d.compressed || false,
    uncompressedSize: d.uncompressedSize,
    kind: d.kind,
    label: d.label,
    magic: d.magic,
    info: d.info && Object.keys(d.info).length ? d.info : undefined,
  });
}

const manifest = { generated: new Date().toISOString(), root: src, count: files.length, files };
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(manifest, null, 1));

const byDir = {}, byExt = {};
for (const f of files) {
  (byDir[f.dir || '(root)'] ??= { n: 0, size: 0 }).n++; byDir[f.dir || '(root)'].size += f.size;
  const k = f.ext || '(none)';
  (byExt[k] ??= { n: 0, kinds: new Set() }).n++; byExt[k].kinds.add(f.kind);
}
console.log(`${files.length} files -> ${outFile}`);
for (const [d, v] of Object.entries(byDir)) console.log(`  ${d.padEnd(10)} ${String(v.n).padStart(4)} files ${String(v.size).padStart(10)} bytes`);
for (const [e, v] of Object.entries(byExt)) console.log(`  .${e.padEnd(5)} ${String(v.n).padStart(4)}  ${[...v.kinds].join(', ')}`);
