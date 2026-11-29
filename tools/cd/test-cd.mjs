#!/usr/bin/env node
// Node test of src/cd/* against the real game/CD/NITRO.bin. Run: node tools/cd/test-cd.mjs [--http] [--tree out.txt]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openCd, openIso, computePeaks, readPCM, findSilence, levels, peaksFromPCM, createHttpSource, withBlockCache } from '../../src/cd/index.js';
import { createFileSource } from '../../src/cd/source-node.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BIN = path.join(ROOT, 'game/CD/NITRO.bin');
const CUE = fs.readFileSync(path.join(ROOT, 'game/CD/NITRO.cue'), 'latin1');
const INSTALLED = path.join(ROOT, 'game/NITRO');
const args = process.argv.slice(2);
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const t0 = Date.now();

const src = await createFileSource(BIN);
const cd = await openCd(withBlockCache(src), CUE);

// --- cue
assert.equal(cd.tracks.length, 17);
assert.equal(cd.tracks[0].type, 'MODE2/2352');
assert.equal(cd.tracks.at(-1).endLba, 232582);
assert.equal(cd.tracks[1].startLba, 34298);
console.log('cue OK:', cd.tracks.map((t) => `${t.number}:${t.startMSF}+${t.lengthMSF}`).join(' '));

// --- iso
const iso = cd.iso;
console.log(`iso: vol="${iso.volumeId}" sys="${iso.systemId}" space=${iso.volumeSpaceSectors} sectorSize=${iso.sectorSize} XA=${iso.isXA} joliet=${iso.hasJoliet} names=${iso.nameMode} rockRidge=${iso.rockRidge} descriptors=${JSON.stringify(iso.descriptors)}`);
const files = await iso.walk();
const dirs = (await iso.walk({ includeDirs: true })).filter((e) => e.isDir);
console.log(`iso: ${files.length} files, ${dirs.length} dirs, ${files.reduce((a, f) => a + f.size, 0)} bytes`);
const isoPrimary = await openIso(src, { joliet: false });
const pFiles = await isoPrimary.walk();
const nameDiffs = files.filter((f, i) => f.path !== pFiles[i]?.path);
console.log(`joliet vs primary names: ${nameDiffs.length} differ`, nameDiffs.slice(0, 5).map((f) => f.path));

// --- compare with installed dir (sha1 of every file)
const installedList = [];
(function rec(d, rel) { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), r = rel ? `${rel}/${n}` : n; fs.statSync(p).isDirectory() ? rec(p, r) : installedList.push(r); } })(INSTALLED, '');
const instMap = new Map(installedList.filter((r) => !r.endsWith('.DS_Store')).map((r) => [r.toUpperCase(), r]));
let same = 0; const differ = [], cdOnly = [];
for (const f of files) {
  const data = await iso.readFile(f);
  assert.equal(data.length, f.size);
  f.sha1 = sha1(data);
  const inst = instMap.get(f.path.toUpperCase());
  if (!inst) { cdOnly.push(f); continue; }
  instMap.delete(f.path.toUpperCase());
  if (sha1(fs.readFileSync(path.join(INSTALLED, inst))) === f.sha1) same++; else differ.push(f.path);
}
console.log(`compare: ${same} identical (sha1), differ: ${JSON.stringify(differ)}, CD-only: ${cdOnly.length}, installed-only: ${JSON.stringify([...instMap.values()])}`);
console.log(`form2 sectors encountered while reading all files: ${iso.form2Sectors}`);

// --- README titles parsed at runtime from the CD
assert.ok(cd.listing, 'README.TXT on CD');
console.log('titles:', cd.audioTracks.map((t) => `${t.number} ${t.title} [${t.credits}]`).join(' | '));
assert.equal(cd.audioTracks[0].title, 'Accelerator');

