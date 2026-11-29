// Data layer: opens the game data ONCE and builds the asset catalogue at runtime, then serves file
// bytes with an LRU cache and in-flight de-duplication. Nothing is pre-extracted.
// The data is either a CD image (HTTP Range reads of /game/CD/NITRO.bin + .cue, or a local file: the
// catalogue is the ISO9660 tree, every byte comes from the bin) or a folder with the CD's files
// (fetched or read whole, by path). See ./source.js for how a source is found or chosen.
import { openCd, lbaToMsf } from '../cd/index.js';
import { guessFromName, sniff } from '../formats/detect.js';
import { decompress, isCompressed, uncompressedSize } from '../formats/lz.js';
import { cachedSource } from './source.js';
import { categorize, EXTRA_DIRS } from './categories.js';
import { DOCS, loadDocs } from './docs.js';
import { decodeText } from './encoding.js';

const LZ_EXT = new Set(['LB_', 'AN_', 'SP_', 'FN_', 'BI_', 'DA_']);

/** Byte-budgeted LRU of promises with in-flight de-dupe. */
function createLru(budget) {
  const map = new Map(); // key -> { p, size }
  let used = 0;
  return {
    get(key, load, sizeOf = (v) => v?.byteLength ?? 0) {
      const hit = map.get(key);
      if (hit) { map.delete(key); map.set(key, hit); return hit.p; }
      const entry = { p: null, size: 0 };
      entry.p = Promise.resolve().then(load).then((v) => {
        entry.size = sizeOf(v); used += entry.size;
        while (used > budget && map.size > 1) { const [k, e] = map.entries().next().value; if (e === entry) break; map.delete(k); used -= e.size; }
        return v;
      }, (e) => { map.delete(key); throw e; });
      map.set(key, entry);
      return entry.p;
    },
    clear() { map.clear(); used = 0; },
    get used() { return used; },
  };
}

function splitPath(path) {
  const i = path.lastIndexOf('/');
  return { dir: i >= 0 ? path.slice(0, i) : '', name: i >= 0 ? path.slice(i + 1) : path };
}

function makeAsset(entry) {
  const { dir, name } = splitPath(entry.path);
  const g = guessFromName(name);
  const dot = name.lastIndexOf('.');
  const top = entry.path.split('/')[0];
  const a = {
    id: entry.path, path: entry.path, name, base: dot > 0 ? name.slice(0, dot) : name, ext: g.ext, dir,
    source: 'iso', size: entry.size, lba: entry.lba, sectors: entry.sectors, date: entry.date,
    kind: g.kind, label: g.label, compressed: LZ_EXT.has(g.ext),
    cdOnly: EXTRA_DIRS.has(top) && entry.path.includes('/'), entry,
  };
  if (a.ext === 'PDF') { a.kind = 'pdf'; a.label = 'PDF document'; }
  if (a.ext === 'PCX') { a.kind = 'pcx'; a.label = 'ZSoft PCX image'; }
  if (a.ext === 'HLP') { a.kind = 'binary'; a.label = 'Windows Help file'; }
  a.category = categorize(a);
  return a;
}

function audioAsset(t) {
  const n = String(t.number).padStart(2, '0');
  const a = {
    id: `@audio/${n}`, path: `@audio/${n}`, name: `Track ${n}`, base: `Track ${n}`, ext: 'CDDA', dir: '@audio',
    source: 'cdda', size: t.length, lba: t.startLba, sectors: t.lengthSectors, title: t.title || `Track ${n}`,
    kind: 'cd-audio', label: 'Red Book CD audio (16-bit stereo 44.1 kHz PCM)', compressed: false, cdOnly: false, track: t,
    duration: t.durationSec,
  };
  a.category = categorize(a);
  return a;
}

function docAsset(d) {
  const { dir, name } = splitPath(d.path);
  const a = {
    id: `@docs/${d.path}`, path: `@docs/${d.path}`, name, base: name.replace(/\.md$/, ''), ext: 'MD', dir: dir ? `@docs/${dir}` : '@docs',
    source: 'doc', size: new TextEncoder().encode(d.text).length, title: d.title, kind: 'markdown', label: 'Project findings (Markdown)',
    compressed: false, cdOnly: false, doc: d,
  };
  a.category = categorize(a);
  return a;
}

