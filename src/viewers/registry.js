// Viewer plug-in registry. See docs/ARCHITECTURE.md for the full contract.
//
// Every folder `src/viewers/<name>/index.js` is discovered automatically. Its default export is:
//   - a viewer      defineViewer({ id, title, match, render, thumbnail?, inspector?, related?, ... })
//   - a collection  defineCollection({ id, category, title, items, renderItem?, render?, ... })
//   - or an array of those.
// Modules load in parallel at start-up; a module that throws is reported and skipped (the app keeps working).

const MODULES = import.meta.glob('./*/index.js');

/** Identity helpers that tag the object's type (and document the shape in one place). */
export const defineViewer = (v) => ({ type: 'viewer', ...v });
export const defineCollection = (c) => ({ type: 'collection', ...c });

export function createRegistry() {
  const viewers = [];
  const collections = [];
  const errors = [];
  const thumbCache = new Map(); // `${viewerId}:${assetId}` -> Promise<ImageBitmap|HTMLCanvasElement|null>

  function add(x, from) {
    if (!x) return;
    if (Array.isArray(x)) return x.forEach((y) => add(y, from));
    const type = x.type || (x.category && x.items ? 'collection' : 'viewer');
    if (type === 'collection') {
      if (!x.id || !x.category) return errors.push({ module: from, error: new Error('collection needs id and category') });
      collections.push({ priority: 0, ...x, module: from });
    } else {
      if (!x.id || typeof x.match !== 'function' || typeof x.render !== 'function') return errors.push({ module: from, error: new Error('viewer needs id, match() and render()') });
      if (viewers.some((v) => v.id === x.id)) return errors.push({ module: from, error: new Error(`duplicate viewer id "${x.id}"`) });
      viewers.push({ ...x, module: from });
    }
  }

  async function load() {
    const entries = Object.entries(MODULES);
    const results = await Promise.allSettled(entries.map(([, loader]) => loader()));
    results.forEach((r, i) => {
      const from = entries[i][0];
      if (r.status === 'rejected') { console.error(`[viewers] ${from} failed to load`, r.reason); errors.push({ module: from, error: r.reason }); }
      else add(r.value.default ?? r.value.viewers ?? r.value.viewer, from);
    });
    return { viewers, collections, errors };
  }

  /** All viewers whose match(asset) > 0, best first: [{ viewer, score }]. */
  function viewersFor(asset) {
    const out = [];
    for (const v of viewers) {
      let s = 0;
      try { s = Number(v.match(asset)) || 0; } catch (e) { console.error(`[viewers] ${v.id}.match threw`, e); }
      if (s > 0) out.push({ viewer: v, score: s });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /** Highest-priority collection that claims a category id (e.g. 'tracks'), or null. */
  function collectionFor(category) {
    return collections.filter((c) => c.category === category).sort((a, b) => b.priority - a.priority)[0] || null;
  }

  /**
   * Thumbnail for an asset from the best viewer that offers one. Runs through the idle scheduler
   * (priority: lower = sooner), cached in memory. Resolves to an ImageBitmap/canvas or null.
   */
  function thumbnail(asset, ctx, { priority = 10 } = {}) {
    const v = viewersFor(asset).find((x) => typeof x.viewer.thumbnail === 'function')?.viewer;
    if (!v) return null;
    const key = `${v.id}:${asset.id}`;
    if (thumbCache.has(key)) {
      const hit = thumbCache.get(key);
      thumbCache.delete(key); thumbCache.set(key, hit); // LRU touch
      ctx.scheduler.prioritize(key, priority);
      return hit;
    }
    const p = ctx.scheduler.schedule(async () => {
      const r = await v.thumbnail(asset, ctx);
      return r ? normalizeThumb(r) : null;
    }, { key, priority }).catch((e) => {
      if (e?.name !== 'AbortError') console.warn(`[viewers] thumbnail ${key} failed:`, e);
      thumbCache.delete(key);
      return null;
    });
    thumbCache.set(key, p);
    // Bounded: ≤ MAX_THUMBS bitmaps (≤ 360 px each). Cards copy the bitmap into their own canvas, so an
    // evicted entry is simply re-rendered (from cached decoded bytes) if it scrolls into view again.
    while (thumbCache.size > MAX_THUMBS) thumbCache.delete(thumbCache.keys().next().value);
    return p;
  }

  return { load, add, viewers, collections, errors, viewersFor, collectionFor, thumbnail, hasThumbnail: (a) => viewersFor(a).some((x) => x.viewer.thumbnail) };
}

const MAX_THUMB = 360;
const MAX_THUMBS = 400;
async function normalizeThumb(r) {
  if (r instanceof ImageData) { const c = document.createElement('canvas'); c.width = r.width; c.height = r.height; c.getContext('2d').putImageData(r, 0, 0); r = c; }
  const w = r.width, hh = r.height;
  if (!w || !hh) return null;
  if (Math.max(w, hh) <= MAX_THUMB) return r;
  const s = MAX_THUMB / Math.max(w, hh);
  try { return await createImageBitmap(r, { resizeWidth: Math.round(w * s), resizeHeight: Math.round(hh * s), resizeQuality: 'high' }); } catch { return r; }
}
