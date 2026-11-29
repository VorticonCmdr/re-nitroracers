// Sprites category page: the 87 sprite sets grouped by what they depict (Cars / Crowds / Start lights /
// Pickups & pit / Shop & menu UI / Unused). Cards are plain links to the asset pages (prev/next = the
// category list); the shell keeps the flat "Files" view one click away.
import { spriteMeta } from '../../formats/sprite-meta.js';
import { CATEGORY_INFO, CATEGORY_ORDER, categoryBucket, loadSpriteSet } from './shared.js';

export function renderSpriteCollection(container, ctx) {
  const { h, icon, fuzzy, highlight, formatBytes } = ctx.ui;
  const assets = ctx.data.byCategory('sprites').filter((a) => a.ext === 'SP_').sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const items = assets.map((a) => ({ a, meta: spriteMeta(a.path) }));
  const buckets = CATEGORY_ORDER.map((id) => ({ id, info: CATEGORY_INFO[id], items: items.filter((x) => categoryBucket(x.meta.category) === id) })).filter((b) => b.items.length);
  let q = '';

  const filter = h('input.input.browse-filter.spc-filter', { type: 'search', placeholder: 'Filter sprite sets…', 'aria-label': 'Filter sprite sets', spellcheck: false });
  const jump = h('div.spc-jump', buckets.map((b) => h('button.spc-jumpbtn', { type: 'button', on: { click: () => secs.get(b.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) } }, icon(b.info.icon, 12), h('span', b.info.title), h('span.spc-n', String(b.items.length)))));
  const count = h('span.browse-count.mono');
  const scroller = h('div.spc', { tabindex: '-1' });
  const root = h('div.spc-root', h('div.browse-toolbar.spc-bar', jump, h('div.spacer'), h('label.filter-wrap', icon('search', 14), filter), count), scroller);
  container.append(root);

  const secs = new Map(), cards = [];
  const io = new IntersectionObserver((ents) => { for (const e of ents) if (e.isIntersecting) { io.unobserve(e.target); e.target._load?.(); } }, { root: scroller, rootMargin: '300px' });
  let prio = 0;
  for (const b of buckets) {
    const grid = h('div.spc-grid');
    const sec = h('section.spc-sec', h('header.spc-sec-h', h('span.spc-sec-ic', icon(b.info.icon, 16)), h('h2', b.info.title), h('span.spc-sec-n.mono', String(b.items.length)), b.info.blurb ? h('p', b.info.blurb) : null), grid);
    secs.set(b.id, sec); scroller.append(sec);
    for (const { a, meta } of b.items) {
      const thumb = h('div.card-thumb', h('div.skel.skel-fill'));
      const sub = h('div.card-sub', subtitle(a, meta));
      const title = h('div.card-title', a.name);
      const card = h('a.card.spc-card', { href: ctx.routes.asset(a, { in: 'sprites' }), attrs: { 'data-tip': meta.description } }, thumb, h('div.card-meta', title, sub));
      const p = prio++;
      card._load = () => {
        const t = ctx.registry.thumbnail(a, ctx, { priority: p });
        if (!t) { thumb.replaceChildren(h('div.glyph', icon('sprite', 22))); return; }
        t.then((bmp) => {
          if (bmp) { const c = h('canvas.thumb-img.pixelated'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); thumb.replaceChildren(c); } else thumb.replaceChildren(h('div.glyph', icon('sprite', 22)));
          loadSpriteSet(ctx, a).then((s) => { sub.textContent = subtitle(a, s.meta, s); }).catch(() => {});
        });
      };
      io.observe(card);
      grid.append(card);
      cards.push({ a, meta, card, title, sec: b.id });
    }
  }

  function apply() {
    let shown = 0;
    const vis = new Map();
    for (const c of cards) {
      const m = q ? fuzzy(q, `${c.a.name} ${c.meta.description}`) : true;
      c.card.hidden = !m; if (m) { shown++; vis.set(c.sec, (vis.get(c.sec) || 0) + 1); }
      const tm = q && fuzzy(q, c.a.name);
      c.title.replaceChildren(tm ? highlight(c.a.name, tm.indices) : c.a.name);
    }
    for (const [id, sec] of secs) sec.hidden = !vis.get(id);
    count.textContent = q ? `${shown} / ${cards.length}` : String(cards.length);
  }
  let t = 0;
  filter.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { q = filter.value.trim(); apply(); }, 60); });
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (filter.value) { filter.value = ''; q = ''; apply(); } else filter.blur(); e.stopPropagation(); }
    if (e.key === 'Enter' || e.key === 'ArrowDown') { const c = cards.find((x) => !x.card.hidden); if (c) { e.preventDefault(); if (e.key === 'Enter') ctx.navigate(c.card.getAttribute('href')); else c.card.focus(); } }
  });
  // arrow navigation between cards
  scroller.addEventListener('keydown', (e) => {
    const cur = document.activeElement?.closest?.('.spc-card'); if (!cur) return;
    const vis = cards.filter((x) => !x.card.hidden).map((x) => x.card), i = vis.indexOf(cur);
    let j = null;
    if (e.key === 'ArrowRight') j = i + 1; else if (e.key === 'ArrowLeft') j = i - 1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const r = cur.getBoundingClientRect(), dir = e.key === 'ArrowDown' ? 1 : -1;
      let best = null, bd = Infinity;
      for (const c of vis) { const q2 = c.getBoundingClientRect(); if ((q2.top - r.top) * dir <= 4) continue; const d = Math.abs(q2.top - r.top) * 4 + Math.abs(q2.left - r.left); if (d < bd) { bd = d; best = c; } }
      if (best) { e.preventDefault(); best.focus(); best.scrollIntoView({ block: 'nearest' }); }
      return;
    }
    if (j != null && vis[j]) { e.preventDefault(); vis[j].focus(); vis[j].scrollIntoView({ block: 'nearest' }); }
  });
  apply();
  void formatBytes;
  return () => { io.disconnect(); clearTimeout(t); };
}

function subtitle(a, meta, s) {
  if (!s) return `${(a.size / 1024).toFixed(a.size < 10240 ? 1 : 0)} KB · ${meta.category === 'cars' ? 'car set' : meta.category}`;
  const n = s.frames.length;
  if (meta.category === 'cars') return meta.name === 'CARDD' ? `${n} frames · default set` : `${n} frames · ${meta.frameGrouping.variants} tilt${meta.frameGrouping.variants > 1 ? 's' : ''}`;
  const anims = s.groups.filter((g) => g.type === 'animation').length;
  if (anims) return `${n} frames · ${anims} animation${anims > 1 ? 's' : ''}`;
  const d = s.dims;
  return `${n} frame${n > 1 ? 's' : ''} · ${d.minW === d.maxW && d.minH === d.maxH ? `${d.maxW}×${d.maxH}` : `up to ${d.maxW}×${d.maxH}`}`;
}
