/**
 * IFF picture decoder for Nitro Racers `.LB_` files (after LZSS decompression).
 *
 * Supports FORM PBM (chunky, DeluxePaint IIe / Brilliance) and FORM ILBM (planar),
 * compression 0 (none) and 1 (ByteRun1), any plane count 1..8, BMHD masking 0/1/2/3
 * (a mask plane, masking=1, is skipped). See docs/findings/pictures.md.
 *
 *   decodeIFF(bytes, opts?) -> {
 *     width, height,
 *     pixels: Uint8Array(width*height)   palette indices, row-major
 *     palette: Uint8Array(768)           RGB888 (CMAP; missing entries are 0)
 *     format: 'PBM' | 'ILBM'
 *     bmhd: { width, height, x, y, planes, masking, compression, pad, transparentColor,
 *             xAspect, yAspect, pageWidth, pageHeight }
 *     colorRanges: [{ rate, flags, active, reverse, low, high, fps }]   (CRNG chunks)
 *     thumbnail: { width, height, pixels } | null                       (TINY chunk)
 *     chunks: [{ id, offset, size }]      offset = start of the chunk header in `bytes`
 *   }
 *
 *   isIFF(bytes) -> boolean
 *   cycleColors(palette, colorRanges, timeSeconds) -> Uint8Array(768)  (palette after colour cycling)
 *
 * opts.thumbnail (default true): also decode the TINY chunk.
 * Dependency-free; identical in Node and browsers.
 */

const ascii4 = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

export function isIFF(b) {
  if (!b || b.length < 12 || ascii4(b, 0) !== 'FORM') return false;
  const t = ascii4(b, 8);
  return t === 'PBM ' || t === 'ILBM';
}

/** ByteRun1 / raw reader over `src` starting at `pos`; returns a function filling `n` bytes into dst at dstOff. */
function makeReader(src, pos, end, compression) {
  const st = { pos };
  if (compression === 0) {
    return {
      st,
      read(dst, off, n) {
        const m = Math.min(n, Math.max(0, end - st.pos));
        dst.set(src.subarray(st.pos, st.pos + m), off);
        st.pos += n;
      },
    };
  }
  if (compression !== 1) throw new Error(`iff: unsupported compression ${compression}`);
  return {
    st,
    read(dst, off, n) {
      let i = 0;
      while (i < n && st.pos < end) {
        const c = src[st.pos++];
        if (c < 128) {
          // literal run of c+1 bytes
          let k = c + 1;
          while (k-- > 0) {
            const v = st.pos < end ? src[st.pos] : 0;
            st.pos++;
            if (i < n) dst[off + i] = v;
            i++;
          }
        } else if (c > 128) {
          const v = st.pos < end ? src[st.pos] : 0;
          st.pos++;
          let k = 257 - c;
          while (k-- > 0) {
            if (i < n) dst[off + i] = v;
            i++;
          }
        } // 128 = no-op
      }
      // Runs may (in sloppy encoders) cross row boundaries; we clip at n as is customary.
    },
  };
}

/**
 * Decode a bitmap body (BODY or TINY payload) into chunky indices.
 * @returns Uint8Array(w*h)
 */
function decodeBody(src, start, end, w, h, planes, masking, compression, isPBM) {
  const out = new Uint8Array(w * h);
  const rd = makeReader(src, start, end, compression);
  if (isPBM) {
    const rowBytes = w + (w & 1); // rows padded to even length
    const row = new Uint8Array(rowBytes);
    for (let y = 0; y < h; y++) {
      rd.read(row, 0, rowBytes);
      out.set(row.subarray(0, w), y * w);
    }
    return out;
  }
  const rowBytes = ((w + 15) >> 4) << 1; // planar rows padded to 16 bits
  const nplanes = planes + (masking === 1 ? 1 : 0);
  const row = new Uint8Array(rowBytes);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let p = 0; p < nplanes; p++) {
      rd.read(row, 0, rowBytes);
      if (p >= planes || p >= 8) continue; // mask plane / >8 planes ignored
      const bit = 1 << p;
      for (let x = 0; x < w; x++) {
        if (row[x >> 3] & (0x80 >> (x & 7))) out[base + x] |= bit;
      }
    }
  }
  return out;
}

