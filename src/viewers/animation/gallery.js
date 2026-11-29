// Category page for ANIMS/ (grouped by purpose, cards play on hover) and the "compare levels" view.
import { createLpfPlayer } from '../../formats/lpf.js';
import { summarize, loadAnim, indicesCanvas, lut32, frameCanvas, fmtTime } from './model.js';
import { SHOP_CATEGORIES, SCREENS, UNUSED, SHOP_TRIGGERS } from './meta.js';

async function shopData(ctx) {
  try { return (await ctx.gamedata())?.shop || null; } catch { return null; }
}
const levelData = (shop, catId, level) => shop?.categories?.find((c) => c.id === catId)?.levels?.find((l) => l.level === level) || null;

// ------------------------------------------------------------------ cards
/** A card that shows the representative frame and plays the animation while hovered / focused. */
function animCard(ctx, asset, { title, sub, desc, badge, price, sound, large = false, priority = 0 }) {
  const { h, icon, formatInt } = ctx.ui;
  const canvas = h('canvas.an-card-canvas.pixelated');
  const prog = h('i.an-card-prog');
  const thumb = h('div.an-card-thumb', { class: 'is-loading' }, canvas, h('div.an-card-play', icon('play', 14)), h('div.an-card-progress', prog),
    badge ? h('span.an-card-badge', badge) : null);
  const meta = h('div.an-card-meta.mono');
  const card = h('a.an-card', { href: ctx.routes.asset(asset, { in: 'animations' }), class: large ? 'is-large' : '', attrs: { 'aria-label': `${title} — ${asset.name}` } },
    thumb,
    h('div.an-card-body',
      h('div.an-card-title', h('span', title), price ? h('span.an-card-price.mono', `£${formatInt(price)}`) : null),
      h('div.an-card-sub', h('span.mono', asset.name), sub ? h('span.dim', ` · ${sub}`) : null),
      meta,
      desc ? h('div.an-card-desc', { attrs: { 'data-tip': desc.length > 110 ? desc : null } }, desc) : null,
      sound ? h('div.an-card-sound', icon('volume', 12), h('span.mono', sound)) : null));
  let sum = null, raf = 0, player = null, fb = null, lut = null, box = null;
  const ready = ctx.scheduler.schedule(() => summarize(asset, ctx), { key: `anim:sum:${asset.id}`, priority }).then((s) => {
    if (ctx.disposed) return;
    sum = s;
    box = s.cropBox;
    lut = lut32(s.anim.palette);
    indicesCanvas(s.thumbIndices, s.width, s.height, s.anim.palette, box, canvas, lut);
    thumb.classList.remove('is-loading');
    meta.textContent = `${s.frameCount} f · ${s.fps} fps · ${(s.frameCount / s.fps).toFixed(2)} s`;
  }).catch((e) => { if (e?.name !== 'AbortError') { thumb.classList.remove('is-loading'); thumb.classList.add('is-error'); meta.textContent = e.message; } });

  function start() {
    if (raf || !sum) return;
    player = createLpfPlayer(sum.anim);
    fb = new Uint8Array(sum.width * sum.height);
    player.decodeNext(fb);
    let last = performance.now(), acc = 0;
    const fd = 1 / (sum.fps || 15);
    card.classList.add('is-playing');
    const tick = (t) => {
      raf = requestAnimationFrame(tick);
      let dt = Math.max(0, (t - last) / 1000); last = t; if (dt > 0.25) dt = 0;
      acc += dt;
      let drew = false;
      while (acc >= fd) { acc -= fd; player.decodeNext(fb); drew = true; }
      if (drew) {
        indicesCanvas(fb, sum.width, sum.height, sum.anim.palette, box, canvas, lut);
        prog.style.width = `${((player.frame + 1) / sum.frameCount) * 100}%`;
      }
    };
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(raf); raf = 0; player = null; fb = null;
    card.classList.remove('is-playing');
    prog.style.width = '0%';
    if (sum) indicesCanvas(sum.thumbIndices, sum.width, sum.height, sum.anim.palette, box, canvas, lut);
  }
  card.addEventListener('pointerenter', () => ready.then(start));
  card.addEventListener('pointerleave', stop);
  card.addEventListener('focus', () => ready.then(start));
  card.addEventListener('blur', stop);
  ctx.onDispose(stop);
  return card;
}