// --- audio: byte order, levels, silence, peaks
for (const t of cd.audioTracks) {
  const pcm = await readPCM(src, t, 44100 * 30, 44100); // 1 s at 0:30 (or less for short tracks)
  const p2 = pcm.length ? pcm : await readPCM(src, t, 0, 44100);
  let dLE = 0; for (let i = 2; i < p2.length; i += 2) dLE += Math.abs(p2[i] - p2[i - 2]);
  const lv = levels(p2);
  const sil = await findSilence(src, t);
  console.log(`audio ${t.number}: rms ${lv.rms.toFixed(3)} peak ${lv.peak.toFixed(3)} smooth ${(dLE / (p2.length / 2) / (lv.rms * 32768)).toFixed(3)} silence lead ${(sil.leadFrames / 44100).toFixed(3)}s trail ${(sil.trailFrames / 44100).toFixed(3)}s`);
  assert.ok(lv.rms > 0.01, 'not silent');
}
const corr = (a, b) => { const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n; let s = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return s / Math.sqrt(da * db); };
for (const tn of [2, 9]) {
  const tr = cd.audioTracks.find((t) => t.number === tn);
  let t1 = Date.now();
  const approx = await computePeaks(src, tr, { points: 1000 });
  const approxMs = Date.now() - t1; t1 = Date.now();
  const exact = await computePeaks(src, tr, { points: 1000, mode: 'exact' });
  console.log(`peaks track ${tn} (file source): sampled ${approx.bytesRead} B ${approxMs} ms, exact ${exact.bytesRead} B ${Date.now() - t1} ms; corr rms ${corr(approx.rms, exact.rms).toFixed(3)} peak ${corr(approx.peak, exact.peak).toFixed(3)}`);
  assert.ok(approx.peak.every((v, i) => v <= exact.peak[i] + 1e-6));
  assert.ok(corr(approx.rms, exact.rms) > 0.9);
  const pcmAll = await readPCM(src, tr, 0, Infinity);
  const ref = peaksFromPCM(pcmAll, 1000);
  assert.ok(ref.every((v, i) => Math.abs(v - exact.peak[i]) < 1e-6), 'exact streaming == in-memory peaks');
}

// --- HTTP Range source
if (args.includes('--http')) {
  const server = http.createServer((req, res) => {
    const size = src.size;
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
    if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes' }); return res.end(); }
    if (!m) { res.writeHead(416); return res.end(); }
    const s = +m[1], e = +m[2];
    res.writeHead(206, { 'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': e - s + 1 });
    fs.createReadStream(BIN, { start: s, end: e }).pipe(res);
  });
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/game/CD/NITRO.bin`;
  const hs = await createHttpSource(url);
  const hcd = await openCd(hs, CUE);
  const readme = await hcd.iso.readFile('README.TXT');
  const pdf = await hcd.iso.readFile('DOCS/NITRO.PDF');
  assert.equal(sha1(pdf), files.find((f) => f.path.toUpperCase() === 'DOCS/NITRO.PDF').sha1);
  let t1 = Date.now();
  const hp = await computePeaks(hs, hcd.audioTracks[0], { points: 1000 });
  const sampledMs = Date.now() - t1; t1 = Date.now();
  const he = await computePeaks(hs, hcd.audioTracks[0], { points: 1000, mode: 'exact' });
  console.log(`http OK: size ${hs.size}, README ${readme.length} B, NITRO.PDF sha1 match, titles ${hcd.audioTracks.length}; peaks over HTTP localhost: sampled ${sampledMs} ms, exact ${Date.now() - t1} ms (${he.bytesRead} B)`);
  server.close();
}

// --- optional tree dump
const ti = args.indexOf('--tree');
if (ti >= 0) {
  const lines = [];
  const dirSize = (n) => (n.isDir ? n.children.reduce((a, c) => a + dirSize(c), 0) : n.size);
  const count = (n) => (n.isDir ? n.children.reduce((a, c) => a + count(c), 0) : 1);
  const tree = await iso.tree();
  const shaOf = new Map(files.map((f) => [f.path, f.sha1]));
  const onlyCd = new Set(cdOnly.map((f) => f.path));
  (function pr(n, depth) {
    for (const c of n.children) {
      if (c.isDir) { lines.push(`${'  '.repeat(depth)}${c.name}/  (${count(c)} files, ${dirSize(c)} bytes, LBA ${c.lba})`); pr(c, depth + 1); }
      else lines.push(`${'  '.repeat(depth)}${c.name.padEnd(14)} ${String(c.size).padStart(9)}  LBA ${String(c.lba).padStart(5)}  ${shaOf.get(c.path)}${onlyCd.has(c.path) ? '  [CD-only]' : differ.includes(c.path) ? '  [differs from installed]' : ''}`);
    }
  })(tree, 0);
  fs.writeFileSync(args[ti + 1], `ISO9660 tree of game/CD/NITRO.bin track 1 (volume ${iso.volumeId}); size, start LBA (track-relative), sha1.\n${files.length} files, ${dirs.length} dirs, ${files.reduce((a, f) => a + f.size, 0)} bytes. Generated by tools/cd/test-cd.mjs --tree\n\n` + lines.join('\n') + '\n');
  console.log(`tree written to ${args[ti + 1]}`);
}
await src.close();
console.log(`ALL OK in ${Date.now() - t0} ms`);
