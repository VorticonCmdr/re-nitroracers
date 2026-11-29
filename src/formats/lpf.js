/**
 * DeluxePaint Animation "large page file" (LPF / .ANM) decoder, as used by the
 * Nitro Racers `ANIMS/*.AN_` files (after LZSS decompression, see lz.js).
 *
 * Format reference (as found in the 24 game files): docs/findings/animations.md
 *
 *   0x000  header (256 bytes)       "LPF ", nLps, nRecords, "ANIM", 320x200, flags, nFrames, fps
 *   0x080  16 colour-cycle entries  (8 bytes each)
 *   0x100  palette                  256 x BGRx (8-bit components)
 *   0x500  large-page table         256 x {u16 baseRecord, u16 nRecords, u16 nBytes}
 *   0xB00  large pages              each exactly 0x10000 bytes apart (last one may be short):
 *            u16 baseRecord, u16 nRecords, u16 nBytes, u16 nBytesContinuation (0)
 *            u16 recordSize[nRecords]
 *            record data (back to back, sizes may be odd, size 0 = "no change")
 *   record:  u8 'B'(0x42), u8 flags, u16 extraLen; if flags != 0 skip extraLen (+1 if odd)
 *            then a RunSkipDump stream ending with the 80 00 00 stop opcode.
 *
 * Every record is a delta against the previous frame (record 0 against a zero-filled
 * screen); there are no keyframes. When header.hasLastDelta is set the final record
 * is the "loop" delta that turns the last real frame back into frame 0, so the
 * animation has nRecords-1 displayable frames.
 *
 * Dependency-free ES module; identical in Node and browsers.
 */

const LP_TABLE_OFFSET = 0x500;
const PAGES_OFFSET = 0xb00;
const PAGE_SIZE = 0x10000;

/** True if the (decompressed) buffer looks like an LPF ANIM. */
export function isLpf(bytes) {
  return (
    bytes && bytes.length >= PAGES_OFFSET &&
    bytes[0] === 0x4c && bytes[1] === 0x50 && bytes[2] === 0x46 && bytes[3] === 0x20 &&
    bytes[16] === 0x41 && bytes[17] === 0x4e && bytes[18] === 0x49 && bytes[19] === 0x4d
  );
}

/**
 * Parse an LPF animation (already LZSS-decompressed).
 * @param {Uint8Array} bytes
 * @returns {object} see docs/findings/animations.md; `records[i]` = {page, offset, size}
 *   (offset of the RunSkipDump stream within `bytes`, size of that stream; size 0 = no change)
 */