/**
 * @param {Uint8Array} bytes decompressed IFF file
 * @param {{thumbnail?: boolean}} [opts]
 */
export function decodeIFF(bytes, opts = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!isIFF(b)) throw new Error('iff: not a FORM PBM/ILBM file');
  const format = ascii4(b, 8) === 'PBM ' ? 'PBM' : 'ILBM';
  const formEnd = Math.min(b.length, 8 + be32(b, 4));
  const chunks = [];
  let bmhd = null;
  const palette = new Uint8Array(768);
  const colorRanges = [];
  let body = null, tiny = null;
  let o = 12;
  while (o + 8 <= formEnd) {
    const id = ascii4(b, o);
    const size = be32(b, o + 4);
    const d = o + 8;
    chunks.push({ id, offset: o, size });
    const dEnd = Math.min(d + size, b.length);
    if (id === 'BMHD') {
      bmhd = {
        width: be16(b, d), height: be16(b, d + 2),
        x: (be16(b, d + 4) << 16) >> 16, y: (be16(b, d + 6) << 16) >> 16,
        planes: b[d + 8], masking: b[d + 9], compression: b[d + 10], pad: b[d + 11],
        transparentColor: be16(b, d + 12), xAspect: b[d + 14], yAspect: b[d + 15],
        pageWidth: be16(b, d + 16), pageHeight: be16(b, d + 18),
      };
    } else if (id === 'CMAP') {
      palette.set(b.subarray(d, Math.min(dEnd, d + 768)));
    } else if (id === 'CRNG') {
      const rate = be16(b, d + 2), flags = be16(b, d + 4);
      colorRanges.push({
        rate, flags, active: (flags & 1) !== 0, reverse: (flags & 2) !== 0,
        low: b[d + 6], high: b[d + 7],
        fps: (rate * 60) / 16384, // 16384 = 60 steps per second (DPaint convention)
      });
    } else if (id === 'BODY') {
      body = { start: d, end: dEnd };
    } else if (id === 'TINY') {
      tiny = { start: d, end: dEnd };
    }
    o = d + size + (size & 1);
  }
  if (!bmhd) throw new Error('iff: missing BMHD');
  if (!body) throw new Error('iff: missing BODY');
  const { width, height, planes, masking, compression } = bmhd;
  const pixels = decodeBody(b, body.start, body.end, width, height, planes, masking, compression, format === 'PBM');
  let thumbnail = null;
  if (tiny && opts.thumbnail !== false && tiny.end - tiny.start >= 4) {
    const tw = be16(b, tiny.start), th = be16(b, tiny.start + 2);
    if (tw > 0 && th > 0 && tw <= width && th <= height) {
      thumbnail = {
        width: tw, height: th,
        pixels: decodeBody(b, tiny.start + 4, tiny.end, tw, th, planes, masking, compression, format === 'PBM'),
      };
    }
  }
  return { width, height, pixels, palette, format, bmhd, colorRanges, thumbnail, chunks };
}

/**
 * Apply DPaint-style colour cycling. Each active range [low..high] rotates by one slot
 * every 1/fps seconds (forward = colours move to higher indices, as DPaint does).
 * Returns a new palette; inactive/zero-rate ranges are ignored.
 */
export function cycleColors(palette, colorRanges, t) {
  const out = new Uint8Array(palette);
  for (const r of colorRanges || []) {
    if (!r.active || !r.rate || r.high <= r.low) continue;
    const n = r.high - r.low + 1;
    let shift = Math.floor(t * r.fps) % n;
    if (r.reverse) shift = (n - shift) % n;
    for (let i = 0; i < n; i++) {
      const src = r.low + ((i - shift + n) % n);
      const dst = r.low + i;
      out[dst * 3] = palette[src * 3];
      out[dst * 3 + 1] = palette[src * 3 + 1];
      out[dst * 3 + 2] = palette[src * 3 + 2];
    }
  }
  return out;
}

export default decodeIFF;