// ------------------------------------------------------------------ category page
export async function renderGallery(container, ctx) {
  const { h, icon, button, formatBytes } = ctx.ui;
  const assets = ctx.data.byCategory('animations').filter((a) => a.ext === 'AN_');
  const byBase = new Map(assets.map((a) => [a.base, a]));
  const shop = await shopData(ctx);
  if (ctx.disposed) return;
  const root = h('div.an-gal');
  container.append(root);
  let prio = 0;

  const total = assets.reduce((s, a) => s + a.size, 0);
  root.append(h('div.an-gal-intro',
    h('p', `${assets.length} DeluxePaint “LPF” animations, 320 × 200 in 256 colours, decoded live from the CD (${formatBytes(total)} LZSS-packed). Hover a card to play it; open one for the frame-accurate player, record timeline and delta view.`),
    h('div.an-gal-legend', h('span', icon('volume', 12), ' frame-synced game sound'), h('a', { href: ctx.docs.route('findings/animations.md') }, icon('book', 12), ' format notes'))));

  // --- shop
  const shopSec = h('section.an-gal-sec',
    h('header.an-gal-head', h('h2', 'Shop upgrades'), h('span.an-gal-count.mono', '20'),
      h('p', 'Between races the shop sells five upgrades in four levels. While an item is highlighted its preview plays in the shop panel (200 × 138, top-left of the canvas) and the EXE fires sound effects on specific frames.')));
  root.append(shopSec);
  for (const cat of SHOP_CATEGORIES) {
    const row = h('div.an-row');
    const cards = h('div.an-row-cards');
    for (let lv = 1; lv <= 4; lv++) {
      const a = byBase.get(`${cat.anim}${lv}`);
      if (!a) continue;
      const ld = levelData(shop, cat.id, lv);
      const tr = SHOP_TRIGGERS[a.base];
      const snd = tr ? [tr.onStart, ...tr.frames.map((f) => f[1])].filter(Boolean) : [];
      cards.append(animCard(ctx, a, {
        title: `Level ${lv}`, badge: `L${lv}`, price: ld?.price, desc: ld?.description?.en || '',
        sound: snd.length ? [...new Set(snd)].join(' · ') : null, priority: prio++,
      }));
    }
    row.append(
      h('div.an-row-head',
        h('div.an-row-title', h('h3', cat.title), h('span.dim', cat.blurb)),
        h('a.btn.btn-subtle.btn-sm.an-compare', { href: ctx.routes.item('animations', cat.id), attrs: { 'data-tip': 'Play all four levels in sync' } }, icon('grid', 14), h('span', 'Compare levels'))),
      cards);
    shopSec.append(row);
  }

  // --- screens & unused
  const group = (title, count, blurb, list) => {
    const sec = h('section.an-gal-sec', h('header.an-gal-head', h('h2', title), h('span.an-gal-count.mono', String(count)), h('p', blurb)));
    const cards = h('div.an-row-cards.an-row-wide');
    for (const s of list) {
      const a = byBase.get(s.base);
      if (a) cards.append(animCard(ctx, a, { title: s.title, desc: s.where, large: true, priority: prio++ }));
    }
    sec.append(cards);
    root.append(sec);
  };
  group('Screens', SCREENS.length, 'Played on front-end screens: the shop exit, the controls set-up and the championship ending.', SCREENS);
  group('Unused', UNUSED.length, 'On the disc but never loaded by NITRO.EXE.', UNUSED);

  // anything else (defensive: unexpected files still show up)
  const known = new Set([...SHOP_CATEGORIES.flatMap((c) => [1, 2, 3, 4].map((l) => `${c.anim}${l}`)), ...SCREENS.map((s) => s.base), ...UNUSED.map((s) => s.base)]);
  const other = assets.filter((a) => !known.has(a.base));
  if (other.length) group('Other', other.length, '', other.map((a) => ({ base: a.base, title: a.base, where: '' })));

  root.append(h('p.an-gal-foot.dim', 'Prefer a plain list? ', h('a', { href: ctx.routes.category('animations', { view: 'files' }) }, 'Show all files'), '.'));
  return () => root.remove();
}

