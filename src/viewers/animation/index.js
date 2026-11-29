// Animations plug-in: ANIMS/*.AN_ (DeluxePaint LPF). Viewer (player) + "animations" collection
// (category page grouped by purpose, and a compare-levels page per shop category).
// Heavy code (decoders, player UI) is loaded lazily from render/thumbnail.
import { defineViewer, defineCollection } from '../registry.js';
import { SHOP_CATEGORIES, animPurpose } from './meta.js';
import './animation.css';

const isAnim = (a) => a.source === 'iso' && a.ext === 'AN_';

export default [
  defineViewer({
    id: 'animation',
    title: 'Animation',
    match: (a) => (isAnim(a) ? 80 : 0),
    async thumbnail(asset, ctx) {
      const { summarize, indicesCanvas } = await import('./model.js');
      const s = await summarize(asset, ctx);
      return indicesCanvas(s.thumbIndices, s.width, s.height, s.anim.palette, s.cropBox);
    },
    async render(container, asset, ctx) {
      const { renderPlayer } = await import('./player.js');
      return renderPlayer(container, asset, ctx);
    },
    related(asset, ctx) {
      const p = animPurpose(asset.base);
      const out = [];
      if (p.group === 'shop') {
        out.push({ href: ctx.routes.item('animations', p.cat.id), label: `${p.cat.title}: compare levels 1–4`, why: 'same shop category' });
        for (let l = 1; l <= 4; l++) if (l !== p.level) out.push({ path: `ANIMS/${p.cat.anim}${l}.AN_`, label: `${p.cat.anim}${l}.AN_`, why: `level ${l}` });
        const spr = { pitcrew: 'PITCREW', mechanic: 'MECHANIC', engine: 'ENGINE', brakes: 'BRAKES', tyres: 'TYRE' }[p.cat.id];
        out.push({ path: `SPRITES/${spr}.SP_`, label: `${spr}.SP_`, why: 'shop icon' }, { path: 'PICTURES/SHOP.LB_', label: 'SHOP.LB_', why: 'shop screen' });
      } else if (asset.base === 'DONE') out.push({ path: 'SPRITES/DONE.SP_', label: 'DONE.SP_', why: 'shop exit icon' }, { path: 'PICTURES/SHOP.LB_', label: 'SHOP.LB_', why: 'shop screen' });
      else if (asset.base === 'CONTROL') out.push({ path: 'PICTURES/CONTROL.LB_', label: 'CONTROL.LB_', why: 'controls screen' }, { path: 'SPRITES/CONTROL.SP_', label: 'CONTROL.SP_', why: 'controls sprites' });
      else if (asset.base === 'GAMEWON') out.push({ path: 'PICTURES/CONGRATU.LB_', label: 'CONGRATU.LB_', why: 'shown with it' });
      else if (asset.base === 'TITLE') out.push({ path: 'PICTURES/TORCLOGO.LB_', label: 'TORCLOGO.LB_', why: 'what the game shows instead' });
      return out.filter((x) => x.href || ctx.data.get(x.path));
    },
  }),
  defineCollection({
    id: 'animations',
    category: 'animations',
    title: 'By purpose',
    priority: 0,
    async items() {
      return SHOP_CATEGORIES.map((c) => ({ key: c.id, title: `${c.title} — compare levels`, subtitle: `ANIMS/${c.anim}1–4.AN_ played in sync` }));
    },
    async render(container, ctx) {
      const { renderGallery } = await import('./gallery.js');
      return renderGallery(container, ctx);
    },
    async renderItem(container, key, ctx) {
      const { renderCompare } = await import('./gallery.js');
      return renderCompare(container, key, ctx);
    },
  }),
];
