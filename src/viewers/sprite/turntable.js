// Turntable mode: one car at one of 32 headings — drag horizontally, use the dial, wheel or ←/→ to turn.
// Livery and bank (tilt variant / CARDD set) switchers show live mini renders at the current heading;
// 8-liveries side-by-side view; CAR2CAR collision zones overlaid at the same heading.
import { frameCanvas, hotspotUnion, groupLabel, LIVERIES, loadCollision, paintBackdrop } from './shared.js';
import { ZONE_RGB, ZONE_NAMES } from './thumbs.js';
import { headingsOf, compass, bearing } from './sprite-view.js';

export function createTurntable(host, bar, S, opts = {}) {
  const { ctx, frames, ttGroups } = S;
  const { h, button, icon, svg, createSegmented } = ctx.ui;

  // ---------------------------------------------------------------- banks × liveries
  const hasLiv = ttGroups.some((g) => g.livery != null);
  const banks = [...new Set(ttGroups.map((g) => (hasLiv ? groupLabel(g).label : g.name)))];
  const liveries = hasLiv ? [...new Set(ttGroups.map((g) => g.livery))].sort((a, b) => a - b) : [null];
  const groupFor = (l, b) => ttGroups.find((g) => (hasLiv ? g.livery === l && groupLabel(g).label === banks[b] : g.name === banks[b])) || null;

  let liv = liveries[0], bank = 0, heading = 0;
  const init = opts.group != null ? S.groups[opts.group] : S.groupAt(S.focus);
  const preferNormal = S.meta.name === 'CARDD' && opts.group == null && S.focus === 0;
  if (init?.type === 'turntable' && !preferNormal) {
    liv = hasLiv ? init.livery : null; bank = banks.indexOf(hasLiv ? groupLabel(init).label : init.name);
    heading = opts.group != null ? 0 : Math.min(31, S.focus - init.start);
  } else if (S.meta.name === 'CARDD') bank = Math.max(0, banks.findIndex((b) => /half turn B/.test(b)));
  // CARDD set roles from the car drawing code (docs/findings/exe.md §4.1)
  const ROLE = S.meta.name === 'CARDD' ? { 0: 'EXE: frames 0+h (state 3)', 17: 'EXE: 0x11 + heading', 124: 'normal driving · EXE 0x7c + heading', 141: 'DATA plane-0 code 16 set (0x8d…)', 173: 'code 16 set, 2nd half?', 205: 'DATA plane-0 code 17 set (0xcd…)', 237: 'code 17 set, 2nd half?' } : {};
  const roleOf = (g) => (g && S.meta.frameGrouping.perLivery ? ROLE[g.start % S.meta.frameGrouping.perLivery] : null);
  let sideBySide = ctx.settings.get('sprite.tt.all', false);
  let showCol = ctx.settings.get('sprite.tt.collision', false);
  let spinning = false, spinRate = ctx.settings.get('sprite.tt.rate', 8);
  let col = null;

  // ---------------------------------------------------------------- DOM
  const canvas = h('canvas.spr-tt-canvas');
  const readHead = h('div.spr-tt-deg');
  const readSub = h('div.spr-tt-sub.mono');
  const stageEl = h('div.spr-tt-stage', { tabindex: '0', 'aria-label': 'Car turntable — drag horizontally or use arrow keys to rotate' }, canvas, h('div.spr-tt-read', readHead, readSub), h('div.spr-tt-hint', icon('arrowRight', 12), 'drag to rotate'));
  const panel = h('div.spr-tt-panel');
  const root = h('div.spr-tt', stageEl, panel);
  host.append(root);

  // dial
  const R = 50;
  const ticks = svg('g');
  const knob = svg('g', { class: 'spr-dial-knob' }, svg('line', { x1: 0, y1: 0, x2: 0, y2: -40 }), svg('circle', { cx: 0, cy: -40, r: 6 }));
  const dial = svg('svg', { viewBox: '-62 -62 124 124', class: 'spr-dial', role: 'slider', 'aria-label': 'Heading', tabindex: '0', 'aria-valuemin': '0', 'aria-valuemax': '31' },
    svg('circle', { r: R, class: 'spr-dial-ring' }), ticks, ...['N', 'E', 'S', 'W'].map((t, i) => {
      const a = (i * 90 - 90) * Math.PI / 180, txt = svg('text', { x: Math.cos(a) * 58, y: Math.sin(a) * 58 + 3.5, class: 'spr-dial-l' }); txt.textContent = t; return txt;
    }), knob, svg('circle', { r: 3, class: 'spr-dial-hub' }));
  function drawTicks() {
    ticks.replaceChildren();
    const g = groupFor(liv, bank);
    for (let k = 0; k < 32; k++) {
      const a = (bearing(k) - 90) * Math.PI / 180, r0 = k % 8 === 0 ? 40 : k % 2 ? 46 : 43;
      const mirrored = g && g.count < 32 && k >= g.count;
      ticks.append(svg('line', { x1: Math.cos(a) * r0, y1: Math.sin(a) * r0, x2: Math.cos(a) * R, y2: Math.sin(a) * R, class: `spr-dial-t${k === heading ? ' on' : ''}${mirrored ? ' mir' : ''}` }));
    }
  }
  const dialDrag = (e) => {
    const r = dial.getBoundingClientRect();
    const x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
    let a = Math.atan2(x, -y) * 180 / Math.PI; if (a < 0) a += 360;
    setHeading(Math.round((((a - 180) % 360) + 360) % 360 / 11.25) % 32);
  };
  dial.addEventListener('pointerdown', (e) => { dial.setPointerCapture(e.pointerId); stopSpin(); dialDrag(e); const mv = (ev) => dialDrag(ev); dial.addEventListener('pointermove', mv); dial.addEventListener('pointerup', () => dial.removeEventListener('pointermove', mv), { once: true }); });
  dial.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { setHeading(heading + 1); e.preventDefault(); e.stopPropagation(); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { setHeading(heading - 1); e.preventDefault(); e.stopPropagation(); } });

  const spinBtn = button({ icon: 'play', title: 'Spin (Space)', size: 'sm', variant: 'subtle', onClick: () => (spinning ? stopSpin() : startSpin()) });
  const rateSel = h('select.select.spr-select', { 'aria-label': 'Spin speed', on: { change: () => { spinRate = Number(rateSel.value); ctx.settings.set('sprite.tt.rate', spinRate); } } },
    [4, 8, 16, 32].map((r) => h('option', { value: r, selected: r === spinRate }, `${r} headings/s`)));
  const allBtn = button({ icon: 'grid', label: '8 liveries', size: 'sm', title: 'Show all 8 liveries side by side (V)', pressed: sideBySide, onClick: () => toggleAll() });
  const colBtn = button({ icon: 'layers', label: 'Collision zones', size: 'sm', title: 'Overlay the CAR2CAR.DA_ zone mask for this heading (C)', pressed: showCol, onClick: () => toggleCol() });
  if (!hasLiv) allBtn.hidden = true;
  if (S.meta.category !== 'cars') colBtn.hidden = true;
  const legend = h('div.spr-legend', [1, 2, 3].map((z) => h('span', h('i', { style: { background: `rgb(${ZONE_RGB[z].join(',')})` } }), ZONE_NAMES[z])));
  bar.append(spinBtn, rateSel, h('span.spr-sep'), allBtn, colBtn, legend);

  const livBox = h('div.spr-tt-livs');
  const bankBox = h('div.spr-tt-banks');
  const mirNote = h('p.side-hint.spr-mir');
  panel.append(
    h('div.spr-dial-wrap', dial),
    hasLiv ? h('div.side-title', 'Livery', h('span.spr-kbd-hint', '1–8')) : null, hasLiv ? livBox : null,
    banks.length > 1 ? h('div.side-title', S.meta.name === 'CARDD' ? 'Frame set' : 'Tilt variant', h('span.spr-kbd-hint', '↑ ↓')) : null, banks.length > 1 ? bankBox : null,
    mirNote);

  // ---------------------------------------------------------------- render helpers
  const cache = new Map();
  const fc = (i, flip) => { const k = `${i}:${flip ? 1 : 0}`; let c = cache.get(k); if (!c) { c = frameCanvas(frames[i], S.lut, flip); cache.set(k, c); } return c; };
  const resolve = (g, k) => headingsOf(g)[((k % 32) + 32) % 32];
  const hotOf = (f, flip) => ({ x: flip ? f.width - f.hotX : f.hotX, y: f.hotY });

  function bankUnion() {
    const fs = [];
    for (const l of sideBySide ? liveries : [liv]) { const g = groupFor(l, bank); if (g) fs.push(...frames.slice(g.start, g.start + g.count)); }
    const u = hotspotUnion(fs, showCol && col ? col.frames : []);
    return { ...u, left: Math.min(u.left, -u.width - u.left), width: Math.max(u.width, 2 * Math.max(-u.left, u.width + u.left)) }; // symmetric (mirrors)
  }

  let W = 0, H = 0, raf = 0;
  function paint() {
    raf = 0;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(W * dpr)); canvas.height = Math.max(1, Math.round(H * dpr));
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    const g2 = canvas.getContext('2d');
    g2.imageSmoothingEnabled = false;
    g2.fillStyle = getComputedStyle(root).getPropertyValue('--bg-0') || '#0b0c0e'; g2.fillRect(0, 0, canvas.width, canvas.height);
    const u = bankUnion();
    const ls = sideBySide ? liveries : [liv];
    const n = ls.length;
    // choose a grid for n cells
    let best = { cols: 1, s: 1 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const s = Math.floor(Math.min((W * dpr - 48 * dpr) / (cols * (u.width + 6)), (H * dpr - 96 * dpr) / (rows * (u.height + 14))));
      if (s > best.s || (s === best.s && cols > best.cols && s >= 1)) best = { cols, s };
    }
    const s = Math.max(1, Math.min(best.s, 24)), cols = best.cols, rows = Math.ceil(n / cols);
    const cw = (u.width + 6) * s, ch = (u.height + 14) * s;
    const x0 = Math.round((canvas.width - cols * cw) / 2), y0 = Math.round((canvas.height - rows * ch) / 2 - 14 * dpr);
    ls.forEach((l, i) => {
      const g = groupFor(l, bank); if (!g) return;
      const cx = x0 + (i % cols) * cw + 3 * s, cy = y0 + Math.floor(i / cols) * ch + 3 * s;
      paintBackdrop(g2, S.bg, cx, cy, u.width * s, u.height * s, Math.max(4, Math.round(8 * dpr)));
      const r = resolve(g, heading), f = frames[r.frame], hs = hotOf(f, r.flip);
      const ax = cx + (-u.left) * s, ay = cy + (-u.top) * s; // hotspot anchor in device px
      g2.drawImage(fc(r.frame, r.flip), ax - hs.x * s, ay - hs.y * s, f.width * s, f.height * s);
      if (showCol && col) {
        const m = col.frames[heading];
        g2.globalAlpha = 0.42;
        for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) {
          const z = m.zones[y * m.width + x]; if (!z) continue;
          g2.fillStyle = `rgb(${ZONE_RGB[z].join(',')})`;
          g2.fillRect(ax + (x - m.hotX) * s, ay + (y - m.hotY) * s, s, s);
        }
        g2.globalAlpha = 1;
      }
      if (n > 1) {
        g2.font = `${11 * dpr}px ui-sans-serif, system-ui`; g2.textAlign = 'center';
        g2.fillStyle = l === liv ? '#ff8a55' : 'rgba(185,190,198,0.9)';
        g2.fillText(`${i + 1} · ${LIVERIES[l]}`, cx + (u.width * s) / 2, cy + u.height * s + 12 * dpr + 2);
        if (l === liv) { g2.strokeStyle = '#ff8a55'; g2.lineWidth = Math.max(1, dpr); g2.strokeRect(cx - 2.5 * dpr, cy - 2.5 * dpr, u.width * s + 5 * dpr, u.height * s + 5 * dpr); }
      }
    });
    // readout
    const g = groupFor(liv, bank), r = g && resolve(g, heading);
    const deg = bearing(heading);
    readHead.replaceChildren(h('b', `${deg % 1 ? deg.toFixed(2) : deg}°`), h('span', compass(heading)), h('span.dim', `heading ${heading}/32`));
    readSub.textContent = r ? `frame #${r.frame}${r.flip ? ` mirrored ↔ (game draws heading ${heading} as a flipped copy of ${32 - heading})` : ''}` : '';
  }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(paint); };

  function minis() {
    const mk = (g, k) => { if (!g) return h('span'); const r = resolve(g, k), f = frames[r.frame]; const c = fc(r.frame, r.flip); const o = h('canvas.pixelated'); o.width = f.width; o.height = f.height; o.getContext('2d').drawImage(c, 0, 0); return o; };
    livBox.replaceChildren(...liveries.map((l, i) => h('button.spr-tt-mini', { type: 'button', 'aria-pressed': String(l === liv), attrs: { 'data-tip': `${i + 1} · ${LIVERIES[l]}` }, on: { click: () => setLivery(l) } }, mk(groupFor(l, bank), heading), h('span.mono', String(i + 1)))));
    bankBox.replaceChildren(...banks.map((b, i) => h('button.spr-tt-bank', { type: 'button', 'aria-pressed': String(i === bank), on: { click: () => setBank(i) } }, h('span.spr-tt-bank-art', mk(groupFor(liv, i), heading)), h('span.spr-tt-bank-l', h('span', b.replace(/ \(S→W→N, 17 frames\)/, ' (S→W→N)'), groupFor(liv, i)?.count < 32 ? h('span.pill', '17 + mirrors') : null), roleOf(groupFor(liv, i)) ? h('span.spr-tt-role', roleOf(groupFor(liv, i))) : null))));
    const g = groupFor(liv, bank);
    mirNote.textContent = g && g.count < 32 ? 'This set stores 17 headings, facing S → W → N (heading 0 faces down the screen). NITRO.EXE draws headings 17–31 (the east half) as horizontal mirrors of 15–1; mirrored ticks are dashed on the dial.' : S.meta.name === 'CARDD' ? 'Full 32-heading turntable (all headings stored).' : '';
  }

  function sync(fromFocus) {
    const g = groupFor(liv, bank);
    drawTicks();
    knob.setAttribute('transform', `rotate(${bearing(heading)})`);
    dial.setAttribute('aria-valuenow', String(heading));
    minis(); redraw();
    if (g && !fromFocus) S.setFocus(resolve(g, heading).frame, 'turntable');
  }
  function setHeading(k) { heading = ((k % 32) + 32) % 32; sync(); }
  function setLivery(l) { liv = l; sync(); }
  function setBank(b) { bank = Math.max(0, Math.min(banks.length - 1, b)); sync(); }
  function toggleAll() { sideBySide = !sideBySide; ctx.settings.set('sprite.tt.all', sideBySide); allBtn.setPressed(sideBySide); redraw(); }
  async function toggleCol() {
    showCol = !showCol; ctx.settings.set('sprite.tt.collision', showCol); colBtn.setPressed(showCol);
    legend.classList.toggle('show', showCol);
    if (showCol && !col) { col = await loadCollision(ctx); if (!col) ctx.toast('CAR2CAR.DA_ not found on this disc', { kind: 'error' }); }
    redraw();
  }
  legend.classList.toggle('show', showCol);
  if (showCol) loadCollision(ctx).then((c) => { col = c; redraw(); });

  let spinRaf = 0, spinT = 0, spinAcc = 0;
  function startSpin() {
    spinning = true; spinBtn.setIcon('pause'); spinT = performance.now();
    const tick = (t) => { spinRaf = requestAnimationFrame(tick); spinAcc += ((t - spinT) / 1000) * spinRate; spinT = t; if (spinAcc >= 1) { const n = Math.floor(spinAcc); spinAcc -= n; setHeading(heading + n); } };
    spinRaf = requestAnimationFrame(tick);
  }
  function stopSpin() { spinning = false; cancelAnimationFrame(spinRaf); spinBtn.setIcon('play'); }

  // drag to rotate
  let drag = null;
  stageEl.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; stageEl.focus({ preventScroll: true }); stageEl.setPointerCapture(e.pointerId); stopSpin(); drag = { x: e.clientX, h: heading }; stageEl.classList.add('dragging'); });
  stageEl.addEventListener('pointermove', (e) => { if (!drag) return; const k = drag.h + Math.round((e.clientX - drag.x) / 12); if (((k % 32) + 32) % 32 !== heading) setHeading(k); });
  const endDrag = () => { drag = null; stageEl.classList.remove('dragging'); };
  stageEl.addEventListener('pointerup', endDrag); stageEl.addEventListener('pointercancel', endDrag);
  stageEl.addEventListener('wheel', (e) => { e.preventDefault(); stopSpin(); setHeading(heading + (e.deltaY > 0 || e.deltaX > 0 ? 1 : -1)); }, { passive: false });

  const keyMap = {
    ArrowRight: { fn: () => { stopSpin(); setHeading(heading + 1); }, desc: 'Rotate clockwise' },
    ArrowLeft: { fn: () => { stopSpin(); setHeading(heading - 1); }, desc: 'Rotate anticlockwise' },
    'shift+ArrowRight': () => setHeading(heading + 8), 'shift+ArrowLeft': () => setHeading(heading - 8),
    ArrowUp: { fn: () => setBank(bank - 1), desc: 'Previous bank / tilt variant' },
    ArrowDown: { fn: () => setBank(bank + 1), desc: 'Next bank / tilt variant' },
    Space: { fn: () => (spinning ? stopSpin() : startSpin()), desc: 'Spin' },
    v: { fn: () => toggleAll(), desc: 'All liveries side by side' },
    c: { fn: () => toggleCol(), desc: 'Collision zone overlay' },
  };
  if (hasLiv) liveries.forEach((l, i) => { keyMap[String(i + 1)] = { fn: () => setLivery(l), desc: i === 0 ? 'Livery 1–8' : undefined }; });
  const popKeys = ctx.keys(keyMap);

  const offs = [
    S.ev.on('palette', () => { cache.clear(); minis(); redraw(); }),
    S.ev.on('bg', redraw),
    S.ev.on('group', (gid) => { const g = S.groups[gid]; if (g?.type === 'turntable') { liv = hasLiv ? g.livery : null; bank = banks.indexOf(hasLiv ? groupLabel(g).label : g.name); heading = 0; sync(); } }),
    S.ev.on('focus', (i, from) => {
      if (from === 'turntable') return;
      const g = S.groupAt(i); if (g?.type !== 'turntable') return;
      liv = hasLiv ? g.livery : null; bank = banks.indexOf(hasLiv ? groupLabel(g).label : g.name); heading = i - g.start; sync(true);
    }),
  ];
  const offResize = ctx.ui.onResize(stageEl, (w, hh) => { W = Math.floor(w); H = Math.floor(hh); paint(); });
  sync();
  requestAnimationFrame(() => stageEl.focus({ preventScroll: true }));
  void createSegmented;

  return {
    dispose() { stopSpin(); cancelAnimationFrame(raf); offs.forEach((f) => f()); popKeys(); offResize(); root.remove(); },
  };
}
