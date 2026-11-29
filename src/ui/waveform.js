// Waveform view: peaks in, click/drag to seek, Shift-drag to define a loop region.
import { h, onResize, onThemeChange, formatTime, clamp } from './dom.js';

/**
 * createWaveform(container, {
 *   peaks: Float32Array (0..1) | { peak: Float32Array, rms?: Float32Array, done?: Uint8Array },
 *   duration (seconds), position = 0, region = null | { start, end } (seconds),
 *   height = 96, mirror = true, interactive = true, compact = false,
 *   onSeek(sec), onRegion(region|null)
 * }) -> { el, setPeaks(p), setDuration(d), setPosition(sec), setRegion(r), redraw(), dispose() }
 * Buckets with done[i] === 0 render as a faint placeholder (progressive loading).
 */
export function createWaveform(container, opts = {}) {
  const o = { height: 96, mirror: true, interactive: true, position: 0, region: null, duration: 0, ...opts };
  const canvas = h('canvas.wave-canvas');
  const tip = h('div.wave-tip');
  const el = h('div.waveform', { class: o.compact ? 'waveform-compact' : '', style: `--wave-h:${o.height}px`, role: o.interactive ? 'slider' : 'img', tabindex: o.interactive ? '0' : null, 'aria-label': 'Waveform — click to seek, Shift-drag to set a loop region', 'aria-valuemin': '0' }, canvas, tip);
  container.append(el);
  const g = canvas.getContext('2d');
  let W = 0, H = 0, raf = 0, hoverX = null;
  const peaks = () => (o.peaks instanceof Float32Array ? { peak: o.peaks } : o.peaks || { peak: new Float32Array(0) });

  function draw() {
    raf = 0;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const cs = getComputedStyle(el);
    const cPlayed = cs.getPropertyValue('--wave-played').trim() || '#ff6b2c';
    const cRest = cs.getPropertyValue('--wave-rest').trim() || '#3a4048';
    const cRms = cs.getPropertyValue('--wave-rms').trim() || 'rgba(255,255,255,.35)';
    const cPending = cs.getPropertyValue('--wave-pending').trim() || 'rgba(255,255,255,.06)';
    const { peak, rms, done } = peaks();
    const n = peak.length;
    const mid = o.mirror ? H / 2 : H;
    const playedX = o.duration ? (o.position / o.duration) * W : 0;
    const bar = o.compact ? 2 : 2, gap = 1, step = bar + gap;
    const bars = Math.max(1, Math.floor(W / step));
    // region
    if (o.region && o.duration) {
      const x0 = (o.region.start / o.duration) * W, x1 = (o.region.end / o.duration) * W;
      g.fillStyle = cs.getPropertyValue('--wave-region').trim() || 'rgba(69,198,232,.14)';
      g.fillRect(x0, 0, x1 - x0, H);
      g.fillStyle = cs.getPropertyValue('--cyan').trim() || '#45c6e8';
      g.fillRect(x0, 0, 1, H); g.fillRect(x1 - 1, 0, 1, H);
    }
    for (let b = 0; b < bars; b++) {
      const x = b * step;
      let pk = 0, rm = 0, ok = !done;
      if (n) {
        const i0 = Math.floor((b / bars) * n), i1 = Math.max(i0 + 1, Math.floor(((b + 1) / bars) * n));
        for (let i = i0; i < i1 && i < n; i++) { if (peak[i] > pk) pk = peak[i]; if (rms && rms[i] > rm) rm = rms[i]; if (done && done[i]) ok = true; }
      }
      if (!ok) { g.fillStyle = cPending; const ph = Math.max(1, mid * 0.08); g.fillRect(x, mid - ph, bar, o.mirror ? ph * 2 : ph); continue; }
      const shape = (v) => Math.max(1, Math.pow(v, 0.8) * (mid - 2));
      const ph = shape(pk), rh = rms ? shape(rm * 1.6) : 0;
      const played = x + bar <= playedX;
      g.fillStyle = played ? cPlayed : cRest;
      g.globalAlpha = rms ? 0.55 : 1;
      g.fillRect(x, mid - ph, bar, o.mirror ? ph * 2 : ph);
      if (rms) { g.globalAlpha = 1; g.fillStyle = played ? cPlayed : cRms; g.fillRect(x, mid - rh, bar, o.mirror ? rh * 2 : rh); }
      g.globalAlpha = 1;
    }
    // playhead
    if (o.duration) {
      g.fillStyle = cs.getPropertyValue('--fg-0').trim() || '#fff';
      g.fillRect(Math.round(playedX), 0, 1, H);
    }
    if (hoverX != null) { g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(Math.round(hoverX), 0, 1, H); }
    el.setAttribute('aria-valuemax', String(Math.round(o.duration)));
    el.setAttribute('aria-valuenow', String(Math.round(o.position)));
    el.setAttribute('aria-valuetext', `${formatTime(o.position)} of ${formatTime(o.duration)}`);
  }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const offSize = onResize(el, (w, hh) => { W = Math.floor(w); H = Math.floor(hh); draw(); });
  const offTheme = onThemeChange(() => redraw());
  const off = () => { offSize(); offTheme(); };

  const tAt = (e) => { const r = canvas.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * o.duration; };
  let drag = null;
  if (o.interactive) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !o.duration) return;
      el.setPointerCapture(e.pointerId);
      const t = tAt(e);
      drag = { t0: t, region: e.shiftKey };
      if (!drag.region) { o.position = t; redraw(); o.onSeek?.(t); }
    });
    el.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      hoverX = e.clientX - r.left;
      tip.textContent = formatTime(tAt(e));
      tip.style.transform = `translateX(${clamp(hoverX - 20, 0, W - 40)}px)`;
      tip.classList.add('show');
      if (drag) {
        const t = tAt(e);
        if (drag.region) { o.region = { start: Math.min(drag.t0, t), end: Math.max(drag.t0, t) }; }
        else { o.position = t; o.onSeek?.(t); }
      }
      redraw();
    });
    const end = () => {
      if (drag?.region) { if (o.region && o.region.end - o.region.start < 0.05) o.region = null; o.onRegion?.(o.region); }
      drag = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { hoverX = null; tip.classList.remove('show'); redraw(); });
    el.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 5 : e.key === 'ArrowLeft' ? -5 : 0;
      if (d) { e.preventDefault(); e.stopPropagation(); o.position = clamp(o.position + d * (e.shiftKey ? 3 : 1), 0, o.duration); redraw(); o.onSeek?.(o.position); }
      if (e.key === 'Escape' && o.region) { e.stopPropagation(); o.region = null; redraw(); o.onRegion?.(null); }
    });
  }

  return {
    el,
    setPeaks(p) { o.peaks = p; redraw(); },
    setDuration(d) { o.duration = d; redraw(); },
    setPosition(t) { if (Math.abs(t - o.position) * W / (o.duration || 1) < 0.25 && !drag) return; o.position = t; redraw(); },
    setRegion(r) { o.region = r; redraw(); },
    get region() { return o.region; },
    redraw,
    dispose() { cancelAnimationFrame(raf); off(); el.remove(); },
  };
}
