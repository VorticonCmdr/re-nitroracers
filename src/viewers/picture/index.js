// Pictures — viewer for the 113 IFF `.LB_` pictures (PICTURES/, TRACKS/, MASKS/), an IFF structure tab,
// and the grouped "Pictures" category page. Heavy code is loaded lazily (view.js, structure.js, collection.js).
import { defineViewer, defineCollection } from '../registry.js';
import { kindOf, trackNo, trackPaths, paletteClients, SEQUENCES } from './meta.js';
import './picture.css';

const isLB = (a) => a.source === 'iso' && a.ext === 'LB_' && !a.cdOnly;

/** Natural comparison partner for a picture (same size, related content). */
export const COMPARE_WITH = {
  NEARLY: 'PICTURES/EASY.LB_', EASY: 'PICTURES/NEARLY.LB_', CONGRATU: 'PICTURES/EASY.LB_',
  SINGLE: 'PICTURES/MULTINET.LB_', MULTINET: 'PICTURES/SINGLE.LB_', RACE_P: 'PICTURES/OVER_P.LB_', OVER_P: 'PICTURES/RACE_P.LB_',
  NET: 'PICTURES/NETPIC.LB_', NETPIC: 'PICTURES/NET.LB_', SHOP: 'PICTURES/CONTROL.LB_', CONTROL: 'PICTURES/SHOP.LB_',
  MAIN: 'PICTURES/TITLE.LB_', TITLE: 'PICTURES/MAIN.LB_',
};
export function comparePartner(asset) {
  const k = kindOf(asset), n = trackNo(asset);
  if (k === 'preview' || k === 'mask') return trackPaths(n).track;
  if (k === 'track') return trackPaths(n).preview;
  if (/^CREDITS[1-4]$/.test(asset.base)) { const i = +asset.base.slice(-1); return `PICTURES/CREDITS${i === 4 ? 1 : i + 1}.LB_`; }
  return COMPARE_WITH[asset.base] || null;
}

async function thumb(asset, ctx) {
  const { thumbnailFor } = await import('./thumbs.js');
  return thumbnailFor(asset, ctx);
}

const stem = (b) => b.replace(/\d+$/, '').replace(/^MECHANI$/, 'MECHANIC');

export default [
  defineViewer({
    id: 'picture',
    title: 'Picture',
    match: (a) => (isLB(a) ? (a.dir === 'MASKS' ? 62 : 60) : 0),
    thumbnail: thumb,
    async render(container, asset, ctx) {
      const { renderPicture } = await import('./view.js');
      return renderPicture(container, asset, ctx);
    },
    related(asset, ctx) {
      const out = [];
      const k = kindOf(asset), n = trackNo(asset);
      // The shell already lists same-track-number and same-stem assets; add what it cannot know.
      const shellCovers = (p) => {
        const b = p.split('/').pop().replace(/\.[^.]*$/, '');
        const m = /^(?:TRACK|PRE|CROWD|TRAF)(\d\d)M?$/.exec(b);
        if (n && m && +m[1] === n) return true;
        return !n && stem(b) === stem(asset.base) && b.length >= 3;
      };
      const push = (path, label, why) => { if (path && path !== asset.path && (!ctx?.data || ctx.data.get(path)) && !out.some((x) => x.path === path) && !shellCovers(path)) out.push({ path, label, why }); };
      for (const c of paletteClients(asset)) push(c.path, c.path.split('/').pop(), c.why);
      for (const seq of Object.values(SEQUENCES)) {
        const i = seq.indexOf(asset.path);
        if (i >= 0) { push(seq[i - 1], seq[i - 1]?.split('/').pop(), 'previous in sequence'); push(seq[i + 1], seq[i + 1]?.split('/').pop(), 'next in sequence'); }
      }
      const cmp = comparePartner(asset);
      if (cmp && k === 'picture') push(cmp, cmp.split('/').pop(), 'compare');
      if (k === 'track' && n !== 1) push('SPRITES/CARDD.SP_', 'CARDD.SP_', 'cars use 128–191 (shared)');
      return out;
    },
  }),
  defineViewer({
    id: 'picture-iff',
    title: 'IFF',
    tabLabel: 'IFF chunks',
    match: (a) => (isLB(a) ? 55 : 0),
    async render(container, asset, ctx) {
      const { renderStructure } = await import('./structure.js');
      return renderStructure(container, asset, ctx);
    },
  }),
  defineCollection({
    id: 'pictures',
    category: 'pictures',
    title: 'By role',
    priority: 0,
    async items(ctx) {
      // Item list (used by the shell for search/prev-next on item pages); the page itself is rendered by render().
      return ctx.data.byCategory('pictures').map((a) => ({ key: a.base, title: a.name, thumbnail: (c) => c.registry.thumbnail(a, c) }));
    },
    async renderItem(container, key, ctx) {
      // Item pages are not used (cards open the asset page), but keep deep links working.
      ctx.navigate(ctx.routes.asset(`PICTURES/${key}.LB_`, { in: 'pictures' }), { replace: true });
    },
    async render(container, ctx) {
      const { renderPicturesPage } = await import('./collection.js');
      return renderPicturesPage(container, ctx);
    },
  }),
];

