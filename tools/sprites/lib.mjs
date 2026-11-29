// Private helpers for verification output: IFF CMAP reader, PNG writer, sheet compositor.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
export const EX = path.join(ROOT, 'extracted');
export const OUT = path.join(EX, 'sprites-check');
fs.mkdirSync(OUT, { recursive: true });
export const load = (rel) => new Uint8Array(fs.readFileSync(path.join(EX, rel)));

/** CMAP from a decompressed IFF (path relative to extracted/, without trailing _). */
export function cmap(rel) {
  const b = load(rel);
  let o = 12;
  while (o + 8 <= b.length) {
    const id = String.fromCharCode(...b.subarray(o, o + 4));
    const len = (b[o + 4] << 24 | b[o + 5] << 16 | b[o + 6] << 8 | b[o + 7]) >>> 0;
    if (id === 'CMAP') return b.slice(o + 8, o + 8 + len);
    o += 8 + len + (len & 1);
  }
  throw new Error('no CMAP in ' + rel);
}

const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (buf) => { let c = -1; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
export function writePNG(file, w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

/** frames: [{width,height,pixels}], pal 768 bytes; grid sheet with `cols` columns, bg colour, scale. */
export function sheet(file, frames, pal, { cols = 16, bg = [255, 0, 255], scale = 1, trans = 0, pad = 1, remap = null } = {}) {
  const cw = Math.max(...frames.map((f) => f.width)) + pad, ch = Math.max(...frames.map((f) => f.height)) + pad;
  const rows = Math.ceil(frames.length / cols);
  const W = cols * cw * scale, H = rows * ch * scale;
  const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { img[i * 4] = 40; img[i * 4 + 1] = 40; img[i * 4 + 2] = 40; img[i * 4 + 3] = 255; }
  frames.forEach((f, k) => {
    const ox = (k % cols) * cw, oy = Math.floor(k / cols) * ch;
    for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) {
      let c = f.pixels[y * f.width + x];
      const col = c === trans && bg ? bg : [pal[(remap ? remap[c] : c) * 3], pal[(remap ? remap[c] : c) * 3 + 1], pal[(remap ? remap[c] : c) * 3 + 2]];
      for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
        const p = (((oy + y) * scale + sy) * W + (ox + x) * scale + sx) * 4;
        img[p] = col[0]; img[p + 1] = col[1]; img[p + 2] = col[2];
      }
    }
  });
  writePNG(file, W, H, img);
}
export const grey = Uint8Array.from({ length: 768 }, (_, i) => Math.floor(i / 3));
