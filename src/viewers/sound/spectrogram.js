// Spectrogram component: STFT computed at runtime (shared.js), magma colour map, log/linear frequency axis,
// playhead, region overlay, click-to-seek, Shift-drag region, hover readout (time · frequency · level).
import { h, onResize, clamp } from '../../ui/dom.js';
import { stft, MAGMA, fmtHz, cssColor } from './shared.js';

/**
 * createSpectrogram(container, { samples, dc, rate, size, scale: 'log'|'linear', height, onSeek(sec), onRegion(r) })
 *   -> { el, setRate(r), setScale(s), setSize(n), setPosition(sec), setRegion(r), dispose() }
 * Times are in seconds at the current `rate`.
 */
export function createSpectrogram(container, opts) {
  const o = { size: 512, scale: 'log', height: 240, range: 75, position: 0, region: null, ...opts };
  const canvas = h('canvas.spg-canvas');
  const readout = h('div.spg-readout.mono');
  const el = h('div.spg', { style: `--spg-h:${o.height}px`, tabindex: '-1' }, canvas, readout);
  container.append(el);
  const g = canvas.getContext('2d');
  let W = 0, H = 0, spec = null, image = null, raf = 0, hover = null;
  const GUTTER = 0; // labels float over the image so the time axis lines up with the waveform above

  const duration = () => o.samples.length / o.rate;
  function compute() {
    const hop = Math.max(16, Math.ceil(o.samples.length / 4000), o.size / 8);
    spec = stft(o.samples, { size: o.size, hop, dc: o.dc || 0 });
    let top = -Infinity;
    for (let i = 0; i < spec.db.length; i++) if (spec.db[i] > top) top = spec.db[i];
    spec.top = Math.min(0, Math.ceil(top / 6) * 6);
    // floor: just above the 8-bit noise floor (25th percentile of all bins) so silence maps to black
    const sample = [];
    const stepI = Math.max(1, Math.floor(spec.db.length / 20000));
    for (let i = 0; i < spec.db.length; i += stepI) sample.push(spec.db[i]);
    sample.sort((a, b) => a - b);
    const p25 = sample[Math.floor(sample.length * 0.25)] ?? spec.top - 80;
    o.range = Math.max(42, Math.min(90, Math.round((spec.top - p25) / 3) * 3));
    image = null;
  }
  const fMin = () => Math.max(20, o.rate / o.size);
  const nyq = () => o.rate / 2;
  // y (0 top .. 1 bottom) <-> frequency
  const yToF = (y) => (o.scale === 'log' ? fMin() * Math.pow(nyq() / fMin(), 1 - y) : nyq() * (1 - y));
  const fToY = (f) => (o.scale === 'log' ? 1 - Math.log(f / fMin()) / Math.log(nyq() / fMin()) : 1 - f / nyq());

  function buildImage() {
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.max(1, Math.round(W * dpr)), ph = Math.max(1, Math.round(H * dpr));
    const img = new ImageData(pw, ph);
    const d = img.data;
    const { frames, bins, db, top } = spec;
    const floor = top - o.range;
    const binHz = o.rate / o.size;
    const rowBin = new Float32Array(ph);
    for (let y = 0; y < ph; y++) rowBin[y] = clamp(yToF((y + 0.5) / ph) / binHz, 0, bins - 1);
    for (let x = 0; x < pw; x++) {
      const ff = ((x + 0.5) / pw) * frames - 0.5;
      const f0 = clamp(Math.floor(ff), 0, frames - 1), f1 = Math.min(frames - 1, f0 + 1), tf = clamp(ff - f0, 0, 1);
      const o0 = f0 * bins, o1 = f1 * bins;
      for (let y = 0; y < ph; y++) {
        const b = rowBin[y], b0 = b | 0, b1 = Math.min(bins - 1, b0 + 1), tb = b - b0;
        const v0 = db[o0 + b0] + (db[o0 + b1] - db[o0 + b0]) * tb;
        const v1 = db[o1 + b0] + (db[o1 + b1] - db[o1 + b0]) * tb;
        const v = v0 + (v1 - v0) * tf;
        const ci = clamp(Math.round(((v - floor) / o.range) * 255), 0, 255) * 3;
        const p = (y * pw + x) * 4;
        d[p] = MAGMA[ci]; d[p + 1] = MAGMA[ci + 1]; d[p + 2] = MAGMA[ci + 2]; d[p + 3] = 255;
      }
    }
    const off = document.createElement('canvas');
    off.width = pw; off.height = ph;
    off.getContext('2d').putImageData(img, 0, 0);
    image = off;
  }

  function ticks() {
    const out = [];
    if (o.scale === 'log') {
      for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) if (f > fMin() * 1.15 && f < nyq() * 0.97) out.push(f);
    } else {
      const step = nyq() > 8000 ? 2000 : 1000;
      for (let f = step; f < nyq() * 0.97; f += step) out.push(f);
    }
    return out;
  }

  function draw() {
    raf = 0;
    if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    if (!image) buildImage();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(image, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dur = duration();
    // region
    if (o.region && dur) {
      const x0 = (o.region.start / dur) * W, x1 = (o.region.end / dur) * W;
      g.fillStyle = 'rgba(0,0,0,.45)';
      g.fillRect(0, 0, x0, H); g.fillRect(x1, 0, W - x1, H);
      g.fillStyle = cssColor('var(--cyan)', el);
      g.fillRect(x0, 0, 1, H); g.fillRect(x1 - 1, 0, 1, H);
    }
    // frequency grid + labels
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textBaseline = 'middle';
    for (const f of ticks()) {
      const y = Math.max(8, Math.round(fToY(f) * H)) + 0.5;
      g.fillStyle = 'rgba(255,255,255,.10)';
      g.fillRect(GUTTER + 34, y, W, 1);
      const label = fmtHz(f);
      g.fillStyle = 'rgba(0,0,0,.55)';
      const tw = g.measureText(label).width;
      g.fillRect(2, y - 7, tw + 8, 14);
      g.fillStyle = 'rgba(255,255,255,.82)';
      g.fillText(label, 6, y);
    }
    // playhead
    if (dur) {
      const x = Math.round((o.position / dur) * W);
      g.fillStyle = '#fff';
      g.fillRect(x, 0, 1, H);
    }
    if (hover) { g.fillStyle = 'rgba(255,255,255,.4)'; g.fillRect(Math.round(hover.x), 0, 1, H); g.fillRect(0, Math.round(hover.y), W, 1); }
  }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const offResize = onResize(el, (w, hh) => { W = Math.floor(w); H = Math.floor(hh); image = null; redraw(); });

  // ---- interaction
  const tAt = (e) => { const r = canvas.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * duration(); };
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    const t = tAt(e);
    drag = { t0: t, region: e.shiftKey };
    if (!drag.region) { o.position = t; redraw(); o.onSeek?.(t); }
  });
  el.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    hover = { x, y };
    if (spec) {
      const t = tAt(e), f = yToF(clamp(y / r.height, 0, 1));
      const fi = clamp(Math.floor((t * o.rate) / spec.hop), 0, spec.frames - 1);
      const bi = clamp(Math.round(f / (o.rate / o.size)), 0, spec.bins - 1);
      readout.textContent = `${t.toFixed(3)} s · ${fmtHz(f)} · ${spec.db[fi * spec.bins + bi].toFixed(0)} dB`;
      readout.classList.add('show');
    }
    if (drag) {
      const t = tAt(e);
      if (drag.region) { o.region = { start: Math.min(drag.t0, t), end: Math.max(drag.t0, t) }; o.onRegionPreview?.(o.region); }
      else { o.position = t; o.onSeek?.(t); }
    }
    redraw();
  });
  const end = () => {
    if (drag?.region) { if (o.region && o.region.end - o.region.start < 0.01) o.region = null; o.onRegion?.(o.region); }
    drag = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', () => { hover = null; readout.classList.remove('show'); redraw(); });

  compute();
  return {
    el,
    setRate(r) { o.rate = r; image = null; redraw(); },
    setScale(s) { o.scale = s; image = null; redraw(); },
    setSize(n) { o.size = n; compute(); redraw(); },
    setPosition(t) { o.position = t; redraw(); },
    setRegion(r) { o.region = r; redraw(); },
    get top() { return spec?.top ?? 0; },
    get range() { return o.range; },
    dispose() { cancelAnimationFrame(raf); offResize(); el.remove(); },
  };
}

/** Horizontal colour-bar legend for the magma map: a canvas element. */
export function magmaLegend(width = 120, height = 8) {
  const c = document.createElement('canvas');
  c.width = width; c.height = 1;
  c.className = 'spg-legend-bar';
  const g = c.getContext('2d');
  const img = g.createImageData(width, 1);
  for (let x = 0; x < width; x++) {
    const ci = Math.round((x / (width - 1)) * 255) * 3;
    img.data[x * 4] = MAGMA[ci]; img.data[x * 4 + 1] = MAGMA[ci + 1]; img.data[x * 4 + 2] = MAGMA[ci + 2]; img.data[x * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  c.style.height = `${height}px`;
  return c;
}
