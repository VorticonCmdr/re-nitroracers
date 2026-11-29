/**
 * Nitro Racers sprite sets (.SP_ after LZSS decompression). Dependency-free, Node + browser.
 *
 * Frame (verified, all 87 files):
 *   u16 width, u16 height, u16 hotX, u16 hotY, u8 pixels[width*height]  (row-major palette indices,
 *   index 0 = transparent)
 *
 * Two container layouts (auto-detected, verified on all 87 files):
 *   'table'    : u16 count; u32 offset[count] (relative to the end of the table, offset[0] = 0); frames
 *   'sequence' : frames back to back, no header
 *
 * See docs/findings/sprites.md.
 */

const le16 = (b, o) => b[o] | (b[o + 1] << 8);
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** Read one frame header + pixels at `o`. bytesPerRow(w) defaults to w (8 bpp). */
export function readFrame(b, o, index = 0, bytesPerRow = (w) => w) {
  if (o + 8 > b.length) throw new Error(`sprite frame ${index}: header past end (offset ${o})`);
  const width = le16(b, o), height = le16(b, o + 2);
  const size = bytesPerRow(width) * height;
  if (o + 8 + size > b.length) throw new Error(`sprite frame ${index}: pixels past end (offset ${o}, ${width}x${height})`);
  return { index, offset: o, width, height, hotX: le16(b, o + 4), hotY: le16(b, o + 6), pixels: b.subarray(o + 8, o + 8 + size) };
}

/** Try the offset-table layout. headerBytes = bytes before the offset table; returns frames or null. */
export function tryTable(b, headerBytes = 2, count = le16(b, 0)) {
  const base = headerBytes + 4 * count;
  if (!count || base + 8 > b.length || le32(b, headerBytes) !== 0) return null;
  const frames = [];
  for (let i = 0; i < count; i++) {
    const o = base + le32(b, headerBytes + 4 * i);
    const next = i + 1 < count ? base + le32(b, headerBytes + 4 * (i + 1)) : b.length;
    if (o + 8 > b.length || next > b.length) return null;
    const w = le16(b, o), h = le16(b, o + 2);
    if (o + 8 + w * h !== next) return null; // frames must tile the file exactly
    frames.push(readFrame(b, o, i));
  }
  return frames;
}

/** Try the headerless back-to-back layout; returns frames or null. */
export function trySequence(b, bytesPerRow = (w) => w) {
  const frames = [];
  let o = 0;
  while (o + 8 <= b.length) {
    const w = le16(b, o), h = le16(b, o + 2);
    if (!w || !h) return null;
    const size = bytesPerRow(w) * h;
    if (o + 8 + size > b.length) return null;
    frames.push(readFrame(b, o, frames.length, bytesPerRow));
    o += 8 + size;
  }
  return o === b.length && frames.length ? frames : null;
}

/**
 * parseSprites(decompressed) -> { layout: 'table'|'sequence', frames: [{ index, width, height, hotX, hotY, pixels }] }
 * `pixels` is a subarray view into the input (no copy). Throws if neither layout tiles the data exactly.
 */
export function parseSprites(b) {
  if (!(b instanceof Uint8Array)) b = new Uint8Array(b);
  const table = tryTable(b);
  if (table) return { layout: 'table', frames: table };
  const seq = trySequence(b);
  if (seq) return { layout: 'sequence', frames: seq };
  throw new Error('not a Nitro Racers sprite set (neither table nor sequence layout fits)');
}

/**
 * Render a frame into RGBA. palette = Uint8Array(768) of 8-bit RGB (or array of [r,g,b]).
 * Pixels equal to `transparentIndex` (default 0) get alpha 0. Returns Uint8ClampedArray(w*h*4).
 */
export function frameToRGBA(frame, palette, transparentIndex = 0, remap = null) {
  const { width, height, pixels } = frame;
  const out = new Uint8ClampedArray(width * height * 4);
  const flat = palette.length === 768 ? palette : Uint8Array.from(palette.flat());
  for (let i = 0; i < width * height; i++) {
    let c = pixels[i];
    if (c === transparentIndex) continue;
    if (remap) c = remap[c];
    out[i * 4] = flat[c * 3]; out[i * 4 + 1] = flat[c * 3 + 1]; out[i * 4 + 2] = flat[c * 3 + 2]; out[i * 4 + 3] = 255;
  }
  return out;
}