// ------------------------------------------------------------------ compare levels
export async function renderCompare(container, key, ctx) {
  const { h, icon, button, createSegmented, formatInt, onResize } = ctx.ui;
  const cat = SHOP_CATEGORIES.find((c) => c.id === key);
  if (!cat) throw new Error(`No shop category “${key}”`);
  const shop = await shopData(ctx);
  const assets = [1, 2, 3, 4].map((lv) => ctx.data.get(`ANIMS/${cat.anim}${lv}.AN_`)).filter(Boolean);
  const models = await Promise.all(assets.map((a) => loadAnim(a, ctx)));
  if (ctx.disposed) return;
  const S = (k, d) => ctx.settings.get(`animation.compare.${k}`, d);

  let playing = true, t = 0, last = 0, raf = 0, timing = S('timing', 'native'), lockFps = S('lockFps', 10), speed = 1;
  const root = h('div.an-cmp');
  container.append(root);

  const panels = models.map((m, i) => {
    const lv = i + 1;
    const ld = levelData(shop, cat.id, lv);
    const canvas = h('canvas.an-cmp-canvas.pixelated');
    const prog = h('i');
    const fr = h('span.an-cmp-frame.mono');
    const box = m.cropBox || { x: 0, y: 0, w: m.width, h: m.height };
    canvas.width = box.w; canvas.height = box.h;
    const el = h('a.an-cmp-panel', { href: ctx.routes.asset(m.asset, { in: 'animations' }) },
      h('div.an-cmp-stage', canvas, h('span.an-card-badge', `L${lv}`)),
      h('div.an-cmp-progress', prog),
      h('div.an-cmp-cap',
        h('div.an-cmp-title', h('b', `Level ${lv}`), ld?.price ? h('span.an-card-price.mono', `£${formatInt(ld.price)}`) : null, h('span.spacer'), fr),
        h('div.an-cmp-meta.mono.dim', `${m.asset.name} · ${m.frameCount} f · ${m.fps} fps · ${fmtTime(m.frameCount / m.fps)}`),
        ld?.description?.en ? h('p.an-cmp-desc', { attrs: { 'data-tip': ld.description.en.length > 160 ? ld.description.en : null } }, ld.description.en) : null));
    return { m, el, canvas, prog, fr, box, k: -1 };
  });
  const grid = h('div.an-cmp-grid', panels.map((p) => p.el));

  const playBtn = button({ icon: 'pause', title: 'Play / pause (Space)', onClick: () => toggle() });
  const restart = button({ icon: 'prev', title: 'Restart all (Home)', onClick: () => { t = 0; draw(true); } });
  const seg = createSegmented({
    items: [{ value: 'native', label: 'Native fps', title: 'Each level at its own header rate, as in the game' }, { value: 'lock', label: 'Lockstep', title: 'Same frame number in every panel at a common rate' }],
    value: timing, ariaLabel: 'Timing', onChange: (v) => { timing = v; ctx.settings.set('animation.compare.timing', v); t = 0; lockSel.hidden = v !== 'lock'; draw(true); },
  });
  const lockSel = h('select.an-cmp-select', { hidden: timing !== 'lock', 'aria-label': 'Lockstep rate', on: { change: (e) => { lockFps = Number(e.target.value); ctx.settings.set('animation.compare.lockFps', lockFps); } } },
    [5, 8, 10, 12, 15, 18, 20, 30].map((f) => h('option', { value: String(f), selected: f === lockFps }, `${f} fps`)));
  const speedSeg = createSegmented({ items: [0.25, 0.5, 1, 2].map((s) => ({ value: s, label: `${s}×` })), value: 1, ariaLabel: 'Speed', onChange: (v) => { speed = v; } });
  const clock = h('span.an-cmp-clock.mono');
  const bar = h('div.an-cmp-bar', playBtn, restart, h('span.tb-sep'), seg.el, lockSel, h('span.tb-sep'), speedSeg.el, h('span.spacer'), clock);
  root.append(h('div.an-cmp-head', h('div', h('h2', `${cat.title}: levels 1–4`), h('p.dim', `${cat.blurb}${/[.?!”]$/.test(cat.blurb) ? '' : '.'} Click a panel to open it in the player.`))), bar, grid);

  function frameOf(p) {
    const fps = timing === 'native' ? p.m.fps : lockFps;
    return Math.floor(t * fps) % p.m.frameCount;
  }
  function draw(force = false) {
    for (const p of panels) {
      const k = frameOf(p);
      if (k === p.k && !force) continue;
      p.k = k;
      frameCanvas(p.m, k, p.box, p.canvas);
      p.prog.style.width = `${((k + 1) / p.m.frameCount) * 100}%`;
      p.fr.textContent = `${String(k).padStart(2, '0')}/${p.m.frameCount - 1}`;
    }
    clock.textContent = fmtTime(t);
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    let dt = Math.max(0, (now - last) / 1000); last = now; if (dt > 0.25) dt = 0;
    t += dt * speed;
    draw();
  }
  function play() { playing = true; last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); playBtn.setIcon('pause'); }
  function pause() { playing = false; cancelAnimationFrame(raf); raf = 0; playBtn.setIcon('play'); }
  function toggle() { playing ? pause() : play(); }
  function stepAll(d) { pause(); const f = timing === 'native' ? Math.max(...panels.map((p) => p.m.fps)) : lockFps; t = Math.max(0, t + d / f + 1e-6); draw(); }
  ctx.keys({
    Space: { fn: toggle, desc: 'Play / pause all levels' },
    Home: { fn: () => { t = 0; draw(true); }, desc: 'Restart all' },
    ',': { fn: () => stepAll(-1), desc: 'Step back' },
    '.': { fn: () => stepAll(1), desc: 'Step forward' },
  });
  // layout: pick the column count that gives the biggest picture with all four panels on screen
  const head = root.querySelector('.an-cmp-head');
  const off = onResize(root, () => {
    const W = grid.clientWidth, Hh = root.clientHeight - head.offsetHeight - bar.offsetHeight - 20 * 2 - 14 * 2;
    const bw = Math.max(...panels.map((p) => p.box.w)), bh = Math.max(...panels.map((p) => p.box.h));
    let best = { cols: 2, z: 0 };
    for (const cols of [4, 2, 1]) {
      const colW = (W - (cols - 1) * 16) / cols, rows = Math.ceil(4 / cols);
      const capH = cols === 4 ? 160 : 128;
      const z = Math.min(colW / bw, (Hh - (rows - 1) * 16 - rows * capH) / rows / bh);
      if (z > best.z + 0.05) best = { cols, z };
    }
    let z = Math.max(1, best.z);
    if (z >= 2) z = Math.floor(z);
    grid.style.setProperty('--cols', best.cols);
    for (const p of panels) { p.canvas.style.width = `${Math.floor(p.box.w * z)}px`; p.canvas.style.height = `${Math.floor(p.box.h * z)}px`; }
  });
  draw(true);
  play();
  ctx.setInspector([{ title: 'Levels', rows: panels.map((p, i) => ({ label: `Level ${i + 1}`, value: `${p.m.frameCount} f @ ${p.m.fps} fps`, mono: true, href: ctx.routes.asset(p.m.asset) })) },
    { title: 'About', rows: [{ label: 'Timing', value: 'Native fps uses each file’s header rate (the game’s exact timer is not verified).' }] }]);
  return () => { cancelAnimationFrame(raf); off(); root.remove(); };
}
