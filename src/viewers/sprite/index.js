// Sprites, fonts and car-collision masks. Light entry: every heavy module is imported lazily.
//   SPRITES/*.SP_  -> 'sprites'   (Sheet / Frame / Turntable / Animate)
//   FONTS/*.FN_    -> 'font'      (text tester, glyph grid, colour mapping)
//   CAR2CAR.DA_    -> 'car2car'   (zone-mask rosette)
//   category 'sprites' -> collection grouped by kind (the flat file grid stays under "Files")
import { defineViewer, defineCollection } from '../registry.js';
import './sprite.css';

const thumbs = () => import('./thumbs.js');

export default [
  defineViewer({
    id: 'sprites',
    title: 'Sprites',
    match: (a) => (a.source === 'iso' && a.ext === 'SP_' ? 80 : 0),
    async thumbnail(asset, ctx) { return (await thumbs()).spriteThumbnail(asset, ctx); },
    async render(container, asset, ctx) { return (await import('./sprite-view.js')).renderSprites(container, asset, ctx); },
    related(asset) {
      const m = /^(CAR|CROWD|TRAF)(\d\d)$/.exec(asset.base);
      const out = [];
      if (m) out.push({ path: `TRACKS/TRACK${m[2]}.LB_`, label: `TRACK${m[2]}.LB_`, why: 'palette donor' });
      if (asset.base.startsWith('CAR')) out.push({ path: 'CAR2CAR.DA_', label: 'CAR2CAR.DA_', why: 'collision zones' });
      return out;
    },
  }),
  defineViewer({
    id: 'font',
    title: 'Font',
    match: (a) => (a.source === 'iso' && a.ext === 'FN_' ? 80 : 0),
    async thumbnail(asset, ctx) { return (await thumbs()).fontThumbnail(asset, ctx); },
    async render(container, asset, ctx) { return (await import('./font-view.js')).renderFont(container, asset, ctx); },
  }),
  defineViewer({
    id: 'car2car',
    title: 'Collision masks',
    match: (a) => (a.source === 'iso' && a.name === 'CAR2CAR.DA_' ? 85 : 0),
    async thumbnail(asset, ctx) { return (await thumbs()).collisionThumbnail(asset, ctx); },
    async render(container, asset, ctx) { return (await import('./collision-view.js')).renderCollision(container, asset, ctx); },
    related: () => [{ path: 'SPRITES/CARDD.SP_', label: 'CARDD.SP_', why: 'car sprites' }],
  }),
  defineCollection({
    id: 'sprite-kinds',
    category: 'sprites',
    title: 'By kind',
    async render(container, ctx) { return (await import('./collection.js')).renderSpriteCollection(container, ctx); },
  }),
];
