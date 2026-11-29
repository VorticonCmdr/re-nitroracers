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

// ------------------------------------------------------------------------------------------------
// Where the game data comes from. Two kinds, each either next to the page (HTTP) or chosen in the
// browser (local files; nothing is uploaded):
//   { kind: 'cd',     label, local, bin: byteSource, cueText, urls? }     raw/cooked CD image + cue sheet
//   { kind: 'folder', label, local, files: [{ path, size, date? }], read(file), readRange?(file, o, l) }
//                                                                          the CD's files as a directory tree
// openDisc() in ./data.js turns either one into the same catalogue.

// Relative to the page, so the app also works when it is hosted under a sub-path (GitHub Pages).
export const DEFAULT_BIN = './game/CD/NITRO.bin';
export const DEFAULT_DIR = './game/NITRO/';
export const cueUrlFor = (binUrl) => `${binUrl.replace(/\.[^./]+$/, '')}.cue`;
const SYNC = [0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0];
const dataOnlyCue = (raw) => `FILE "image" BINARY\n  TRACK 01 ${raw ? 'MODE2/2352' : 'MODE1/2048'}\n    INDEX 01 00:00:00\n`;

/** Local file (picked or dropped) as a byte source, counted by the same meter as the HTTP reads. */
export function createBlobSource(file) {
  return {
    size: file.size, url: file.name, local: true,
    async read(offset, length) {
      if (length <= 0) return new Uint8Array(0);
      netStats.requests++; netStats.inflight++; netStats.emit('change');
      try {
        const buf = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
        netStats.bytes += buf.length;
        return buf;
      } finally { netStats.inflight--; netStats.emit('change'); }
    },
  };
}

/** Resolve the URLs / the kind asked for by the query string (?src=cd|folder|pick, ?cd= (or ?bin=), ?cue=, ?folder=). */
export function sourceRequest(q = new URLSearchParams(location.search)) {
  const binUrl = q.get('cd') || q.get('bin') || DEFAULT_BIN;
  return {
    want: q.get('src') || (q.has('folder') ? 'folder' : q.has('cd') || q.has('bin') ? 'cd' : 'auto'),
    binUrl, cueUrl: q.get('cue') || cueUrlFor(binUrl),
    dirUrl: `${(q.get('folder') || DEFAULT_DIR).replace(/\/+$/, '')}/`,
  };
}

async function httpCd(binUrl, cueUrl) {
  let res;
  try { res = await fetch(cueUrl, { cache: 'no-store' }); } catch (e) { throw Object.assign(new Error(`Network error reaching ${cueUrl}`), { code: 'network', cause: e }); }
  const cueText = res.ok ? await res.text() : null;
  if (!res.ok || /<html/i.test(cueText.slice(0, 200)) || !/TRACK\s+\d+/i.test(cueText)) throw Object.assign(new Error(`${cueUrl} not found`), { code: 'missing', url: cueUrl });
  const bin = await createRangeSource(binUrl);
  return { kind: 'cd', label: binUrl.split('/').pop(), local: false, bin, cueText, urls: { binUrl, cueUrl } };
}

const hasGame = (paths) => {
  const up = new Set(paths.map((p) => p.toUpperCase()));
  return up.has('NITRO.EXE') && [...up].some((p) => p.startsWith('TRACKS/'));
};

/**
 * Folder over HTTP. A browser cannot list a directory, so this needs a server that lists it:
 * the dev/preview server answers `<dir>/?recursive=1` with [{ path, size, mtime }] (see
 * tools/vite-serve-game.mjs). Files are then fetched whole, by path. On a server without that
 * listing the folder is chosen in the browser instead (sourceFromFiles); there is deliberately
 * no baked listing file.
 */
async function httpFolder(dirUrl) {
  let list = null;
  try {
    const r = await fetch(`${dirUrl}?recursive=1`, { cache: 'no-store' });
    const j = r.ok ? JSON.parse(await r.text()) : null;
    if (Array.isArray(j) && typeof j[0]?.path === 'string') list = j;
  } catch { /* no listing here */ }
  if (!list) return null;
  const files = list.map((f) => ({ path: f.path, size: Number(f.size) || 0, date: f.mtime ? new Date(f.mtime) : null }));
  if (!hasGame(files.map((f) => f.path))) return null;
  async function read(f) {
    const url = dirUrl + f.path.split('/').map(encodeURIComponent).join('/');
    netStats.requests++; netStats.inflight++; netStats.emit('change');
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      const buf = new Uint8Array(await r.arrayBuffer());
      netStats.bytes += buf.length;
      return buf;
    } finally { netStats.inflight--; netStats.emit('change'); }
  }
  return { kind: 'folder', label: dirUrl.replace(/\/+$/, '').split('/').pop() || 'folder', local: false, files, read, urls: { dirUrl } };
}

