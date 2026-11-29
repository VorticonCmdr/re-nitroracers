#!/usr/bin/env node
// Rigorous verification of the Nitro Racers LZSS format against every *_ file.
// Usage: node tools/verify-lz.mjs [game/NITRO]
import fs from 'node:fs';
import path from 'node:path';
import { decompress, uncompressedSize } from '../src/formats/lz.js';

const root = process.argv[2] || 'game/NITRO';

function* walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

// Instrumented reference decoder: returns stats about the stream.
function analyse(src) {
  const size = uncompressedSize(src);
  const written = new Uint8Array(4096); // ring slots ever written
  let r = 4096 - 18, ip = 4, op = 0, flags = 0;
  let literals = 0, matches = 0, preWindowRefs = 0, maxLen = 0, minLen = 99, overlapping = 0;
  const lenHist = new Array(19).fill(0);
  while (op < size) {
    flags >>>= 1;
    if (!(flags & 0x100)) flags = src[ip++] | 0xff00;
    if (flags & 1) { ip++; op++; literals++; written[r] = 1; r = (r + 1) & 4095; }
    else {
      const b0 = src[ip++], b1 = src[ip++];
      let pos = b0 | ((b1 & 0xf0) << 4);
      const len = (b1 & 15) + 3;
      matches++; lenHist[len]++; maxLen = Math.max(maxLen, len); minLen = Math.min(minLen, len);
      const dist = (r - pos) & 4095;
      if (dist < len && dist !== 0) overlapping++;
      for (let k = 0; k < len && op < size; k++) {
        if (!written[pos]) preWindowRefs++;
        written[r] = 1; pos = (pos + 1) & 4095; r = (r + 1) & 4095; op++;
      }
    }
  }
  // Remaining flag bits in the last flag byte must be unused; trailing bytes after ip?
  return { size, consumed: ip, trailing: src.length - ip, literals, matches, preWindowRefs, minLen, maxLen, overlapping, lenHist };
}

const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const le16 = (b, o) => b[o] | (b[o + 1] << 8);
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

function checkIff(d) {
  if (fourcc(d, 0) !== 'FORM') return null;
  const formLen = be32(d, 4);
  if (formLen + 8 !== d.length) return `FORM len ${formLen}+8 != ${d.length}`;
  let o = 12; const chunks = [];
  while (o < d.length) {
    if (o + 8 > d.length) return `truncated chunk header at ${o}`;
    const id = fourcc(d, o), len = be32(d, o + 4);
    chunks.push(id);
    o += 8 + len + (len & 1);
  }
  if (o !== d.length) return `chunks overrun: ${o} vs ${d.length}`;
  return `ok ${fourcc(d, 8)} [${chunks.join(',')}]`;
}

function checkLpf(d) {
  if (fourcc(d, 0) !== 'LPF ') return null;
  const nLps = le16(d, 6), nRecords = le32(d, 8), lpfOff = le16(d, 14);
  if (fourcc(d, 16) !== 'ANIM') return 'no ANIM content type';
  const w = le16(d, 20), h = le16(d, 22), nFrames = le32(d, 64), fps = le16(d, 68);
  // LP descriptor table at 0x500: 256 * {u16 baseRecord, u16 nRecords, u16 nBytes}
  let recs = 0, problems = [], covered = [];
  for (let i = 0; i < nLps; i++) {
    const t = 0x500 + i * 6;
    const base = le16(d, t), n = le16(d, t + 2), nBytes = le16(d, t + 4);
    covered.push([base, n]);
    recs += n;
    const page = 0xb00 + i * 0x10000;
    if (page + 6 > d.length) { problems.push(`lp${i} page beyond EOF`); continue; }
    // page header (8 bytes) repeats the descriptor + u16 extra, then u16 record sizes
    if (le16(d, page) !== base || le16(d, page + 2) !== n || le16(d, page + 4) !== nBytes) problems.push(`lp${i} page hdr mismatch`);
    let sum = 0; for (let k = 0; k < n; k++) sum += le16(d, page + 8 + k * 2);
    if (sum !== nBytes) problems.push(`lp${i} record sizes ${sum}!=${nBytes}`);
    if (page + 8 + 2 * n + nBytes > d.length) problems.push(`lp${i} data beyond EOF`);
  }
  // LPs are not stored in record order (DPaint inserts/splits pages); they must tile 0..recs-1 exactly
  covered.sort((a, b) => a[0] - b[0]);
  let next = 0; for (const [b, n] of covered) { if (b !== next) problems.push(`record gap/overlap at ${b} (expected ${next})`); next = b + n; }
  if (recs !== nRecords && recs !== nRecords + 1) problems.push(`total records ${recs} vs ${nRecords}`);
  return `${problems.length ? 'BAD ' + problems.slice(0, 3).join('; ') : 'ok'} ${w}x${h} lps=${nLps} records=${nRecords} frames=${nFrames} fps=${fps} lpfOff=${lpfOff}`;
}

let total = 0, fails = 0, inBytes = 0, outBytes = 0, pre = 0;
const lenHist = new Array(19).fill(0);
let L = 0, M = 0;
for (const p of walk(root)) {
  if (!p.endsWith('_')) continue;
  const rel = path.relative(root, p);
  const src = new Uint8Array(fs.readFileSync(p));
  if (/\.EX_$/i.test(p)) { console.log(`SKIP ${rel} (InstallShield, not LZSS)`); continue; }
  total++;
  let line = rel.padEnd(24);
  try {
    const out = decompress(src);
    const a = analyse(src);
    inBytes += src.length; outBytes += out.length; pre += a.preWindowRefs; L += a.literals; M += a.matches;
    a.lenHist.forEach((v, i) => (lenHist[i] += v));
    const sizeOk = out.length === a.size;
    const struct = checkIff(out) ?? checkLpf(out) ?? '-';
    const bad = !sizeOk || a.trailing < 0 || a.trailing > 0 || struct.startsWith('BAD') || /!=|overrun|truncated/.test(struct);
    if (bad) fails++;
    line += `${bad ? 'FAIL' : 'ok  '} in=${src.length} out=${out.length} trailing=${a.trailing} preWin=${a.preWindowRefs} ${struct}`;
  } catch (e) { fails++; line += 'FAIL ' + e.message; }
  console.log(line);
}
console.log(`\n${total} LZSS files, ${fails} failures; ${inBytes} -> ${outBytes} bytes (ratio ${(inBytes / outBytes * 100).toFixed(1)}%)`);
console.log(`literals=${L} matches=${M} matches touching never-written (zero) window=${pre} bytes`);
console.log('match length histogram:', lenHist.map((v, i) => (i >= 3 ? `${i}:${v}` : null)).filter(Boolean).join(' '));
process.exit(fails ? 1 : 0);
