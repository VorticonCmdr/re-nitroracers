// Animate mode: play an animation group (CARDD crash tumble, crowd objects, pickups, pit crew) with the
// shared transport, adjustable fps, hotspot-aligned frames and optional onion skin.
import { frameCanvas, hotspotUnion, groupLabel, paintBackdrop } from './shared.js';

export function createAnimate(host, bar, S, opts = {}) {
  const { ctx, frames, animGroups } = S;
  const { h, createTransport, button } = ctx.ui;
  let gi = 0;
  const init = opts.group != null ? S.groups[opts.group] : S.groupAt(S.focus);
  if (init?.type === 'animation') gi = Math.max(0, animGroups.indexOf(init));
  let g = animGroups[gi];
  let onion = ctx.settings.get('sprite.anim.onion', false);
  let fps = ctx.settings.get(`sprite.anim.fps.${S.meta.category}`, S.meta.category === 'cars' ? 15 : 10);

  // ---------------------------------------------------------------- DOM
  const list = h('div.spr-an-list', { role: 'listbox', 'aria-label': 'Animations', tabindex: '0' });
  const canvas = h('canvas.spr-an-canvas');
  const stageEl = h('div.spr-an-stage', canvas);
  const tpHost = h('div.spr-an-tp');
  const root = h('div.spr-an', list, h('div.spr-an-main', stageEl, tpHost));
  host.append(root);

  const fpsIn = h('input.input.input-sm.spr-fps.mono', { type: 'number', min: '1', max: '60', step: '1', value: String(fps), 'aria-label': 'Frames per second' });
  fpsIn.addEventListener('change', () => { fps = Math.max(1, Math.min(60, Number(fpsIn.value) || 10)); fpsIn.value = String(fps); tp.setFps(fps); ctx.settings.set(`sprite.anim.fps.${S.meta.category}`, fps); });
  const onionBtn = button({ icon: 'layers', label: 'Onion skin', size: 'sm', title: 'Show the previous and next frames faintly (K)', pressed: onion, onClick: () => toggleOnion() });
  const extra = h('div.spr-an-extra', h('label.spr-fps-l', fpsIn, h('span', 'fps')), onionBtn);
  const tp = createTransport(tpHost, { mode: 'frames', length: g.count, fps, loop: true, extra, onFrame: (p) => { pos = p; S.setFocus(g.start + p, 'animate'); redraw(); } });
  let pos = init?.type === 'animation' && opts.group == null ? S.focus - g.start : 0;
  tp.setPosition(pos);

  // group list
  function renderList() {
    list.replaceChildren(...animGroups.map((x, i) => {
      const f = frames[x.start]; const c = frameCanvas(f, S.lut); c.className = 'pixelated';
      const s = Math.max(1, Math.min(3, Math.floor(40 / Math.max(f.width, f.height)))); c.style.width = `${f.width * s}px`; c.style.height = `${f.height * s}px`;
      const gl = groupLabel(x);
      return h('button.spr-an-item', { type: 'button', role: 'option', 'aria-selected': String(i === gi), on: { click: () => setGroup(i) } },
        h('span.spr-an-thumb', c), h('span.spr-an-meta', h('span.spr-an-name', gl.label), h('span.spr-an-sub', `${gl.livery ? `${gl.livery} · ` : ''}${x.count} frames · #${x.start}`)));
    }));
  }
  function setGroup(i) {
    gi = (i + animGroups.length) % animGroups.length; g = animGroups[gi];
    pos = 0; tp.setLength(g.count); tp.setPosition(0);
    list.querySelectorAll('.spr-an-item').forEach((b, k) => b.setAttribute('aria-selected', String(k === gi)));
    list.children[gi]?.scrollIntoView({ block: 'nearest' });
    union = null;
    S.setFocus(g.start, 'animate'); redraw();
  }
  function toggleOnion() { onion = !onion; ctx.settings.set('sprite.anim.onion', onion); onionBtn.setPressed(onion); redraw(); }

  // ---------------------------------------------------------------- paint
  const cache = new Map();
  const fc = (i) => { let c = cache.get(i); if (!c) { c = frameCanvas(frames[i], S.lut); cache.set(i, c); } return c; };
  let W = 0, H = 0, raf = 0, union = null;
  function paint() {
    raf = 0;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(W * dpr)); canvas.height = Math.max(1, Math.round(H * dpr));
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    const c2 = canvas.getContext('2d'); c2.imageSmoothingEnabled = false;
    c2.fillStyle = getComputedStyle(root).getPropertyValue('--bg-0') || '#0b0c0e'; c2.fillRect(0, 0, canvas.width, canvas.height);
    if (!union) union = hotspotUnion(frames.slice(g.start, g.start + g.count));
    const u = union;
    const s = Math.max(1, Math.min(12 * dpr, Math.floor(Math.min((canvas.width - 48 * dpr) / u.width, (canvas.height - 48 * dpr) / u.height))));
    const x0 = Math.round((canvas.width - u.width * s) / 2), y0 = Math.round((canvas.height - u.height * s) / 2);
    paintBackdrop(c2, S.bg, x0, y0, u.width * s, u.height * s, Math.max(4, Math.round(8 * dpr)));
    const draw = (i, alpha) => {
      const f = frames[i]; c2.globalAlpha = alpha;
      c2.drawImage(fc(i), x0 + (-u.left - f.hotX) * s, y0 + (-u.top - f.hotY) * s, f.width * s, f.height * s);
    };
    if (onion && g.count > 1) {
      draw(g.start + ((pos - 2 + g.count) % g.count), 0.12);
      draw(g.start + ((pos - 1 + g.count) % g.count), 0.3);
      draw(g.start + ((pos + 1) % g.count), 0.15);
    }
    draw(g.start + pos, 1);
    c2.globalAlpha = 1;
    // hotspot tick
    c2.strokeStyle = 'rgba(255,138,85,0.55)'; c2.lineWidth = dpr;
    const hx = x0 + (-u.left) * s, hy = y0 + (-u.top) * s;
    c2.beginPath(); c2.moveTo(hx - 5 * dpr, hy); c2.lineTo(hx + 5 * dpr, hy); c2.moveTo(hx, hy - 5 * dpr); c2.lineTo(hx, hy + 5 * dpr); c2.stroke();
    c2.font = `${11 * dpr}px ui-monospace, monospace`; c2.fillStyle = 'rgba(133,139,149,1)'; c2.textAlign = 'left';
    c2.fillText(`${s}×  ·  frame #${g.start + pos}  ·  ${frames[g.start + pos].width}×${frames[g.start + pos].height}`, 12 * dpr, canvas.height - 12 * dpr);
  }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(paint); };

  const popKeys = ctx.keys({
    Space: { fn: (e) => tp.handleKey(e), desc: 'Play / pause' },
    ArrowRight: { fn: (e) => tp.handleKey(e), desc: 'Next frame' }, ArrowLeft: { fn: (e) => tp.handleKey(e), desc: 'Previous frame' },
    'shift+ArrowRight': (e) => tp.handleKey(e), 'shift+ArrowLeft': (e) => tp.handleKey(e),
    ArrowDown: { fn: () => setGroup(gi + 1), desc: 'Next animation' }, ArrowUp: { fn: () => setGroup(gi - 1), desc: 'Previous animation' },
    l: (e) => tp.handleKey(e), Home: (e) => tp.handleKey(e), End: (e) => tp.handleKey(e),
    k: { fn: () => toggleOnion(), desc: 'Onion skin' },
  });
  const offs = [
    S.ev.on('palette', () => { cache.clear(); renderList(); redraw(); }),
    S.ev.on('bg', redraw),
    S.ev.on('group', (gid) => { const k = animGroups.indexOf(S.groups[gid]); if (k >= 0) setGroup(k); }),
    S.ev.on('focus', (i, from) => { if (from === 'animate') return; const x = S.groupAt(i); const k = animGroups.indexOf(x); if (k >= 0) { if (k !== gi) { gi = k; g = x; union = null; tp.setLength(g.count); } pos = i - g.start; tp.setPosition(pos); redraw(); } }),
  ];
  const offResize = ctx.ui.onResize(stageEl, (w, hh) => { W = Math.floor(w); H = Math.floor(hh); paint(); });
  renderList();
  S.setFocus(g.start + pos, 'animate');
  if (!opts.paused) tp.play();

  return {
    dispose() { tp.dispose(); cancelAnimationFrame(raf); offs.forEach((f) => f()); popKeys(); offResize(); root.remove(); },
  };
}