/**
 * Find the game data next to the page: the CD image first, then the folder.
 * Throws { code: 'missing' | 'pick' | … , request, cdError } when there is nothing usable.
 */
export async function findSource(q) {
  const request = sourceRequest(q);
  const { want, binUrl, cueUrl, dirUrl } = request;
  if (want === 'pick') throw Object.assign(new Error('Choose where the game data is read from'), { code: 'pick', request });
  let cdError = null;
  if (want === 'auto' || want === 'cd') {
    try { return await httpCd(binUrl, cueUrl); } catch (e) { cdError = e; }
  }
  if (want === 'auto' || want === 'folder') {
    const folder = await httpFolder(dirUrl);
    if (folder) return folder;
  }
  // A server that ignores Range (code 'http') is worth telling the user about; plain absence is 'missing'.
  if (cdError && cdError.code !== 'missing' && cdError.code !== 'network') throw Object.assign(cdError, { request });
  throw Object.assign(new Error('No game data next to this page'), { code: 'missing', request, cdError });
}

/**
 * Turn files the user picked or dropped ([{ path: 'NITRO/TRACKS/TRACK01.LB_', file }]) into a source.
 * A CD image with its cue sheet wins (it also has the music and the CD-only extras), then the game
 * folder (wherever NITRO.EXE sits next to TRACKS/), then an image on its own (data track only).
 */
export async function sourceFromFiles(list) {
  const items = list.map((f) => { const path = f.path.replace(/\\/g, '/').replace(/^\/+/, ''); return { path, upper: path.toUpperCase(), file: f.file }; });
  let root = null;
  for (const it of items) {
    if (it.upper !== 'NITRO.EXE' && !it.upper.endsWith('/NITRO.EXE')) continue;
    const r = it.path.slice(0, -9), R = r.toUpperCase();
    if (items.some((x) => x.upper.startsWith(`${R}TRACKS/`)) && (root === null || r.length < root.length)) root = r;
  }
  const images = items.filter((it) => /\.(BIN|IMG|ISO)$/.test(it.upper) && it.file.size >= 2048 * 20).sort((a, b) => b.file.size - a.file.size);
  const cue = items.find((it) => it.upper.endsWith('.CUE'));
  if (images.length && (cue || root === null)) {
    let image = images[0], cueText = cue ? await cue.file.text() : null;
    if (cueText) {
      // single-bin cue sheets only: with one FILE per track, read the data track's file and leave the audio out
      const named = [...cueText.matchAll(/^\s*FILE\s+(?:"([^"]+)"|(\S+))/gim)].map((m) => (m[1] ?? m[2]).split(/[\\/]/).pop().toUpperCase());
      const first = images.find((it) => it.upper.split('/').pop() === named[0]);
      if (first) image = first;
      if (new Set(named).size > 1) cueText = null;
    }
    const bin = createBlobSource(image.file);
    if (!cueText) { const head = await image.file.slice(0, 12).arrayBuffer(); cueText = dataOnlyCue(SYNC.every((v, i) => new Uint8Array(head)[i] === v)); }
    return { kind: 'cd', label: image.file.name, local: true, bin, cueText };
  }
  if (root === null) throw Object.assign(new Error('That selection has neither the game folder (NITRO.EXE next to TRACKS, SPRITES…) nor a CD image (.bin / .iso).'), { code: 'selection' });
  const R = root.toUpperCase();
  const files = items.filter((it) => it.upper.startsWith(R)).map((it) => ({ path: it.path.slice(root.length), size: it.file.size, date: it.file.lastModified ? new Date(it.file.lastModified) : null, blob: createBlobSource(it.file) }));
  return {
    kind: 'folder', label: root.replace(/\/$/, '') || 'folder', local: true, files,
    read: (f) => f.blob.read(0, f.size), readRange: (f, o, l) => f.blob.read(o, Math.min(l, f.size - o)),
  };
}

/** Files of a drop (folders are walked): [{ path, file }]. Call synchronously from the drop handler. */
export async function droppedFiles(dt) {
  const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean); // before any await
  if (!entries.length) return [...(dt.files || [])].map((f) => ({ path: f.name, file: f }));
  const out = [];
  const walk = async (en, prefix) => {
    if (en.isFile) out.push({ path: prefix + en.name, file: await new Promise((res, rej) => en.file(res, rej)) });
    else if (en.isDirectory) {
      const rd = en.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => rd.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c, `${prefix}${en.name}/`);
      }
    }
  };
  for (const en of entries) await walk(en, '');
  return out;
}
