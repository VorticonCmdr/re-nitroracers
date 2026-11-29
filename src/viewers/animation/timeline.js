// Timeline under the stage: a per-record bar chart (whole animation at a glance, click/drag to seek,
// sound markers) and a virtualised filmstrip of every frame (canvas-drawn, lazily thumbnailed).
import { h, onResize, formatBytes, formatInt } from '../../ui/dom.js';
import { createSegmented } from '../../ui/controls.js';
import { frameCanvas } from './model.js';

const css = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim();

export function createTimeline(container, { model, getBox, markers = [], metric = "bytes", onSeek, onMetric }) {
  const n = model.frameCount;
  const hasLoop = !!model.loop;
  const bars = n + (hasLoop ? 1 : 0); // the loop-delta record is the last bar
  let cur = 0, hoverBar = -1, raf = 0, mk = markers;
  const markerAt = () => { const m = new Map(); for (const x of mk) { if (!m.has(x.frame)) m.set(x.frame, []); m.get(x.frame).push(x); } return m; };
  let markerMap = markerAt();

  // ---------- header
  const seg = createSegmented({
    items: [{ value: 'bytes', label: 'Record bytes', title: 'Size of each frame record on disc (after LZSS decompression)' },
      { value: 'changed', label: 'Changed px', title: 'Pixels whose value differs from the previous frame' },
      { value: 'written', label: 'Written px', title: 'Pixels the record writes (runs + dumps), changed or not' }],
    value: metric, ariaLabel: 'Chart metric', onChange: (v) => { metric = v; onMetric?.(v); paintChart(); paintInfo(); },
  });
  const info = h('div.an-tl-info.mono');
  const head = h('div.an-tl-head', h('span.an-tl-title', 'Records'), seg.el, h('div.an-tl-spacer'), info);
  const chart = h('canvas.an-chart', { attrs: { 'aria-label': 'Per-frame record chart — click or drag to seek' } });
  const chartWrap = h('div.an-chart-wrap', chart);
  const tip = h('div.an-tip', { hidden: true });
  chartWrap.append(tip);

  const stripCanvas = h('canvas.an-strip-canvas');
  const sizer = h('div.an-strip-sizer');
  const scroller = h('div.an-strip-scroll', { tabindex: '-1', attrs: { 'aria-label': 'Filmstrip — click a frame to seek' } }, sizer);
  const strip = h('div.an-strip', stripCanvas, scroller);
  const el = h('div.an-tl', head, chartWrap, strip);
  container.append(el);

  // ---------- thumbnails (small canvases, generated lazily)
  const TH = 54; // thumbnail height in CSS px
  let thumbs = new Map(), box = getBox(), cellW = 0, thumbW = 0, scratch = document.createElement('canvas');
  function layoutCells() {
    const b = box || { w: model.width, h: model.height };
    thumbW = Math.max(24, Math.round((TH * b.w) / b.h));
    cellW = thumbW + 6;
    const vw = scroller.clientWidth || 600;
    if (cellW * n < vw) cellW = Math.max(cellW, Math.min(thumbW * 2, Math.floor(vw / n))); // few frames: spread out
    sizer.style.width = `${cellW * n + 8}px`;
  }
  function thumb(k) {
    let t = thumbs.get(k);
    if (t) return t;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    frameCanvas(model, k, box, scratch);
    t = document.createElement('canvas');
    t.width = Math.round(thumbW * dpr); t.height = Math.round(TH * dpr);
    const g = t.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(scratch, 0, 0, t.width, t.height);
    thumbs.set(k, t);
    return t;
  }

  // ---------- painting
  let colors = null;
  function readColors() {
    colors = {
      bg: css('--bg-1'), bg2: css('--bg-2'), bg3: css('--bg-3'), line: css('--line'), fg0: css('--fg-0'), fg1: css('--fg-1'), fg2: css('--fg-2'), fg3: css('--fg-3'),
      accent: css('--accent'), accentHi: css('--accent-hi'), cyan: css('--cyan'), yellow: css('--yellow'), violet: css('--violet'), font: css('--font-mono'),
    };
  }
  const valueOf = (i) => {
    const s = i < n ? model.stats[i] : model.loop;
    return metric === 'bytes' ? s.bytes : metric === 'changed' ? s.changed : s.written;
  };
  let maxVal = 1;
  function computeMax() { maxVal = 1; for (let i = 0; i < bars; i++) maxVal = Math.max(maxVal, valueOf(i)); }

  function sizeCanvas(c, w, hh) {
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr);
    c.style.width = `${w}px`; c.style.height = `${hh}px`;
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return g;
  }
  const CH = 64, MARK_H = 12;
  const barGeom = () => {
    const w = chartWrap.clientWidth;
    const bw = (w - 16) / bars;
    return { w, bw, x0: 8 };
  };
  function paintChart() {
    if (!colors) readColors();
    computeMax();
    const { w, bw, x0 } = barGeom();
    if (w <= 0) return;
    const g = sizeCanvas(chart, w, CH);
    g.clearRect(0, 0, w, CH);
    const base = CH - 4, top = MARK_H + 4, hmax = base - top;
    // baseline
    g.fillStyle = colors.line; g.fillRect(x0, base, w - 16, 1);
    const gap = bw > 4 ? 1 : 0;
    for (let i = 0; i < bars; i++) {
      const v = valueOf(i);
      const x = x0 + i * bw;
      const isLoop = i === n;
      const isCur = i === cur;
      if (v === 0) {
        g.fillStyle = isCur ? colors.accent : colors.fg3;
        g.fillRect(x + bw / 2 - 1, base - 3, 2, 2);
        continue;
      }
      const hh = Math.max(2, Math.sqrt(v / maxVal) * hmax); // sqrt scale: small deltas stay visible next to keyframes
      g.fillStyle = isCur ? colors.accent : i === hoverBar ? colors.fg1 : isLoop ? colors.violet : i === 0 ? colors.cyan : colors.fg2;
      g.globalAlpha = isCur || i === hoverBar ? 1 : isLoop ? 0.75 : 0.6;
      g.fillRect(x + gap * 0.5, base - hh, Math.max(1, bw - gap), hh);
      g.globalAlpha = 1;
    }
    // sound markers
    for (const [f] of markerMap) {
      if (f >= n) continue;
      const cx = x0 + (f + 0.5) * bw;
      g.fillStyle = colors.yellow;
      g.beginPath(); g.moveTo(cx, 2); g.lineTo(cx + 4, 6); g.lineTo(cx, 10); g.lineTo(cx - 4, 6); g.closePath(); g.fill();
      g.globalAlpha = 0.25; g.fillRect(cx - 0.5, 10, 1, base - 10); g.globalAlpha = 1;
    }
    // playhead
    const px = x0 + (cur + 0.5) * bw;
    g.fillStyle = colors.accent; g.fillRect(Math.round(px) - 0.5, top - 2, 1, base - top + 2);
  }
  function paintInfo() {
    let mi = 0; for (let i = 0; i < n; i++) if (valueOf(i) > valueOf(mi)) mi = i;
    const zero = model.stats.filter((s) => s.bytes === 0).length;
    const unit = metric === 'bytes' ? formatBytes(valueOf(mi)) : `${formatInt(valueOf(mi))} px`;
    info.textContent = `max ${unit} @ ${mi}${zero ? ` · ${zero} empty` : ''}${hasLoop ? ' · last bar = loop delta' : ''}`;
  }
  function paintStrip() {
    raf = 0;
    if (!colors) readColors();
    const w = strip.clientWidth, hh = TH + 22;
    if (w <= 0) return;
    const g = sizeCanvas(stripCanvas, w, hh);
    g.clearRect(0, 0, w, hh);
    const sl = scroller.scrollLeft;
    const first = Math.max(0, Math.floor((sl - 4) / cellW)), last = Math.min(n - 1, Math.ceil((sl + w) / cellW));
    let pending = 0;
    g.font = `10px ${colors.font}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    for (let k = first; k <= last; k++) {
      const x = 4 + k * cellW - sl + (cellW - thumbW) / 2;
      let t = thumbs.get(k);
      if (!t && pending < 12) { t = thumb(k); pending++; }
      if (t) g.drawImage(t, x, 4, thumbW, TH);
      else { g.fillStyle = colors.bg3; g.fillRect(x, 4, thumbW, TH); }
      const isCur = k === cur;
      if (isCur) { g.strokeStyle = colors.accent; g.lineWidth = 2; g.strokeRect(x - 1, 3, thumbW + 2, TH + 2); }
      else if (k === hoverCell) { g.strokeStyle = colors.fg2; g.lineWidth = 1; g.strokeRect(x - 0.5, 3.5, thumbW + 1, TH + 1); }
      const st = model.stats[k];
      g.fillStyle = isCur ? colors.accentHi : st.bytes === 0 ? colors.fg3 : colors.fg2;
      g.fillText(String(k), x + thumbW / 2, TH + 18);
      if (st.bytes === 0) { g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x, 4, thumbW, TH); g.fillStyle = colors.fg1; g.fillText('=', x + thumbW / 2, 4 + TH / 2 + 4); }
      if (markerMap.has(k)) { g.fillStyle = colors.yellow; g.beginPath(); g.arc(x + thumbW - 5, 9, 3, 0, Math.PI * 2); g.fill(); }
    }
    if (pending >= 12) raf = requestAnimationFrame(paintStrip); // keep filling thumbnails progressively
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(paintStrip); }

  // ---------- interaction: chart
  const barAt = (e) => {
    const r = chart.getBoundingClientRect();
    const { bw, x0 } = barGeom();
    return Math.max(0, Math.min(bars - 1, Math.floor((e.clientX - r.left - x0) / bw)));
  };
  let dragging = false;
  chart.addEventListener('pointerdown', (e) => { dragging = true; chart.setPointerCapture(e.pointerId); onSeek?.(barAt(e)); }); // bar n = loop-delta result
  chart.addEventListener('pointermove', (e) => {
    const b = barAt(e);
    if (dragging) onSeek?.(b);
    if (b !== hoverBar) { hoverBar = b; paintChart(); }
    showTip(b, e);
  });
  const endDrag = () => { dragging = false; };
  chart.addEventListener('pointerup', endDrag);
  chart.addEventListener('pointercancel', endDrag);
  chart.addEventListener('pointerleave', () => { hoverBar = -1; tip.hidden = true; paintChart(); });
  function showTip(b, e) {
    const s = b < n ? model.stats[b] : model.loop;
    const r = chartWrap.getBoundingClientRect();
    const title = b < n ? `Frame ${b}${b === 0 ? ' · full redraw on black' : ''}` : 'Loop delta (last → frame 0)';
    tip.replaceChildren(
      h('div.an-tip-t', title),
      h('div.an-tip-r', h('span', 'record'), h('b.mono', s.bytes ? formatBytes(s.bytes) : 'empty (no change)')),
      h('div.an-tip-r', h('span', 'changed'), h('b.mono', `${formatInt(s.changed)} px`)),
      h('div.an-tip-r', h('span', 'written'), h('b.mono', `${formatInt(s.written)} px`)),
      h('div.an-tip-r', h('span', 'ops'), h('b.mono', `${s.runs} run · ${s.dumps} dump · ${s.skips} skip`)),
      ...(markerMap.get(b) || []).map((m) => h('div.an-tip-r.an-tip-snd', h('span', '♪'), h('b.mono', m.label))));
    tip.hidden = false;
    const x = Math.min(r.width - 210, Math.max(0, e.clientX - r.left + 12));
    tip.style.transform = `translate(${x}px, ${-tip.offsetHeight - 6}px)`;
  }

  // ---------- interaction: strip
  let hoverCell = -1;
  const cellAt = (e) => {
    const r = scroller.getBoundingClientRect();
    const k = Math.floor((e.clientX - r.left + scroller.scrollLeft - 4) / cellW);
    return k >= 0 && k < n ? k : -1;
  };
  scroller.addEventListener('click', (e) => { const k = cellAt(e); if (k >= 0) onSeek?.(k); });
  scroller.addEventListener('pointermove', (e) => { const k = cellAt(e); if (k !== hoverCell) { hoverCell = k; schedule(); scroller.title = k >= 0 ? `Frame ${k} — ${model.stats[k].bytes ? formatBytes(model.stats[k].bytes) : 'unchanged'}` : ''; } });
  scroller.addEventListener('pointerleave', () => { hoverCell = -1; schedule(); });
  scroller.addEventListener('scroll', schedule, { passive: true });
  scroller.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { scroller.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });

  function ensureVisible(k, smooth) {
    const w = scroller.clientWidth, x = 4 + k * cellW;
    if (x < scroller.scrollLeft + cellW * 0.5 || x + cellW > scroller.scrollLeft + w - cellW * 0.5) {
      scroller.scrollTo({ left: Math.max(0, x - w / 2 + cellW / 2), behavior: smooth ? 'smooth' : 'auto' });
    }
  }

  const offResize = onResize(el, () => { layoutCells(); paintChart(); schedule(); });
  const mo = new MutationObserver(() => { readColors(); paintChart(); schedule(); });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  layoutCells(); paintInfo();

  return {
    el,
    setFrame(k, { follow = true, smooth = false } = {}) {
      if (k === cur) return;
      cur = k; paintChart(); if (follow) ensureVisible(k, smooth); schedule();
    },
    setBox(b) { box = b; thumbs = new Map(); layoutCells(); schedule(); ensureVisible(cur); },
    setMarkers(m) { mk = m; markerMap = markerAt(); paintChart(); schedule(); },
    refresh() { readColors(); paintChart(); schedule(); },
    dispose() { cancelAnimationFrame(raf); offResize(); mo.disconnect(); el.remove(); },
  };
}
