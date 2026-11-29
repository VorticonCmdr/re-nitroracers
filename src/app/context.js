// Builds the `ctx` object handed to viewer plug-ins. Contract: docs/ARCHITECTURE.md.
import * as ui from '../ui/index.js';
import { routes } from './router.js';
import { DOCS, docsMentioning } from './docs.js';
import { CATEGORIES } from './categories.js';
import { decodeCp437 } from './encoding.js';

/** ctx.cache keeps the most recently used entries (decoded sprite sets, palettes, PCM…), not all. */
const MEMO_MAX = 300;
const GAMEDATA = import.meta.glob('/src/data/*.json', { import: 'default' });

export function createBaseContext({ disc, router, audio, settings, scheduler, keys, registry, shell }) {
  const memo = new Map();
  let gamedataP = null;
  const base = {
    version: 1,
    data: disc,
    cd: disc,
    ui,
    audio,
    settings,
    scheduler,
    registry,
    routes,
    categories: CATEGORIES,
    docs: { list: DOCS, mentioning: docsMentioning, route: (path) => routes.asset(`@docs/${path}`) },
    navigate: (to, opts) => router.navigate(to, opts),
    /** Query params of the current route (a fresh copy): `?tab=…&f=12` -> { tab, f: '12' }. */
    get params() { return { ...router.current.params }; },
    /**
     * Persist view sub-state in the URL: merges `patch` into the current route's params with
     * history.replaceState semantics (no history entry, no re-render). null / '' removes a key.
     * Shell-owned keys: tab, in, q, view, focus, offset, length, bytes, h. Prefix nothing else; keep keys short.
     */
    setParams: (patch) => router.setParams(patch),
    toast: ui.toast,
    /** Memoised async computation shared across viewers (in memory, for the session). */
    cache(key, fn) {
      let p = memo.get(key);
      if (p) { memo.delete(key); memo.set(key, p); return p; } // LRU touch
      p = Promise.resolve().then(fn).catch((e) => { memo.delete(key); throw e; });
      memo.set(key, p);
      while (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
      return p;
    },
    /**
     * src/data/gamedata.json (facts extracted from NITRO.EXE) or null if not present. The file holds
     * tables and labels only; the shop's item descriptions are game text, so they are read here from
     * the user's own LANGUAGE/SHOP*.TXT and filled in as shop.categories[].levels[].description[lang].
     */
    gamedata() {
      if (!gamedataP) {
        const loader = GAMEDATA['/src/data/gamedata.json'];
        gamedataP = loader ? loader().then(async (gd) => {
          for (const l of gd?.languages || []) {
            const a = l.shopText && disc.get(l.shopText);
            if (!a) continue;
            try {
              const bytes = await disc.readFile(a);
              const end = bytes.indexOf(0x1a); // DOS end-of-file mark
              const lines = decodeCp437(end < 0 ? bytes : bytes.subarray(0, end)).split(/\r?\n/).map((s) => s.replace(/ {2,}/g, ' ').trim()).filter(Boolean);
              gd.shop?.categories?.forEach((c, ci) => c.levels.forEach((lv, li) => { (lv.description ||= {})[l.id] = lines[ci * 4 + li] ?? null; }));
            } catch (e) { console.warn(`${l.shopText} could not be read`, e); }
          }
          return gd;
        }).catch((e) => { console.warn('gamedata.json failed to load', e); return null; }) : Promise.resolve(null);
      }
      return gamedataP;
    },
    /** Open an asset (or id) in the detail view. */
    open(assetOrId, params) { router.navigate(routes.asset(assetOrId, params)); },
    shell,
    keysManager: keys,
  };
  return base;
}

/**
 * Per-view context: base + lifetime-scoped helpers. `dispose()` is called by the shell when the view
 * goes away (aborts `signal`, pops key bindings, runs registered cleanups).
 */
export function createViewContext(base, { asset = null, item = null, setInspector, setActions } = {}) {
  const ac = new AbortController();
  const cleanups = [];
  const live = new Set(); // ctx.audio.mix() voices
  cleanups.push(() => { for (const v of live) v.stop(); live.clear(); });
  const ctx = Object.create(base);
  Object.assign(ctx, {
    asset, item,
    signal: ac.signal,
    get disposed() { return ac.signal.aborted; },
    /** Register cleanup to run when the view is disposed. */
    onDispose(fn) { cleanups.push(fn); },
    /** Bind keys while this view is mounted: ctx.keys({ 'ArrowLeft': fn, 'shift+g': { fn, desc } }) */
    keys(map) { const pop = base.keysManager.layer(map, 'Viewer'); cleanups.push(pop); return pop; },
    /** Replace the viewer-provided inspector sections (same shape as viewer.inspector() returns). */
    setInspector: (sections) => setInspector?.(sections),
    /** Put extra controls (Nodes) into the detail header's action area. */
    setActions: (nodes) => setActions?.(nodes),
    /** ctx.audio with mix() scoped to this view: mixed one-shots still sounding are stopped on dispose. */
    audio: base.audio && Object.create(base.audio, { mix: { value: (buffer, opts) => {
      const v = base.audio.mix(buffer, opts);
      live.add(v); v.ended.then(() => live.delete(v));
      return v;
    } } }),
    /** Like base.setParams, but ignored once this view has been disposed (late async callbacks). */
    setParams: (patch) => { if (!ac.signal.aborted) base.setParams(patch); },
  });
  ctx.dispose = () => { ac.abort(); while (cleanups.length) { try { cleanups.pop()(); } catch (e) { console.error(e); } } };
  return ctx;
}
