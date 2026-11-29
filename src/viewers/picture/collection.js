// "Pictures" category page: PICTURES/ grouped by role in the game, in game-flow order.
import { GROUPS, PICTURES, trackNo, pad2 } from './meta.js';

export async function renderPicturesPage(container, ctx) {
  const { h, icon } = ctx.ui;
  const gd = await ctx.gamedata();
  if (ctx.disposed) return undefined;
  const all = ctx.data.byCategory('pictures');
  const byGroup = Object.fromEntries(GROUPS.map((g) => [g.id, []]));
  for (const a of all) {
    const n = trackNo(a);
    const g = n ? 'loading' : PICTURES[a.base]?.group || 'menus';
    byGroup[g].push(a);
  }
  // order: as listed in PICTURES (game flow), loading screens by track number
  const order = Object.keys(PICTURES);
  for (const g of GROUPS) byGroup[g.id].sort((x, y) => (trackNo(x) ?? 0) - (trackNo(y) ?? 0) || order.indexOf(x.base) - order.indexOf(y.base));

  const cardInfo = (a) => {
    const n = trackNo(a);
    if (n) {
      const t = gd?.tracks?.[n - 1];
      return { title: t?.name || `Track ${pad2(n)}`, sub: `${a.base} · ${t ? `${t.mode === 'arcade' ? 'Arcade' : 'Mgmt'} #${t.modeOrder} · ${t.laps} laps` : ''}`, badge: pad2(n) };
    }
    return { title: PICTURES[a.base]?.title || a.base, sub: a.name };
  };

  const filter = h('input.input.browse-filter', { type: 'search', placeholder: 'Filter pictures…', 'aria-label': 'Filter pictures', spellcheck: false });
  const sizeRange = h('input.size-range', { type: 'range', min: '120', max: '320', step: '8', value: String(ctx.settings.get('picture.cardSize', 200)), 'aria-label': 'Card size', attrs: { 'data-tip': 'Card size' } });
  const countEl = h('span.browse-count.mono');
  const toolbar = h('div.browse-toolbar',
    h('nav.picg-jump', GROUPS.map((g) => h('a.picg-jump-link', { href: '#', on: { click: (e) => { e.preventDefault(); body.querySelector(`[data-group="${g.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } }, g.title, h('span.picg-jump-n', String(byGroup[g.id].length))))),
    h('div.spacer'), h('label.filter-wrap', icon('search', 14), filter), countEl, h('span.size-wrap', icon('image', 12), sizeRange));
  const body = h('div.picg-body', { tabindex: '-1' });
  const root = h('div.picg', toolbar, body);
  root.style.setProperty('--card', `${sizeRange.value}px`);
  container.append(root);
  sizeRange.addEventListener('input', () => { root.style.setProperty('--card', `${sizeRange.value}px`); ctx.settings.set('picture.cardSize', Number(sizeRange.value)); });

  let prio = 0;
  const cards = [];
  for (const g of GROUPS) {
    const items = byGroup[g.id];
    if (!items.length) continue;
    const grid = h('div.picg-grid', { role: 'list' });
    const sec = h('section.picg-section', { dataset: { group: g.id } },
      h('header.picg-head', h('h2', g.title), h('span.picg-count.mono', String(items.length)), h('span.picg-blurb', g.blurb)), grid);
    body.append(sec);
    items.forEach((a, i) => {
      const info = cardInfo(a);
      const thumb = h('div.card-thumb', h('div.skel.skel-fill'));
      const card = h('a.card.picg-card', { href: ctx.routes.asset(a, { in: 'pictures' }), role: 'listitem', dataset: { id: a.id }, 'aria-label': `${info.title}, ${a.name}` },
        thumb,
        g.id === 'loading' ? h('span.picg-badge.mono', info.badge) : null,
        (g.id === 'boot' || g.id === 'credits') ? h('span.picg-step.mono', String(i + 1)) : null,
        h('div.card-meta', h('div.card-title', info.title), h('div.card-sub', info.sub)));
      grid.append(card);
      cards.push({ el: card, a, text: `${info.title} ${a.name} ${info.sub} ${g.title}` });
      const p = ctx.registry.thumbnail(a, ctx, { priority: prio++ });
      Promise.resolve(p).then((bmp) => {
        if (!bmp || ctx.disposed) { thumb.replaceChildren(h('div.glyph', icon('image', 22))); return; }
        const c = h('canvas.thumb-img'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
        thumb.replaceChildren(c);
      }).catch(() => thumb.replaceChildren(h('div.glyph', icon('image', 22))));
    });
  }

  const applyFilter = () => {
    const q = filter.value.trim();
    let shown = 0;
    const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
    for (const c of cards) { const t = c.text.toLowerCase(); const ok = toks.every((k) => t.includes(k)); c.el.hidden = !ok; if (ok) shown++; }
    body.querySelectorAll('.picg-section').forEach((s) => {
      const all = s.querySelectorAll('.picg-card'), vis = [...all].filter((x) => !x.hidden).length;
      s.hidden = !vis;
      s.querySelector('.picg-count').textContent = q ? `${vis} / ${all.length}` : String(all.length);
    });
    countEl.textContent = q ? `${shown} / ${cards.length}` : String(cards.length);
  };
  filter.addEventListener('input', applyFilter);
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (filter.value) { filter.value = ''; applyFilter(); } else filter.blur(); e.stopPropagation(); }
    if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); const first = cards.find((c) => !c.el.hidden); if (first) { if (e.key === 'Enter' && filter.value) location.hash = first.el.getAttribute('href'); else first.el.focus(); } }
  });
  applyFilter();

  // Arrow-key navigation between cards, by geometry (works across sections).
  body.addEventListener('keydown', (e) => {
    const k = e.key;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(k)) return;
    const vis = cards.filter((c) => !c.el.hidden).map((c) => c.el);
    const cur = document.activeElement?.closest?.('.picg-card');
    const i = vis.indexOf(cur);
    let next = null;
    if (k === 'Home') next = vis[0];
    else if (k === 'End') next = vis[vis.length - 1];
    else if (i < 0) next = vis[0];
    else if (k === 'ArrowLeft') next = vis[i - 1];
    else if (k === 'ArrowRight') next = vis[i + 1];
    else {
      const r = cur.getBoundingClientRect(), cx = r.left + r.width / 2;
      const cand = vis.map((el) => ({ el, r: el.getBoundingClientRect() })).filter((x) => (k === 'ArrowDown' ? x.r.top > r.top + 4 : x.r.top < r.top - 4));
      if (cand.length) {
        const rowTop = k === 'ArrowDown' ? Math.min(...cand.map((x) => x.r.top)) : Math.max(...cand.map((x) => x.r.top));
        next = cand.filter((x) => Math.abs(x.r.top - rowTop) < 4).sort((x, y) => Math.abs(x.r.left + x.r.width / 2 - cx) - Math.abs(y.r.left + y.r.width / 2 - cx))[0]?.el;
      }
    }
    if (next) { e.preventDefault(); next.focus(); next.scrollIntoView({ block: 'nearest' }); }
  });

  // return focus to the card we came from (the shell passes ?focus=<id> on "back to list")
  const focusId = ctx.params.focus;
  const target = (focusId && cards.find((c) => c.a.id === focusId)) || null;
  requestAnimationFrame(() => { if (target) { target.el.focus({ preventScroll: true }); target.el.scrollIntoView({ block: 'center' }); } else body.focus({ preventScroll: true }); });

  return () => {};
}
