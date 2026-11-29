// Frame mode: the shared pixel stage on one frame (padded to its group's hotspot-aligned box so zoom and
// position stay put while stepping), hot-spot crosshair + bounding-box overlays, palette grid of the
// frame's used indices with click-to-isolate.
import { hotspotUnion, groupLabel } from './shared.js';

export function createFrameMode(host, bar, S) {
  const { ctx, frames } = S;
  const { h, createStage, createPaletteGrid, createSplit, button, icon } = ctx.ui;
  let showHot = ctx.settings.get('sprite.frame.hot', true), showBox = ctx.settings.get('sprite.frame.box', true);
  let align = ctx.settings.get('sprite.frame.align', true), wholeSet = false;

  const layout = h('div.spr-frame');
  host.append(layout);
  const split = createSplit(layout, { side: 'end', size: 268, min: 220, max: 420, storageKey: 'sprite.frame.side', autoCollapseBelow: 620 });
  const stageHost = h('div.spr-frame-stage');
  const nav = h('div.spr-frame-nav');
  split.main.append(h('div.spr-frame-main', stageHost, nav));
  let pal = null, box = null; // box: { ox, oy, w, h } frame placement inside the padded image
  const stage = createStage(stageHost, {
    settings: ctx.settings, exportName: `${S.asset.base}_${S.focus}`, arrowKeys: false,
    onHover: (info) => { pal?.select(info && info.a ? info.index : null); hoverRead(info); },
  });
  stage.setBackground(S.bg);

  // overlays
  stage.addOverlay((g, view) => {
    if (!box) return;
    const f = frames[S.focus], z = view.zoom;
    const [x0, y0] = view.toScreen(box.ox, box.oy);
    if (showBox) {
      g.strokeStyle = 'rgba(69,198,232,0.9)'; g.lineWidth = 1; g.setLineDash([4, 3]);
      g.strokeRect(Math.round(x0) - 0.5, Math.round(y0) - 0.5, Math.round(f.width * z) + 1, Math.round(f.height * z) + 1);
      g.setLineDash([]);
      g.font = '11px ui-monospace, monospace'; g.fillStyle = 'rgba(69,198,232,0.95)';
      g.fillText(`${f.width}×${f.height}`, Math.round(x0), Math.round(y0) - 6);
    }
    if (showHot) {
      const [hx, hy] = view.toScreen(box.ox + f.hotX + 0.5, box.oy + f.hotY + 0.5);
      const r = Math.max(8, z * 3);
      g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(hx - r, hy); g.lineTo(hx + r, hy); g.moveTo(hx, hy - r); g.lineTo(hx, hy + r); g.stroke();
      g.strokeStyle = '#ff8a55'; g.lineWidth = 1.25;
      g.beginPath(); g.moveTo(hx - r, hy); g.lineTo(hx + r, hy); g.moveTo(hx, hy - r); g.lineTo(hx, hy + r); g.stroke();
      g.beginPath(); g.arc(hx, hy, Math.max(3, z * 0.6), 0, Math.PI * 2); g.stroke();
    }
  });
  const hotBtn = button({ icon: 'fit', title: 'Hot-spot crosshair (H)', size: 'sm', pressed: showHot, onClick: () => toggleHot() });
  const boxBtn = button({ icon: 'layers', title: 'Frame bounding box (X)', size: 'sm', pressed: showBox, onClick: () => toggleBox() });
  const alignBtn = button({ icon: 'gauge', title: 'Align frames on their hot spot (stable view while stepping)', size: 'sm', pressed: align, onClick: () => { align = !align; ctx.settings.set('sprite.frame.align', align); alignBtn.setPressed(align); show(true); } });
  stage.toolbarEl.append(hotBtn, boxBtn, alignBtn, h('span.tb-sep'));
  function toggleHot() { showHot = !showHot; ctx.settings.set('sprite.frame.hot', showHot); hotBtn.setPressed(showHot); stage.redraw(); }
  function toggleBox() { showBox = !showBox; ctx.settings.set('sprite.frame.box', showBox); boxBtn.setPressed(showBox); stage.redraw(); }

  // side: palette
  const usedLabel = h('span.dim');
  const scopeSeg = ctx.ui.createSegmented({ items: [{ value: 'frame', label: 'This frame' }, { value: 'set', label: 'Whole set' }], value: 'frame', ariaLabel: 'Palette usage scope', onChange: (v) => { wholeSet = v === 'set'; updatePal(); } });
  const side = h('div.spr-side', h('div.side-title', 'Palette'), scopeSeg.el, h('div.spr-gap'));
  split.side.append(side);
  pal = createPaletteGrid(side, { palette: S.pal, transparentIndex: 0, onSelect: (i) => stage.highlightIndex(i) });
  side.append(usedLabel, h('p.side-hint', 'Hatched swatches are unused. Click a swatch to isolate its pixels; hover the image to find a pixel’s index. Index 0 is transparent.'));

  // nav bar
  const range = h('input.spr-range', { type: 'range', min: '0', max: String(frames.length - 1), step: '1', value: String(S.focus), 'aria-label': 'Frame' });
  const pos = h('span.spr-nav-pos.mono');
  const gname = h('span.spr-nav-g');
  const read = h('span.spr-nav-read.mono.dim');
  nav.append(
    button({ icon: 'prev', title: 'Previous group (↑)', size: 'sm', onClick: () => groupStep(-1) }),
    button({ icon: 'stepBack', title: 'Previous frame (←)', size: 'sm', onClick: () => S.setFocus(S.focus - 1, 'frame') }),
    pos,
    button({ icon: 'stepFwd', title: 'Next frame (→)', size: 'sm', onClick: () => S.setFocus(S.focus + 1, 'frame') }),
    button({ icon: 'next', title: 'Next group (↓)', size: 'sm', onClick: () => groupStep(1) }),
    h('div.spr-nav-track', range), gname, read);
  range.addEventListener('input', () => S.setFocus(Number(range.value), 'frame'));

  function hoverRead(info) {
    if (!info || !box) { read.textContent = ''; return; }
    const x = info.x - box.ox, y = info.y - box.oy, f = frames[S.focus];
    read.textContent = x >= 0 && y >= 0 && x < f.width && y < f.height ? `frame x ${x} y ${y}` : '';
  }
  function groupStep(d) {
    const gs = S.groups, g = S.groupAt(S.focus), k = gs.indexOf(g) + d;
    if (k >= 0 && k < gs.length) S.setFocus(gs[k].start, 'frame');
  }

  let lastKey = null;
  function show(force) {
    const f = frames[S.focus], g = S.groupAt(S.focus);
    let img;
    const key = align && g ? `g${g.id}` : `f${S.focus}`;
    if (align && g) {
      const u = hotspotUnion(frames.slice(g.start, g.start + g.count));
      const W = u.width, H = u.height, ind = new Uint8Array(W * H);
      const ox = -u.left - f.hotX, oy = -u.top - f.hotY;
      for (let y = 0; y < f.height; y++) ind.set(f.pixels.subarray(y * f.width, (y + 1) * f.width), (y + oy) * W + ox);
      box = { ox, oy };
      img = { width: W, height: H, indices: ind, palette: S.pal, transparentIndex: 0 };
    } else {
      box = { ox: 0, oy: 0 };
      img = { width: f.width, height: f.height, indices: f.pixels, palette: S.pal, transparentIndex: 0 };
    }
    stage.setImage(img, { keepView: !force && key === lastKey });
    lastKey = key;
    range.value = String(S.focus);
    pos.textContent = `${S.focus} / ${frames.length - 1}`;
    const gl = g ? groupLabel(g) : null;
    gname.replaceChildren(g ? h('span', gl.livery ? `${gl.livery} · ` : '', h('b', gl.label), h('span.dim', ` ${S.focus - g.start + 1}/${g.count}`)) : '');
    updatePal();
  }
  function updatePal() {
    const used = new Uint32Array(256);
    if (wholeSet) used.set(S.used); else for (const p of frames[S.focus].pixels) used[p]++;
    used[0] = 0;
    pal.setPalette(S.pal, { used, transparentIndex: 0 });
    usedLabel.textContent = `${used.filter(Boolean).length} indices used${wholeSet ? ' in the set' : ' in this frame'}`;
  }

  // keys: capture arrows before the stage pans with them
  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return false;
    const k = e.key;
    if (k === 'ArrowRight') S.setFocus(S.focus + (e.shiftKey ? 10 : 1), 'frame');
    else if (k === 'ArrowLeft') S.setFocus(S.focus - (e.shiftKey ? 10 : 1), 'frame');
    else if (k === 'ArrowDown') groupStep(1);
    else if (k === 'ArrowUp') groupStep(-1);
    else if (k === 'h') toggleHot();
    else if (k === 'x') toggleBox();
    else return false;
    e.preventDefault(); e.stopPropagation();
    return true;
  }
  const popKeys = ctx.keys({
    ArrowRight: { fn: (e) => onKey(e), desc: 'Next frame' }, ArrowLeft: { fn: (e) => onKey(e), desc: 'Previous frame' },
    'shift+ArrowRight': (e) => onKey(e), 'shift+ArrowLeft': (e) => onKey(e),
    ArrowDown: { fn: (e) => onKey(e), desc: 'Next group' }, ArrowUp: { fn: (e) => onKey(e), desc: 'Previous group' },
    h: { fn: (e) => onKey(e), desc: 'Toggle hot-spot crosshair' }, x: { fn: (e) => onKey(e), desc: 'Toggle bounding box' },
  });

  const offs = [
    S.ev.on('focus', () => show(false)),
    S.ev.on('palette', () => { stage.setPalette(S.pal); updatePal(); }),
    S.ev.on('bg', (id) => stage.setBackground(id)),
  ];
  show(true);
  requestAnimationFrame(() => stage.el.focus({ preventScroll: true }));
  void icon;

  return {
    dispose() { offs.forEach((f) => f()); popKeys(); stage.dispose(); pal.dispose(); layout.remove(); },
  };
}