/**
 * Open the game data and build the catalogue.
 * @param {object} found  a source from ./source.js (findSource / sourceFromFiles)
 * @returns {Promise<Disc>} see docs/ARCHITECTURE.md "ctx.data"
 */
export async function openDisc(found, { onProgress } = {}) {
  const docsP = loadDocs(); // in parallel with the disc reads
  const isCd = found.kind === 'cd';
  let cd = null, raw = null, source = null, dirs, files, readEntry, readEntryRange;
  if (isCd) {
    raw = found.bin;
    source = cachedSource(raw);
    onProgress?.('Reading ISO 9660 volume…');
    cd = await openCd(source, found.cueText);
    if (!cd.iso) throw Object.assign(new Error('No data track found in the cue sheet'), { code: 'format' });
    onProgress?.('Walking the directory tree…');
    const entries = await cd.iso.walk({ includeDirs: true });
    dirs = entries.filter((e) => e.isDir).map((e) => e.path);
    files = entries.filter((e) => !e.isDir);
    readEntry = (e) => cd.iso.readFile(e);
    readEntryRange = (e, o, l) => cd.iso.readFileRange(e, o, l);
  } else {
    // Folder: the catalogue is the file list. Paths are upper-cased (as on the CD) so that every
    // look-up by directory or name works whatever the folder's spelling; `file` keeps the real one.
    onProgress?.('Listing the game folder…');
    files = found.files.map((f) => ({ path: f.path.toUpperCase(), size: f.size, lba: null, sectors: null, date: f.date ?? null, file: f }));
    const set = new Set();
    for (const f of files) { let p = f.path; for (let i = p.lastIndexOf('/'); i > 0; i = p.lastIndexOf('/')) { p = p.slice(0, i); set.add(p); } }
    dirs = [...set];
    readEntry = (e) => found.read(e.file);
    readEntryRange = found.readRange ? (e, o, l) => found.readRange(e.file, o, l) : null;
  }
  const audioTracks = cd ? cd.audioTracks : [];

  await docsP;
  const assets = [
    ...files.map(makeAsset).sort((a, b) => a.path.localeCompare(b.path)),
    ...audioTracks.map(audioAsset),
    ...DOCS.map(docAsset),
  ];
  const byId = new Map(assets.map((a) => [a.id, a]));
  const byUpper = new Map(assets.map((a) => [a.id.toUpperCase(), a]));

  // Byte budgets: the whole data track is ~60 MB on disc, so these hold every file a session touches
  // without letting a long session grow without bound.
  const fileCache = createLru(96 * 2 ** 20);
  const assetCache = createLru(128 * 2 ** 20);

  /** Raw bytes of a disc file (as stored on the CD). */
  function readFile(pathOrAsset) {
    const a = typeof pathOrAsset === 'string' ? get(pathOrAsset) : pathOrAsset;
    if (!a) return Promise.reject(new Error(`No such asset: ${pathOrAsset}`));
    if (a.source === 'doc') return Promise.resolve(new TextEncoder().encode(a.doc.text));
    if (a.source === 'cdda') return Promise.reject(new Error('CD audio tracks are streamed; use ctx.data.sourceFor(asset) or ctx.audio'));
    return fileCache.get(a.id, () => readEntry(a.entry).then((u8) => (u8.byteOffset || u8.length !== u8.buffer.byteLength ? u8.slice() : u8)));
  }

  /** Bytes [offset, offset+length) of a disc file without reading the whole file. */
  function readRange(pathOrAsset, offset, length) {
    const a = typeof pathOrAsset === 'string' ? get(pathOrAsset) : pathOrAsset;
    if (a.source === 'cdda') return raw.read(a.track.offset + offset, Math.min(length, a.size - offset));
    if (a.source === 'doc') return readFile(a).then((b) => b.subarray(offset, offset + length));
    if (!readEntryRange) return readFile(a).then((b) => b.subarray(offset, offset + length));
    return readEntryRange(a.entry, offset, length);
  }

  /**
   * Decoded bytes: LZSS-decompressed for *_ game files, raw otherwise.
   * @returns {Promise<{ bytes: Uint8Array, raw: Uint8Array, compressed: boolean, size: number, uncompressedSize: number }>}
   */
  function readAsset(pathOrAsset) {
    const a = typeof pathOrAsset === 'string' ? get(pathOrAsset) : pathOrAsset;
    if (!a) return Promise.reject(new Error(`No such asset: ${pathOrAsset}`));
    return assetCache.get(a.id, async () => {
      const rawBytes = await readFile(a);
      if (a.compressed && isCompressed(rawBytes, a.name)) {
        const bytes = decompress(rawBytes);
        return { bytes, raw: rawBytes, compressed: true, size: rawBytes.length, uncompressedSize: uncompressedSize(rawBytes) };
      }
      return { bytes: rawBytes, raw: rawBytes, compressed: false, size: rawBytes.length, uncompressedSize: rawBytes.length };
    }, (v) => (v.compressed ? v.bytes.byteLength : 0));
  }

  /** Random-access byte source { size, read(offset, length) } for an asset (hex view, streaming). */
  function sourceFor(pathOrAsset, { decoded = false } = {}) {
    const a = typeof pathOrAsset === 'string' ? get(pathOrAsset) : pathOrAsset;
    if (decoded) return readAsset(a).then(({ bytes }) => ({ size: bytes.length, read: async (o, l) => bytes.subarray(o, o + l) }));
    return Promise.resolve({ size: a.size, read: (o, l) => readRange(a, o, l) });
  }

  function get(id) { return byId.get(id) ?? byUpper.get(String(id).toUpperCase()) ?? null; }

  async function readText(pathOrAsset, encoding = 'auto') {
    const { bytes } = await readAsset(pathOrAsset);
    return decodeText(bytes, encoding);
  }

  /** detect.js sniff on the decoded bytes (cached). */
  const sniffCache = new Map();
  function detect(pathOrAsset) {
    const a = typeof pathOrAsset === 'string' ? get(pathOrAsset) : pathOrAsset;
    if (!sniffCache.has(a.id)) sniffCache.set(a.id, readAsset(a).then(({ bytes }) => sniff(bytes, a.path)).catch((e) => { sniffCache.delete(a.id); throw e; }));
    return sniffCache.get(a.id);
  }

  // README facts for the Overview page.
  let readme = null;
  try { const r = get('README.TXT'); if (r) readme = (await readText(r)).text; } catch { /* optional */ }

  const dataBytes = files.reduce((n, f) => n + f.size, 0);
  const disc = {
    /** 'cd' | 'folder', a short name for it, and whether it was chosen in the browser (local files) or fetched. */
    kind: found.kind, label: found.label, local: !!found.local,
    binUrl: found.urls?.binUrl ?? null, cueUrl: found.urls?.cueUrl ?? null, dirUrl: found.urls?.dirUrl ?? null,
    /** Bytes of the whole image (cd) or of all files (folder). */
    size: isCd ? raw.size : dataBytes,
    // CD-only facts: empty / null for a folder.
    cue: cd?.cue ?? null, tracks: cd?.tracks ?? [], dataTrack: cd?.dataTrack ?? null, audioTracks,
    listing: cd?.listing ?? null, iso: cd?.iso ?? null, readme,
    volume: isCd ? {
      id: cd.iso.volumeId, system: cd.iso.systemId, publisher: cd.iso.publisherId, application: cd.iso.applicationId,
      created: cd.iso.creationDate, sectors: cd.iso.volumeSpaceSectors, xa: cd.iso.isXA, joliet: cd.iso.hasJoliet,
    } : { id: found.label, system: 'Folder', publisher: null, application: null, created: null, sectors: null, xa: false, joliet: false },
    dirs, assets, get, readFile, readRange, readAsset, readText, sourceFor, detect,
    /** Raw (uncached) and block-cached sources of the whole bin (null for a folder). Audio streaming should use `rawSource`. */
    rawSource: raw, source,
    byCategory(id) { return assets.filter((a) => a.category === id); },
    /** Glob-ish lookup: find('TRACKS/TRACK*.LB_') or a RegExp. */
    find(pattern) {
      const re = pattern instanceof RegExp ? pattern : new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
      return assets.filter((a) => re.test(a.path));
    },
    msf: lbaToMsf,
    caches: { fileCache, assetCache },
    /** Bytes held by the read caches (debug / smoke test). */
    cacheStats: () => ({ fileBytes: fileCache.used, assetBytes: assetCache.used }),
  };
  return disc;
}