export function parseLpf(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (!isLpf(bytes)) throw new Error('lpf: not an LPF ANIM file');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o) => dv.getUint16(o, true);
  const u32 = (o) => dv.getUint32(o, true);

  const header = {
    maxLps: u16(4),
    nLps: u16(6),
    nRecords: u32(8),
    maxRecsPerLp: u16(12),
    lpfTableOffset: u16(14),
    width: u16(20),
    height: u16(22),
    variant: bytes[24],
    version: bytes[25],
    hasLastDelta: bytes[26],
    lastDeltaValid: bytes[27],
    pixelType: bytes[28],
    compressionType: bytes[29], // 1 = RunSkipDump
    otherRecsPerFrm: bytes[30],
    bitmapType: bytes[31], // 1 = 320x200 256-colour
    recordTypes: bytes.slice(32, 64),
    nFrames: u32(64),
    fps: u16(68),
  };
  if (header.compressionType !== 1) throw new Error(`lpf: unsupported compression ${header.compressionType}`);

  const cycles = [];
  for (let i = 0; i < 16; i++) {
    const o = 0x80 + i * 8;
    const c = { count: u16(o), rate: u16(o + 2), flags: u16(o + 4), low: bytes[o + 6], high: bytes[o + 7] };
    if (c.count || c.rate || c.flags || c.low || c.high) cycles.push(c);
  }
  // Colour cycling is active only if rate != 0 and flags bit 0 (active) is set;
  // all game files have rate 0 / flags 0 (ranges present but inactive).
  const activeCycles = cycles.filter((c) => c.rate && c.flags & 1);

  const palette = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    const o = 0x100 + i * 4;
    palette[i * 3] = bytes[o + 2];
    palette[i * 3 + 1] = bytes[o + 1];
    palette[i * 3 + 2] = bytes[o];
  }

  const pages = [];
  const records = new Array(header.nRecords);
  for (let p = 0; p < header.nLps; p++) {
    const t = LP_TABLE_OFFSET + p * 6;
    const base = PAGES_OFFSET + p * PAGE_SIZE;
    const page = {
      index: p,
      offset: base,
      baseRecord: u16(t),
      nRecords: u16(t + 2),
      nBytes: u16(t + 4),
      nBytesContinuation: 0,
    };
    if (base + 8 > bytes.length) throw new Error(`lpf: page ${p} beyond end of file`);
    if (u16(base) !== page.baseRecord || u16(base + 2) !== page.nRecords || u16(base + 4) !== page.nBytes) {
      throw new Error(`lpf: page ${p} header does not match page table`);
    }
    page.nBytesContinuation = u16(base + 6);
    if (page.nBytesContinuation) throw new Error(`lpf: page ${p} has continued record (unsupported)`);
    let dataPos = base + 8 + page.nRecords * 2;
    const end = dataPos + page.nBytes;
    if (end > bytes.length) throw new Error(`lpf: page ${p} data beyond end of file`);
    for (let r = 0; r < page.nRecords; r++) {
      const size = u16(base + 8 + r * 2);
      const idx = page.baseRecord + r;
      if (idx >= header.nRecords) throw new Error(`lpf: record ${idx} out of range`);
      if (records[idx]) throw new Error(`lpf: record ${idx} defined twice`);
      let rec = { page: p, offset: dataPos, size: 0, recordSize: size, id: 0, flags: 0 };
      if (size) {
        if (size < 4) throw new Error(`lpf: record ${idx} too short`);
        const id = bytes[dataPos];
        const flags = bytes[dataPos + 1];
        let skip = 4;
        if (flags) {
          const extra = u16(dataPos + 2);
          skip += extra + (extra & 1);
        }
        rec = { page: p, offset: dataPos + skip, size: size - skip, recordSize: size, id, flags };
      }
      records[idx] = rec;
      dataPos += size;
    }
    if (dataPos !== end) throw new Error(`lpf: page ${p} record sizes do not add up`);
    pages.push(page);
  }
  for (let i = 0; i < header.nRecords; i++) if (!records[i]) throw new Error(`lpf: record ${i} missing`);

  const loopDelta = !!header.hasLastDelta && header.nRecords > 1;
  const frameCount = loopDelta ? header.nRecords - 1 : header.nRecords;
  return {
    bytes,
    header,
    width: header.width,
    height: header.height,
    frameCount,
    fps: header.fps,
    duration: header.fps ? frameCount / header.fps : 0,
    palette,
    cycles,
    activeCycles,
    hasLastDelta: loopDelta,
    lastDeltaValid: !!header.lastDeltaValid,
    keyframes: [0], // only record 0 (drawn onto a zero-filled screen) is self-contained
    pages,
    records,
  };
}

/**
 * Apply one RunSkipDump delta stream to `fb` in place.
 * Opcodes (signed byte cnt):
 *   cnt > 0           dump: copy next cnt bytes
 *   cnt == 0          run:  u8 n, u8 colour  -> n pixels
 *   0x81..0xFF        skip: (cnt & 0x7F) pixels
 *   0x80, u16 w:      w == 0 stop; w < 0x8000 skip w;
 *                     0x8000 <= w < 0xC000 dump (w & 0x3FFF) bytes;
 *                     w >= 0xC000 run (w & 0x3FFF) pixels of the next byte
 * @returns {number} number of pixels covered (skip+write) — 64000 for a full stream
 *   only when the stream explicitly reaches the end; throws on overrun.
 */
export function applyRunSkipDump(src, start, length, fb) {
  let ip = start;
  const end = start + length;
  let op = 0;
  const fbLen = fb.length;
  for (;;) {
    if (ip >= end) throw new Error(`lpf: delta stream ended without stop opcode at ${ip - start}`);
    const cnt = src[ip++];
    if (cnt === 0) {
      const n = src[ip++];
      const c = src[ip++];
      if (op + n > fbLen) throw new Error('lpf: run overruns framebuffer');
      fb.fill(c, op, op + n);
      op += n;
    } else if (cnt < 0x80) {
      if (op + cnt > fbLen) throw new Error('lpf: dump overruns framebuffer');
      fb.set(src.subarray(ip, ip + cnt), op);
      ip += cnt;
      op += cnt;
    } else if (cnt > 0x80) {
      op += cnt & 0x7f;
    } else {
      const w = src[ip] | (src[ip + 1] << 8);
      ip += 2;
      if (w === 0) break;
      if (w < 0x8000) {
        op += w;
      } else if (w < 0xc000) {
        const n = w & 0x3fff;
        if (op + n > fbLen) throw new Error('lpf: long dump overruns framebuffer');
        fb.set(src.subarray(ip, ip + n), op);
        ip += n;
        op += n;
      } else {
        const n = w & 0x3fff;
        const c = src[ip++];
        if (op + n > fbLen) throw new Error('lpf: long run overruns framebuffer');
        fb.fill(c, op, op + n);
        op += n;
      }
    }
  }
  if (ip > end) throw new Error('lpf: delta stream read past record end');
  if (op > fbLen) throw new Error('lpf: skip past end of framebuffer');
  return { consumed: ip - start, pixels: op };
}

