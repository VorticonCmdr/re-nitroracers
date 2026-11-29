#!/usr/bin/env node
// Extract the ISO9660 filesystem from CD track 1 (MODE2/2352, CD-ROM XA / CD-Bridge)
// of game/CD/NITRO.bin into extracted/cd/. No npm deps.
//
// Raw sector layout (2352 bytes): 12 sync + 4 header (MSF, mode=2) + 8 subheader
// (file, channel, submode, coding, repeated). Submode bit 0x20 = Form 2.
//   Form 1: 2048 bytes user data at offset 24 (+ EDC/ECC)
//   Form 2: 2324 bytes user data at offset 24 (XA audio/video streams)
// Files whose sectors are Form 2 are written as raw 2352-byte sectors
// (*.raw2352 alongside) in addition to the 2324-byte payload, because their
// ISO directory size counts 2048-byte units.
//
// Usage: node tools/cd/extract-data.mjs [bin] [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BIN = process.argv[2] || path.join(ROOT, 'game/CD/NITRO.bin');
const OUT = process.argv[3] || path.join(ROOT, 'extracted/cd');
const RAW = 2352;

const fd = fs.openSync(BIN, 'r');
function rawSector(lba) {
  const b = Buffer.alloc(RAW);
  fs.readSync(fd, b, 0, RAW, lba * RAW);
  return b;
}
function sectorInfo(lba) {
  const b = rawSector(lba);
  const mode = b[15];
  if (mode === 1) return { form: 1, data: b.subarray(16, 16 + 2048), raw: b };
  const submode = b[18];
  const form2 = (submode & 0x20) !== 0;
  return { form: form2 ? 2 : 1, submode, data: b.subarray(24, 24 + (form2 ? 2324 : 2048)), raw: b };
}
const userData = (lba) => sectorInfo(lba).data.subarray(0, 2048);

function readExtent(lba, size) {
  const n = Math.ceil(size / 2048);
  const parts = [];
  let form2 = 0;
  for (let i = 0; i < n; i++) {
    const s = sectorInfo(lba + i);
    if (s.form === 2) form2++;
    parts.push(s.data);
  }
  return { parts, form2, n };
}

function parseDirRecord(buf, off) {
  const len = buf[off];
  if (!len) return null;
  const extent = buf.readUInt32LE(off + 2);
  const size = buf.readUInt32LE(off + 10);
  const d = buf.subarray(off + 18, off + 25);
  const date = new Date(Date.UTC(1900 + d[0], d[1] - 1, d[2], d[3], d[4], d[5]));
  const flags = buf[off + 25];
  const nameLen = buf[off + 32];
  const nameRaw = buf.subarray(off + 33, off + 33 + nameLen);
  let name;
  if (nameLen === 1 && nameRaw[0] === 0) name = '.';
  else if (nameLen === 1 && nameRaw[0] === 1) name = '..';
  else name = nameRaw.toString('latin1').replace(/;\d+$/, '').replace(/\.$/, '');
  // System use area: CD-XA attributes (signature 'XA' at +6)
  let sysStart = off + 33 + nameLen + (nameLen % 2 === 0 ? 1 : 0);
  let xa = null;
  if (sysStart + 14 <= off + len && buf.toString('latin1', sysStart + 6, sysStart + 8) === 'XA') {
    const attr = buf.readUInt16BE(sysStart + 4);
    xa = { attr, form1: !!(attr & 0x0800), form2: !!(attr & 0x1000), interleaved: !!(attr & 0x2000), cdda: !!(attr & 0x4000), dir: !!(attr & 0x8000) };
  }
  return { len, extent, size, date, isDir: !!(flags & 2), name, xa };
}

const pvd = userData(16);
if (pvd.toString('latin1', 1, 6) !== 'CD001') throw new Error('No PVD at sector 16');
const volId = pvd.toString('latin1', 40, 72).trim();
const sysId = pvd.toString('latin1', 8, 40).trim();
const volSpace = pvd.readUInt32LE(80);
const rootRec = parseDirRecord(pvd, 156);
console.log(`Volume "${volId}" system "${sysId}" volume space ${volSpace} sectors`);

const manifest = [];
function walk(rec, rel) {
  const { parts } = readExtent(rec.extent, rec.size);
  const buf = Buffer.concat(parts.map((p) => p.subarray(0, 2048))).subarray(0, rec.size);
  let off = 0;
  while (off < buf.length) {
    if (buf[off] === 0) { off = (Math.floor(off / 2048) + 1) * 2048; continue; }
    const r = parseDirRecord(buf, off);
    off += r.len;
    if (r.name === '.' || r.name === '..') continue;
    const p = rel ? `${rel}/${r.name}` : r.name;
    if (r.isDir) {
      fs.mkdirSync(path.join(OUT, p), { recursive: true });
      manifest.push({ path: p + '/', dir: true, lba: r.extent });
      walk(r, p);
    } else {
      const ext = readExtent(r.extent, r.size);
      const dest = path.join(OUT, p);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      let note;
      if (ext.form2 === 0) {
        fs.writeFileSync(dest, Buffer.concat(ext.parts).subarray(0, r.size));
      } else {
        // Form 2 / mixed: keep full payloads and raw sectors
        fs.writeFileSync(dest, Buffer.concat(ext.parts));
        const raws = [];
        for (let i = 0; i < ext.n; i++) raws.push(rawSector(r.extent + i));
        fs.writeFileSync(dest + '.raw2352', Buffer.concat(raws));
        note = `${ext.form2}/${ext.n} sectors Form 2`;
      }
      manifest.push({ path: p, size: r.size, lba: r.extent, sectors: ext.n, date: r.date.toISOString(), xa: r.xa, note });
    }
  }
}
fs.mkdirSync(OUT, { recursive: true });
walk(rootRec, '');
fs.writeFileSync(path.join(OUT, '..', 'cd-manifest.json'), JSON.stringify({ volId, sysId, volSpace, files: manifest }, null, 1));
const files = manifest.filter((m) => !m.dir);
console.log(`Extracted ${files.length} files, ${manifest.length - files.length} dirs, ${files.reduce((a, f) => a + f.size, 0)} bytes -> ${OUT}`);
const odd = files.filter((f) => f.note);
if (odd.length) console.log('Form 2 files:', odd.map((f) => `${f.path} (${f.note})`).join(', '));
