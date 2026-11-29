// Transport bar: play/pause, frame step, scrubber, loop, speed. Reusable for animations and audio.
import { h, formatTime, clamp } from './dom.js';
import { button, menu } from './controls.js';

/**
 * createTransport(container, {
 *   mode: 'frames' | 'time',       frames: integer positions 0..length-1, label "12 / 120"; time: seconds
 *   length,                        frame count or duration in seconds
 *   fps = 15,                      frames mode playback rate (before speed)
 *   clock,                         run an internal rAF clock (default: true in frames mode, false in time mode)
 *   loop = true, speed = 1, speeds = [0.25, 0.5, 1, 2, 4],
 *   onFrame(pos),                  position changed by the internal clock, stepping or scrubbing
 *   onSeek(pos),                   user scrubbed / stepped (also fires onFrame in frames mode)
 *   onPlayChange(playing), onLoopChange(loop), onSpeedChange(speed), onEnded()
 *   compact = false, extra: Node   (extra controls appended at the right)
 * }) -> { el, play(), pause(), toggle(), step(±n), setPosition(pos), setLength(n), setFps(fps), setPlaying(b),
 *         position, playing, speed, loop, dispose() }
 * Keyboard (when the bar or its owner forwards keys via handleKey(e)): Space, ←/→ (step), Shift+←/→ (×10), L (loop), Home/End.
 */
export function createTransport(container, opts = {}) {
  const o = { mode: 'frames', length: 1, fps: 15, loop: true, speed: 1, speeds: [0.25, 0.5, 1, 2, 4], ...opts };
  o.clock ??= o.mode === 'frames';
  let pos = 0, playing = false, raf = 0, last = 0, acc = 0;

  const playBtn = button({ icon: 'play', title: 'Play (Space)', onClick: () => api.toggle(), cls: 'tp-play' });
  const range = h('input.tp-range', { type: 'range', min: '0', max: '1', step: 'any', value: '0', 'aria-label': 'Position' });
  const label = h('span.tp-label.mono');
  const loopBtn = button({ icon: 'loop', title: 'Loop (L)', size: 'sm', pressed: o.loop, onClick: () => { o.loop = !o.loop; loopBtn.setPressed(o.loop); o.onLoopChange?.(o.loop); } });
  const speedBtn = h('button.btn.btn-ghost.btn-sm.tp-speed.mono', { type: 'button', attrs: { 'data-tip': 'Playback speed' } });
  speedBtn.addEventListener('click', () => menu(speedBtn, o.speeds.map((s) => ({ label: `${s}×`, checked: s === o.speed, onSelect: () => api.setSpeed(s) })), { placement: 'top-end' }));
  const el = h('div.transport', { class: o.compact ? 'transport-compact' : '', role: 'group', 'aria-label': 'Playback' },
    o.mode === 'frames' ? button({ icon: 'stepBack', title: 'Previous frame (←)', size: 'sm', onClick: () => api.step(-1) }) : null,
    playBtn,
    o.mode === 'frames' ? button({ icon: 'stepFwd', title: 'Next frame (→)', size: 'sm', onClick: () => api.step(1) }) : null,
    h('div.tp-track', range), label, loopBtn, speedBtn, o.extra || null);
  container.append(el);

  const max = () => (o.mode === 'frames' ? Math.max(0, o.length - 1) : o.length);
  function sync() {
    range.max = String(max() || 1);
    range.value = String(pos);
    range.style.setProperty('--p', `${max() ? (pos / max()) * 100 : 0}%`);
    label.textContent = o.mode === 'frames' ? `${Math.round(pos) + 1} / ${o.length}` : `${formatTime(pos)} / ${formatTime(o.length)}`;
    speedBtn.textContent = `${o.speed}×`;
    playBtn.setIcon(playing ? 'pause' : 'play');
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    playBtn.dataset.tip = playing ? 'Pause (Space)' : 'Play (Space)';
  }
  function tick(t) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.25, (t - last) / 1000); last = t;
    if (o.mode === 'frames') {
      acc += dt * o.fps * o.speed;
      if (acc < 1) return;
      const n = Math.floor(acc); acc -= n;
      let p = Math.round(pos) + n;
      if (p > max()) { if (o.loop) p %= o.length; else { p = max(); api.pause(); o.onEnded?.(); } }
      pos = p; o.onFrame?.(pos); sync();
    } else {
      let p = pos + dt * o.speed;
      if (p >= o.length) { if (o.loop) p = 0; else { p = o.length; api.pause(); o.onEnded?.(); } }
      pos = p; o.onFrame?.(pos); sync();
    }
  }
  range.addEventListener('input', () => {
    pos = o.mode === 'frames' ? Math.round(Number(range.value)) : Number(range.value);
    sync(); o.onSeek?.(pos); if (o.mode === 'frames') o.onFrame?.(pos);
  });

  const api = {
    el,
    get position() { return pos; }, get playing() { return playing; }, get speed() { return o.speed; }, get loop() { return o.loop; },
    play() { if (playing) return; if (!o.loop && pos >= max()) pos = 0; playing = true; acc = 0; if (o.clock) { last = performance.now(); raf = requestAnimationFrame(tick); } sync(); o.onPlayChange?.(true); },
    pause() { if (!playing) return; playing = false; cancelAnimationFrame(raf); sync(); o.onPlayChange?.(false); },
    toggle() { playing ? api.pause() : api.play(); },
    setPlaying(b) { if (b !== playing) { playing = b; if (!o.clock) sync(); else b ? (playing = false, api.play()) : (playing = true, api.pause()); } sync(); },
    step(n) { if (playing) api.pause(); pos = o.mode === 'frames' ? ((Math.round(pos) + n) % o.length + o.length) % o.length : clamp(pos + n, 0, o.length); sync(); o.onSeek?.(pos); o.onFrame?.(pos); },
    setPosition(p) { pos = clamp(p, 0, max()); sync(); },
    setLength(n) { o.length = n; pos = clamp(pos, 0, max()); sync(); },
    setFps(f) { o.fps = f; },
    setSpeed(s) { o.speed = s; sync(); o.onSpeedChange?.(s); },
    setLoop(b) { o.loop = b; loopBtn.setPressed(b); },
    /** Forward a keydown to the transport; returns true if handled. */
    handleKey(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (e.key === ' ') { api.toggle(); }
      else if (e.key === 'ArrowRight' && o.mode === 'frames') api.step(e.shiftKey ? 10 : 1);
      else if (e.key === 'ArrowLeft' && o.mode === 'frames') api.step(e.shiftKey ? -10 : -1);
      else if (e.key === 'ArrowRight') api.step(e.shiftKey ? 10 : 2);
      else if (e.key === 'ArrowLeft') api.step(e.shiftKey ? -10 : -2);
      else if (e.key === 'l' || e.key === 'L') loopBtn.click();
      else if (e.key === 'Home') { api.setPosition(0); o.onSeek?.(0); o.onFrame?.(0); }
      else if (e.key === 'End') { api.setPosition(max()); o.onSeek?.(max()); o.onFrame?.(max()); }
      else return false;
      e.preventDefault();
      return true;
    },
    dispose() { cancelAnimationFrame(raf); el.remove(); },
  };
  sync();
  return api;
}
