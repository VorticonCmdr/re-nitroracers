// Network byte sources for the CD image with request accounting (for the status bar meter).
import { withBlockCache } from '../cd/source.js';
import { createEmitter } from './store.js';

export const netStats = { requests: 0, bytes: 0, inflight: 0, ...createEmitter() };

/** Plain HTTP Range source (no caching): { size, url, read(offset, length, {signal}) }. */
export async function createRangeSource(url) {
  // Size probe: a 1-byte Range GET (206 + Content-Range: bytes 0-0/<size>). Every request this app makes to
  // the bin is a 206 range read — no HEAD, no full download — and a server without Range support is
  // detected up front.
  let r;
  try { r = await fetch(url, { headers: { Range: 'bytes=0-0' }, cache: 'no-store' }); } catch (e) { throw Object.assign(new Error(`Network error reaching ${url}`), { code: 'network', cause: e }); }
  if (r.status === 404) throw Object.assign(new Error(`${url} not found`), { code: 'missing', url });
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('text/html')) { try { r.body?.cancel(); } catch { /* */ } throw Object.assign(new Error(`${url} returned an HTML page (the dev server fallback) instead of the CD image`), { code: 'missing', url }); }
  if (r.status === 200) { try { r.body?.cancel(); } catch { /* */ } throw Object.assign(new Error(`${url}: the server ignores HTTP Range requests (answered 200). Range support is required.`), { code: 'http', url }); }
  if (r.status !== 206) throw Object.assign(new Error(`${url}: HTTP ${r.status}`), { code: 'http', url });
  await r.arrayBuffer();
  const size = Number(/\/(\d+)\s*$/.exec(r.headers.get('content-range') || '')?.[1]);
  if (!(size > 0)) throw Object.assign(new Error(`${url} is empty or has no Content-Range size`), { code: 'missing', url });
  netStats.requests++; netStats.bytes += 1; netStats.emit('change');
  async function read(offset, length, { signal } = {}) {
    if (length <= 0) return new Uint8Array(0);
    if (offset < 0 || offset + length > size) throw new RangeError(`read ${offset}+${length} outside 0..${size}`);
    netStats.requests++; netStats.inflight++; netStats.emit('change');
    try {
      const res = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal });
      if (res.status === 200) { try { res.body?.cancel(); } catch { /* */ } throw new Error(`${url}: server ignored Range (HTTP 200) — Range support is required`); }
      if (res.status !== 206) throw new Error(`${url}: HTTP ${res.status} for range ${offset}+${length}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length !== length) throw new Error(`${url}: short range read ${buf.length}/${length}`);
      netStats.bytes += length;
      return buf;
    } finally { netStats.inflight--; netStats.emit('change'); }
  }
  return { size, url, read };
}

/** Block-cached view for the ISO filesystem (many small directory/header reads). */
export const cachedSource = (src) => Object.assign(withBlockCache(src, { cacheBlock: 65536, cacheBlocks: 256 }), { url: src.url });
