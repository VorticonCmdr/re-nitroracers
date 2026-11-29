// Dump contact sheets / single frames of ANIMS/*.AN_ to extracted/anims-png/ (visual verification only).
// Usage: node tools/anims/dump-png.mjs [NAME|all [maxFrames [cols [x,y,w,h crop]]]]   e.g. node tools/anims/dump-png.mjs TITLE 40 5
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { decompress } from '../../src/formats/lz.js';
import { parseLpf, createLpfPlayer } from '../../src/formats/lpf.js';

const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function pngIndexed(w, h, pix, pal) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; Buffer.from(pix.buffer, pix.byteOffset + y * w, w).copy(raw, y * (w + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 3;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', Buffer.from(pal)), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const dir = 'game/NITRO/ANIMS', out = 'extracted/anims-png';
fs.mkdirSync(out, { recursive: true });
const only = process.argv[2] === 'all' ? null : process.argv[2], maxF = +(process.argv[3] || 24), cols = +(process.argv[4] || 6);
const crop = process.argv[5] ? process.argv[5].split(',').map(Number) : null;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.AN_')).sort()) {
  const name = f.replace('.AN_', '');
  if (only && only !== name) continue;
  const a = parseLpf(decompress(new Uint8Array(fs.readFileSync(path.join(dir, f)))));
  const [cx, cy, W, H] = crop || [0, 0, a.width, a.height];
  const n = a.frameCount, FW = a.width;
  const pick = n <= maxF ? [...Array(n).keys()] : [...Array(maxF).keys()].map((i) => Math.round((i * (n - 1)) / (maxF - 1)));
  const rows = Math.ceil(pick.length / cols), SW = cols * W + (cols - 1) * 2, SH = rows * H + (rows - 1) * 2;
  const sheet = new Uint8Array(SW * SH); // gutters use colour 0
  const p = createLpfPlayer(a), fb = new Uint8Array(a.width * a.height);
  pick.forEach((fi, k) => {
    p.seek(fi, fb);
    const ox = (k % cols) * (W + 2), oy = Math.floor(k / cols) * (H + 2);
    for (let y = 0; y < H; y++) sheet.set(fb.subarray((cy + y) * FW + cx, (cy + y) * FW + cx + W), (oy + y) * SW + ox);
  });
  fs.writeFileSync(path.join(out, `${name}${crop ? '-crop' : ''}.png`), pngIndexed(SW, SH, sheet, a.palette));
  console.log(name, n, 'frames ->', pick.length, 'sampled');
}
