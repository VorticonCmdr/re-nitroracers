/**
 * Nitro Racers (1997) asset decompressor.
 *
 * Format (see docs/findings/compression.md):
 *   u32 LE  uncompressed size
 *   then a classic Okumura-style LZSS stream:
 *     - flag byte, bits consumed LSB first; 1 = literal byte, 0 = match
 *     - match = 2 bytes b0 b1: pos = b0 | ((b1 & 0xF0) << 4)  (12-bit absolute ring position)
 *                              len = (b1 & 0x0F) + 3           (3..18)
 *     - ring buffer 4096 bytes, initially all 0x00, write cursor starts at 0xFEE (4096-18)
 *   Decoding stops once `size` bytes have been produced.
 *
 * Dependency-free; works in Node and browsers.
 */

const N = 4096;
const F = 18;
const THRESHOLD = 2;

/** Read the uncompressed size from the 4-byte header (no validation). */
export function uncompressedSize(bytes) {
  if (!bytes || bytes.length < 4) return -1;
  return (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
}

/**
 * Cheap check whether a buffer is a Nitro LZSS file.
 * If `name` is given, the extension must end in "_" (and not be ".EX_", which is
 * InstallShield's format). Otherwise / additionally the size header must be
 * plausible for the payload length (LZSS here expands at most 9/8 and compresses
 * at most ~8:1). Against the shipped game this content-only test has 0 false
 * positives and 0 false negatives over all 616 files.
 */
export function isCompressed(bytes, name) {
  if (name && !/_$/.test(name)) return false;
  if (name && /\.EX_$/i.test(name)) return false; // InstallShield-compressed, different format
  if (!bytes || bytes.length < 5) return false;
  const size = uncompressedSize(bytes);
  // LZSS can expand at most 9/8 and compress at most 18 bytes per 2 bytes+1/8 flag.
  const payload = bytes.length - 4;
  return size > 0 && size <= payload * 9 && size * 9 >= (payload - 1) * 8 - 16;
}

/**
 * Decompress a Nitro LZSS buffer.
 * @param {Uint8Array} src full file contents (including 4-byte size header)
 * @param {{strict?: boolean}} [opts] strict (default true): throw if the stream ends early
 * @returns {Uint8Array}
 */
export function decompress(src, opts = {}) {
  const strict = opts.strict !== false;
  if (!(src instanceof Uint8Array)) src = new Uint8Array(src);
  const size = uncompressedSize(src);
  if (size < 0) throw new Error('lz: input too short');
  const out = new Uint8Array(size);
  const ring = new Uint8Array(N); // zero-filled
  let r = N - F;
  let ip = 4;
  let op = 0;
  let flags = 0;
  const end = src.length;
  while (op < size) {
    flags >>>= 1;
    if ((flags & 0x100) === 0) {
      if (ip >= end) break;
      flags = src[ip++] | 0xff00;
    }
    if (flags & 1) {
      if (ip >= end) break;
      const c = src[ip++];
      out[op++] = c;
      ring[r] = c;
      r = (r + 1) & (N - 1);
    } else {
      if (ip + 1 >= end) break;
      const b0 = src[ip++];
      const b1 = src[ip++];
      let pos = b0 | ((b1 & 0xf0) << 4);
      let len = (b1 & 0x0f) + THRESHOLD + 1;
      while (len-- > 0 && op < size) {
        const c = ring[pos];
        pos = (pos + 1) & (N - 1);
        out[op++] = c;
        ring[r] = c;
        r = (r + 1) & (N - 1);
      }
    }
  }
  if (op < size && strict) {
    throw new Error(`lz: stream ended after ${op} of ${size} bytes`);
  }
  return op < size ? out.subarray(0, op) : out;
}

export default decompress;