/** Apply record `index` of a parsed animation to `fb` (Uint8Array(width*height)). */
export function applyRecord(anim, index, fb) {
  const r = anim.records[index];
  if (r.size === 0) return { consumed: 0, pixels: 0 };
  return applyRunSkipDump(anim.bytes, r.offset, r.size, fb);
}

/**
 * Streaming player state.
 *
 *   const player = createLpfPlayer(anim, { snapshotInterval: 16 });
 *   player.decodeNext(fb)  // fb = Uint8Array(64000): advances to the next frame (wraps), returns its index
 *   player.seek(n, fb)     // fb now holds frame n
 *   player.reset(fb)       // clear fb, frame = -1 (next decodeNext gives frame 0)
 *   player.frame           // index of the frame currently in fb (-1 = none)
 *
 * The player assumes it owns `fb` between calls (always pass the same buffer).
 * Wrapping from the last frame to frame 0 uses the loop delta record when the file
 * has a valid one, otherwise it clears and redraws record 0.
 * seek(): frames are pure deltas, so seeking backwards replays from the nearest
 * cached snapshot (if snapshotInterval > 0; snapshots are taken lazily as frames
 * are decoded, 64000 bytes each) or from frame 0.
 */
export function createLpfPlayer(anim, opts = {}) {
  const size = anim.width * anim.height;
  const interval = opts.snapshotInterval | 0;
  const useLoopDelta = opts.useLoopDelta !== false && anim.hasLastDelta && anim.lastDeltaValid;
  const snapshots = new Map();
  const player = {
    anim,
    frame: -1,
    frameCount: anim.frameCount,
    reset(fb) {
      if (fb) fb.fill(0, 0, size);
      player.frame = -1;
    },
    /** Advance fb by one frame (wrapping). Returns the new frame index. */
    decodeNext(fb) {
      const n = anim.frameCount;
      if (player.frame >= n - 1) {
        if (useLoopDelta && player.frame === n - 1) {
          applyRecord(anim, n, fb);
          player.frame = 0;
          return 0;
        }
        player.reset(fb);
      } else if (player.frame < 0) {
        fb.fill(0, 0, size);
      }
      const next = player.frame + 1;
      applyRecord(anim, next, fb);
      player.frame = next;
      if (interval > 0 && next % interval === 0 && next > 0 && !snapshots.has(next)) {
        snapshots.set(next, fb.slice(0, size));
      }
      return next;
    },
    /** Put frame n (0-based, wrapped into range) into fb; returns n. */
    seek(n, fb) {
      const count = anim.frameCount;
      n = ((n % count) + count) % count;
      if (n === player.frame) return n;
      // start from whichever is closest below n: the current frame or a cached snapshot
      let start = player.frame >= 0 && player.frame < n ? player.frame : -1;
      let snap = -1;
      for (const k of snapshots.keys()) if (k <= n && k > snap) snap = k;
      if (snap > start) {
        fb.set(snapshots.get(snap));
        player.frame = start = snap;
      }
      if (start < 0) player.reset(fb);
      while (player.frame < n) player.decodeNext(fb);
      return n;
    },
    /** Number of cached snapshots (each width*height bytes). */
    get snapshotCount() {
      return snapshots.size;
    },
    /** Decode every frame into an array of fresh Uint8Arrays (64000 bytes each). */
    decodeAll() {
      const fb = new Uint8Array(size);
      const out = [];
      player.reset(fb);
      for (let i = 0; i < anim.frameCount; i++) {
        player.decodeNext(fb);
        out.push(fb.slice());
      }
      player.frame = -1;
      return out;
    },
  };
  return player;
}

/** Convert an indexed frame to RGBA (e.g. for ImageData). `out` optional Uint8ClampedArray/Uint8Array. */
export function indexedToRgba(fb, palette, out) {
  const n = fb.length;
  out = out || new Uint8ClampedArray(n * 4);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const p = fb[i] * 3;
    out[j] = palette[p];
    out[j + 1] = palette[p + 1];
    out[j + 2] = palette[p + 2];
    out[j + 3] = 255;
  }
  return out;
}

export default parseLpf;
