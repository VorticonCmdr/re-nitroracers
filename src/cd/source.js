// Byte sources: { size: number, read(offset, length) -> Promise<Uint8Array> }
// Browser-safe (no Node imports). For Node, see ./source-node.js.

/**
 * HTTP Range-backed byte source. `size` is discovered with a HEAD request
 * (Content-Length) or, failing that, a 1-byte Range GET (Content-Range).
 * @param {string} url
 * @param {{ fetch?: typeof fetch, cacheBlock?: number, cacheBlocks?: number }} [opts]
 */
export async function createHttpSource(url, opts = {}) {
  const f = opts.fetch || globalThis.fetch.bind(globalThis);
  let size = NaN;
  try {
    const h = await f(url, { method: 'HEAD' });
    if (h.ok) size = Number(h.headers.get('content-length'));
  } catch { /* fall through */ }
  if (!Number.isFinite(size) || size <= 0) {
    const r = await f(url, { headers: { Range: 'bytes=0-0' } });
    const cr = r.headers.get('content-range'); // "bytes 0-0/12345"
    size = cr ? Number(cr.split('/')[1]) : NaN;
    await r.arrayBuffer();
    if (!Number.isFinite(size)) throw new Error(`Cannot determine size of ${url} (server must support Range requests)`);
  }
  async function read(offset, length) {
    if (length <= 0) return new Uint8Array(0);
    if (offset < 0 || offset + length > size) throw new RangeError(`read ${offset}+${length} outside 0..${size}`);
    const r = await f(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
    if (r.status === 200) {
      // Server ignored Range: refuse rather than silently download 500 MB.
      try { r.body?.cancel(); } catch { /* ignore */ }
      throw new Error(`${url}: server ignored the Range header (HTTP 200); Range support is required`);
    }
    if (r.status !== 206) throw new Error(`${url}: HTTP ${r.status} for range ${offset}+${length}`);
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length !== length) throw new Error(`${url}: short range read ${buf.length}/${length}`);
    return buf;
  }
  return withBlockCache({ size, read }, opts);
}

/** Byte source over an in-memory buffer (ArrayBuffer/Uint8Array) or a Blob/File. */
export function createMemorySource(data) {
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return { size: data.size, read: async (o, l) => new Uint8Array(await data.slice(o, o + l).arrayBuffer()) };
  }
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  return { size: u8.length, read: async (o, l) => u8.subarray(o, o + l) };
}

/**
 * Wrap a source with a small LRU block cache (default 64 KiB blocks x 64) so many
 * tiny reads (directory sectors, file headers) don't each become a request.
 * Large reads (> 4 blocks) bypass the cache.
 */
export function withBlockCache(src, { cacheBlock = 65536, cacheBlocks = 64 } = {}) {
  const cache = new Map(); // block index -> Promise<Uint8Array>
  const getBlock = (i) => {
    let p = cache.get(i);
    if (p) { cache.delete(i); cache.set(i, p); return p; }
    const off = i * cacheBlock;
    p = src.read(off, Math.min(cacheBlock, src.size - off));
    p.catch(() => cache.delete(i));
    cache.set(i, p);
    while (cache.size > cacheBlocks) cache.delete(cache.keys().next().value);
    return p;
  };
  return {
    size: src.size,
    async read(offset, length) {
      const first = Math.floor(offset / cacheBlock), last = Math.floor((offset + length - 1) / cacheBlock);
      if (length <= 0) return new Uint8Array(0);
      if (last - first >= 4) return src.read(offset, length);
      const blocks = await Promise.all(Array.from({ length: last - first + 1 }, (_, k) => getBlock(first + k)));
      if (blocks.length === 1) return blocks[0].subarray(offset - first * cacheBlock, offset - first * cacheBlock + length);
      const out = new Uint8Array(length);
      let pos = 0;
      for (let k = 0; k < blocks.length; k++) {
        const bStart = (first + k) * cacheBlock;
        const s = Math.max(offset, bStart) - bStart, e = Math.min(offset + length, bStart + blocks[k].length) - bStart;
        out.set(blocks[k].subarray(s, e), pos); pos += e - s;
      }
      return out;
    },
  };
}
