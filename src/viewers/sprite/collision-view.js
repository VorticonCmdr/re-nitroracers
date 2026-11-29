// CAR2CAR.DA_ viewer: 32 heading masks (2 bpp zones) as a rosette, plus an enlarged view of the selected
// heading with zone legend / pixel counts, optionally over the CARDD car sprite at the same heading.
import { loadCollision, loadSpriteSet, loadPalette, frameCanvas, lutFor, paintBackdrop, LIVERIES } from './shared.js';
import { ZONE_RGB, ZONE_NAMES, maskCanvas } from './thumbs.js';
import { headingsOf, compass, bearing } from './sprite-view.js';

export async function renderCollision(container, asset, ctx) {
  const { h, button, createSegmented, icon } = ctx.ui;
  const col = await loadCollision(ctx);
  if (!col) throw new Error('CAR2CAR.DA_ could not be read');
  const masks = col.frames;
  let heading = 0, hover = -1;
  let underlay = ctx.settings.get('sprite.col.car', true), liv = ctx.settings.get('sprite.col.liv', 0), alpha = ctx.settings.get('sprite.col.alpha', 0.6);
  let car = null; // { set, lut, group }
  const cardd = ctx.data.get('SPRITES/CARDD.SP_');
  async function loadCar() {
    if (car || !cardd) return car;
    const set = await loadSpriteSet(ctx, cardd);
    const lut = lutFor(await loadPalette(ctx, set.meta.defaultPalettePath), 0);
    car = { set, lut };
    return car;
  }
  const carFrame = () => {
    if (!car) return null;
    const g = car.set.groups.find((x) => x.livery === liv && /half turn B/.test(x.name)) || car.set.groups.find((x) => x.livery === liv && x.type === 'turntable');
    const r = headingsOf(g)[heading];
    return { f: car.set.frames[r.frame], flip: r.flip, index: r.frame, group: g };
  };

  // ---------------------------------------------------------------- DOM
  const rose = h('canvas.spr-col-rose');
  const roseWrap = h('div.spr-col-rosewrap', { tabindex: '0', 'aria-label': 'Collision masks for 32 headings — click one or use arrow keys' }, rose);
  const big = h('canvas.spr-col-big');
  const bigWrap = h('div.spr-col-bigwrap', big);
  const title = h('div.spr-tt-deg');
  const facts = h('dl.kv.spr-col-facts');
  const legend = h('div.spr-col-legend');
  const livSel = h('select.select.spr-select', { 'aria-label': 'Car livery', on: { change: () => { liv = Number(livSel.value); ctx.settings.set('sprite.col.liv', liv); paintAll(); } } }, LIVERIES.map((l, i) => h('option', { value: i, selected: i === liv }, `${i + 1} · ${l}`)));
  const carBtn = button({ icon: 'sprite', label: 'Car underlay', size: 'sm', title: 'Draw the CARDD car at the same heading under the mask (U)', pressed: underlay, onClick: () => toggleCar() });
  const alphaIn = h('input.spr-alpha', { type: 'range', min: '0.15', max: '1', step: '0.05', value: String(alpha), 'aria-label': 'Mask opacity', attrs: { 'data-tip': 'Mask opacity' } });
  alphaIn.addEventListener('input', () => { alpha = Number(alphaIn.value); ctx.settings.set('sprite.col.alpha', alpha); paintAll(); });
  const side = h('div.spr-col-side',
    title, bigWrap,
    h('div.spr-col-ctrl', carBtn, livSel, h('label.spr-alpha-l', icon('layers', 12), alphaIn)),
    h('div.side-title', 'Zones'), legend,
    h('div.side-title', 'Mask'), facts,
    h('p.side-hint', 'Mask k belongs to car heading k: heading 0 faces down the screen (south) and headings turn clockwise on screen, 11.25° per step. Zone meanings are inferred from the shapes over the car art: value 2 covers the bonnet end, 3 the boot, 1 the sides. See ', h('a.link', { href: ctx.docs.route('findings/sprites.md') }, 'sprites.md'), '.'));
  const root = h('div.spr-col', roseWrap, side);
  container.append(root);

  // ---------------------------------------------------------------- painting
  let RW = 0, RH = 0, layout = null;
  function paintRose() {
    if (RW < 60 || RH < 60) return;
    const dpr = window.devicePixelRatio || 1;
    rose.width = Math.max(1, Math.round(RW * dpr)); rose.height = Math.max(1, Math.round(RH * dpr));
    rose.style.width = `${RW}px`; rose.style.height = `${RH}px`;
    const g = rose.getContext('2d'); g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, rose.width, rose.height);
    const mw = Math.max(...masks.map((m) => m.width)), mh = Math.max(...masks.map((m) => m.height));
    const size = Math.min(rose.width, rose.height);
    // integer scale so 32 cells fit on the ring
    let s = 1;
    for (let t = 8; t >= 1; t--) { const R = size / 2 - (Math.max(mw, mh) * t) / 2 - 22 * dpr; if (R > 0 && (2 * Math.PI * R) / 32 >= Math.max(mw, mh) * t * 0.62) { s = t; break; } }
    const R = size / 2 - (Math.max(mw, mh) * s) / 2 - 22 * dpr;
    const cx = rose.width / 2, cy = rose.height / 2;
    layout = { cx, cy, R, s, dpr };
    // ring + compass
    g.strokeStyle = 'rgba(133,139,149,0.25)'; g.lineWidth = dpr; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
    g.font = `600 ${11 * dpr}px ui-sans-serif, system-ui`; g.fillStyle = 'rgba(133,139,149,0.9)'; g.textAlign = 'center'; g.textBaseline = 'middle';
    ['N', 'E', 'S', 'W'].forEach((t, i) => { const a = (i * 90 - 90) * Math.PI / 180; g.fillText(t, cx + Math.cos(a) * (R * 0.7), cy + Math.sin(a) * (R * 0.7)); });
    // centre: selected heading big
    const cf = underlay && carFrame();
    const m0 = masks[heading];
    const cs = Math.max(1, Math.floor((R * 1.1) / Math.max(mw, mh)));
    if (cf) { const c = frameCanvas(cf.f, car.lut, cf.flip); const hx = cf.flip ? cf.f.width - cf.f.hotX : cf.f.hotX; g.drawImage(c, cx - hx * cs, cy - cf.f.hotY * cs, cf.f.width * cs, cf.f.height * cs); }
    g.globalAlpha = cf ? alpha : 1;
    g.drawImage(maskCanvas(m0), cx - m0.hotX * cs, cy - m0.hotY * cs, m0.width * cs, m0.height * cs);
    g.globalAlpha = 1;
    // arrow for heading
    const ha = (bearing(heading) - 90) * Math.PI / 180;
    g.strokeStyle = '#ff8a55'; g.lineWidth = 2 * dpr; g.beginPath();
    g.moveTo(cx + Math.cos(ha) * (Math.max(mw, mh) * cs * 0.62), cy + Math.sin(ha) * (Math.max(mw, mh) * cs * 0.62));
    g.lineTo(cx + Math.cos(ha) * (R - Math.max(mw, mh) * s * 0.75), cy + Math.sin(ha) * (R - Math.max(mw, mh) * s * 0.75)); g.stroke();
    // ring of masks
    masks.forEach((m, k) => {
      const a = (bearing(k) - 90) * Math.PI / 180, x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      if (k === heading || k === hover) {
        g.fillStyle = k === heading ? 'rgba(255,107,44,0.16)' : 'rgba(255,255,255,0.06)';
        g.beginPath(); g.arc(x, y, (Math.max(mw, mh) * s) / 2 + 6 * dpr, 0, Math.PI * 2); g.fill();
        if (k === heading) { g.strokeStyle = '#ff6b2c'; g.lineWidth = 1.5 * dpr; g.stroke(); }
      }
      g.drawImage(maskCanvas(m), Math.round(x - m.hotX * s), Math.round(y - m.hotY * s), m.width * s, m.height * s);
    });
  }
  function paintBig() {
    const m = masks[heading], cf = underlay && carFrame();
    const bw = bigWrap.clientWidth || 280, dpr = window.devicePixelRatio || 1;
    const ext = Math.max(m.width, m.height, cf ? Math.max(cf.f.width, cf.f.height) : 0) + 4;
    const s = Math.max(1, Math.floor((bw * dpr) / ext));
    const W = ext * s, H = ext * s;
    big.width = W; big.height = H; big.style.width = `${W / dpr}px`; big.style.height = `${H / dpr}px`;
    const g = big.getContext('2d'); g.imageSmoothingEnabled = false;
    paintBackdrop(g, ctx.settings.get('sprite.bg', 'checker'), 0, 0, W, H, Math.max(4, Math.round(8 * dpr)));
    const ax = (ext / 2) * s, ay = (ext / 2) * s;
    if (cf) { const c = frameCanvas(cf.f, car.lut, cf.flip); const hx = cf.flip ? cf.f.width - cf.f.hotX : cf.f.hotX; g.drawImage(c, ax - hx * s, ay - cf.f.hotY * s, cf.f.width * s, cf.f.height * s); }
    g.globalAlpha = cf ? alpha : 1;
    for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) { const z = m.zones[y * m.width + x]; if (!z) continue; g.fillStyle = `rgb(${ZONE_RGB[z].join(',')})`; g.fillRect(ax + (x - m.hotX) * s, ay + (y - m.hotY) * s, s, s); }
    g.globalAlpha = 1;
    if (s >= 6) { g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1; for (let x = 0; x <= m.width; x++) { g.beginPath(); g.moveTo(ax + (x - m.hotX) * s + 0.5, ay - m.hotY * s); g.lineTo(ax + (x - m.hotX) * s + 0.5, ay + (m.height - m.hotY) * s); g.stroke(); } for (let y = 0; y <= m.height; y++) { g.beginPath(); g.moveTo(ax - m.hotX * s, ay + (y - m.hotY) * s + 0.5); g.lineTo(ax + (m.width - m.hotX) * s, ay + (y - m.hotY) * s + 0.5); g.stroke(); } }
    // hotspot
    g.strokeStyle = '#ff8a55'; g.lineWidth = 1.5 * dpr; g.beginPath(); g.moveTo(ax - 8 * dpr, ay); g.lineTo(ax + 8 * dpr, ay); g.moveTo(ax, ay - 8 * dpr); g.lineTo(ax, ay + 8 * dpr); g.stroke();
    // text
    const deg = bearing(heading);
    title.replaceChildren(h('b', `${deg % 1 ? deg.toFixed(2) : deg}°`), h('span', compass(heading)), h('span.dim', `mask ${heading}/32`));
    const counts = [0, 0, 0, 0]; for (const z of m.zones) counts[z]++;
    legend.replaceChildren(...[2, 1, 3, 0].map((z) => h('div.spr-col-zone', h('i', { style: { background: z ? `rgb(${ZONE_RGB[z].join(',')})` : 'transparent' }, class: z ? '' : 'none' }), h('span', `${z} · ${ZONE_NAMES[z]}`), h('span.mono.dim', `${counts[z]} px`))));
    facts.replaceChildren(...[
      ['Size', `${m.width} × ${m.height} px`], ['Stored', `${m.widthBytes} bytes/row × ${m.height} · 2 bpp`], ['Hot spot', `${m.hotX}, ${m.hotY}`],
      cf ? ['Car frame', `CARDD #${cf.index}${cf.flip ? ' (mirrored)' : ''}`] : null,
    ].filter(Boolean).map(([k, v]) => h('div.kv-row', h('dt', k), h('dd.mono', v))));
  }
  function paintAll() { paintRose(); paintBig(); }
  function setHeading(k) { heading = ((k % 32) + 32) % 32; paintAll(); }
  async function toggleCar() { underlay = !underlay; ctx.settings.set('sprite.col.car', underlay); carBtn.setPressed(underlay); livSel.disabled = !underlay; if (underlay) await loadCar(); paintAll(); }
  livSel.disabled = !underlay;

  // interaction
  const hitTest = (e) => {
    if (!layout) return -1;
    const r = rose.getBoundingClientRect(), x = (e.clientX - r.left) * layout.dpr - layout.cx, y = (e.clientY - r.top) * layout.dpr - layout.cy;
    const d = Math.hypot(x, y);
    if (d < layout.R * 0.6 || d > layout.R * 1.4) return -1;
    let a = Math.atan2(x, -y) * 180 / Math.PI; if (a < 0) a += 360;
    return Math.round((((a - 180) % 360) + 360) % 360 / 11.25) % 32;
  };
  rose.addEventListener('pointermove', (e) => { const k = hitTest(e); if (k !== hover) { hover = k; rose.style.cursor = k >= 0 ? 'pointer' : ''; paintRose(); } });
  rose.addEventListener('pointerleave', () => { hover = -1; paintRose(); });
  rose.addEventListener('click', (e) => { const k = hitTest(e); if (k >= 0) setHeading(k); });
  let spinRaf = 0;
  const spin = () => { if (spinRaf) { cancelAnimationFrame(spinRaf); spinRaf = 0; return; } let t0 = performance.now(); const tick = (t) => { spinRaf = requestAnimationFrame(tick); if (t - t0 > 110) { t0 = t; setHeading(heading + 1); } }; spinRaf = requestAnimationFrame(tick); };
  const spinBtn = button({ icon: 'loop', label: 'Spin', size: 'sm', title: 'Rotate through the headings (Space)', onClick: spin });
  side.querySelector('.spr-col-ctrl').prepend(spinBtn);
  ctx.keys({
    ArrowRight: { fn: () => setHeading(heading + 1), desc: 'Next heading' }, ArrowLeft: { fn: () => setHeading(heading - 1), desc: 'Previous heading' },
    ArrowDown: () => setHeading(heading + 1), ArrowUp: () => setHeading(heading - 1),
    u: { fn: () => toggleCar(), desc: 'Toggle car underlay' }, Space: { fn: spin, desc: 'Spin' },
  });
  ctx.setActions([button({ icon: 'download', label: 'Export', size: 'sm', variant: 'subtle', title: 'Export all 32 masks as a strip PNG', onClick: () => {
    const mw = Math.max(...masks.map((m) => m.width)), mh = Math.max(...masks.map((m) => m.height));
    const c = document.createElement('canvas'); c.width = 32 * (mw + 1); c.height = mh; const g = c.getContext('2d');
    masks.forEach((m, k) => g.drawImage(maskCanvas(m), k * (mw + 1) + ((mw - m.width) >> 1), (mh - m.height) >> 1));
    ctx.ui.download(c, 'CAR2CAR_masks.png');
  } })]);
  ctx.setInspector([{ title: 'Collision masks', rows: [
    { label: 'Masks', value: '32 (one per heading)', mono: true },
    { label: 'Encoding', value: '2 bpp, 4 px/byte, MSB first' },
    { label: 'Zones', value: '0 outside · 1 side · 2 front · 3 rear' },
    { label: 'Size range', value: `${Math.min(...masks.map((m) => m.width))}–${Math.max(...masks.map((m) => m.width))} × ${Math.min(...masks.map((m) => m.height))}–${Math.max(...masks.map((m) => m.height))}`, mono: true },
    { label: 'Used by', value: 'NITRO.EXE 0x109f8 / 0x148e0 (car vs car)' },
    { label: 'Findings', value: h('a.link', { href: ctx.docs.route('findings/sprites.md') }, 'docs/findings/sprites.md') },
  ] }]);
  void createSegmented;

  if (underlay) await loadCar();
  if (ctx.disposed) return;
  const off1 = ctx.ui.onResize(roseWrap, (w, hh) => { RW = Math.floor(w); RH = Math.floor(hh); paintRose(); });
  const off2 = ctx.ui.onResize(bigWrap, () => paintBig());
  paintAll();
  requestAnimationFrame(() => roseWrap.focus({ preventScroll: true }));
  return () => { cancelAnimationFrame(spinRaf); off1(); off2(); };
}
