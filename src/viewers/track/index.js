// Tracks collection: the 30 race tracks as layered, explorable composites (background, mask, 5 DATA layers,
// 8 AI racing lines, start grid, motion tables...). Everything is decoded from the CD at runtime.
// Heavy code lives in lazily imported modules; this file only registers.
import { defineViewer, defineCollection } from '../registry.js';
import { TRACK_NAMES } from '../../formats/track.js';
import './track.css';

const pad2 = (n) => String(n).padStart(2, '0');
const NAMES = Array.from({ length: 30 }, (_, i) => TRACK_NAMES[i + 1]); // single source: src/formats/track.js

/** Map a single track file to (track number, preset) for the per-file explorer tab. */
function fileTrack(a) {
  if (a.source !== 'iso') return null;
  let m;
  // Score 58: the file's own viewer (Picture 60/62, Logic layers / Racing line 85) is the default tab;
  // the Track explorer shows the same file in context as the second tab.
  if (a.dir === 'TRACKS' && (m = /^TRACK(\d\d)$/.exec(a.base))) return { n: +m[1], preset: { layers: [] }, score: 58 };
  if (a.dir === 'MASKS' && (m = /^TRACK(\d\d)M$/.exec(a.base))) return { n: +m[1], preset: { layers: ['mask'] }, score: 58 };
  if (a.dir === 'DATA' && (m = /^TRACK(\d\d)$/.exec(a.base))) return { n: +m[1], preset: { layers: ['surface', 'walls'] }, score: 58 };
  if (a.dir === 'PATHS' && (m = /^P_(\d\d)_0(\d)$/.exec(a.base))) return { n: +m[1], preset: { layers: ['lines'], line: +m[2] }, score: 58 };
  return null;
}
const valid = (x) => x && x.n >= 1 && x.n <= 30;

async function orderedItems(ctx) {
  const { trackMeta, sortTracks } = await import('./collection.js');
  const meta = await trackMeta(ctx);
  const order = sortTracks(meta, ctx.settings.get('track.sort', 'number'));
  return order.map((t) => ({
    key: pad2(t.n), title: t.name,
    subtitle: `Track ${pad2(t.n)}${t.mode ? ` · ${t.mode === 'arcade' ? 'Arcade' : 'Management'} #${t.modeOrder}` : ''}${t.laps ? ` · ${t.laps} laps` : ''}`,
    thumbnail: (c) => import('./collection.js').then((m) => m.thumbnail(c, t.n)),
  }));
}

export default [
  defineCollection({
    id: 'tracks', category: 'tracks', title: 'Race tracks', priority: 10,
    items: orderedItems,
    async render(container, ctx) { const { renderCollection } = await import('./collection.js'); return renderCollection(container, ctx); },
    itemTabs: [{ id: 'explore', label: 'Explorer', icon: 'layers' }, { id: 'preview', label: 'Loading screen', icon: 'image' }],
    async renderItem(container, key, ctx, tabId) {
      const n = Number(key);
      if (!(n >= 1 && n <= 30)) throw new Error(`No track “${key}” (1..30)`);
      if (tabId === 'preview') { const { renderPreview } = await import('./collection.js'); return renderPreview(container, n, ctx); }
      const { renderExplorer } = await import('./explorer.js');
      return renderExplorer(container, n, ctx);
    },
    async itemInspector(key, ctx) { const { trackInspector } = await import('./collection.js'); return trackInspector(ctx, Number(key)); },
  }),
  defineViewer({
    id: 'track-file', title: 'Track explorer', tabLabel: 'Track explorer',
    match: (a) => { const x = fileTrack(a); return valid(x) ? x.score : 0; },
    async render(container, asset, ctx) {
      const x = fileTrack(asset);
      const { renderExplorer } = await import('./explorer.js');
      return renderExplorer(container, x.n, ctx, { preset: x.preset, openFull: ctx.routes.item('tracks', pad2(x.n)) });
    },
    related(asset, ctx) {
      const x = fileTrack(asset);
      return valid(x) ? [{ href: ctx.routes.item('tracks', pad2(x.n)), label: `Track ${pad2(x.n)} · ${NAMES[x.n - 1]}`, why: 'full layered composite' }] : [];
    },
  }),
];
