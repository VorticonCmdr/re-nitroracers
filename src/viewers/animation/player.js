// The animation player: pixel stage + transport + record timeline/filmstrip + delta visualiser,
// palette, game-sound sync and exports. Rendered by the `animation` viewer for ANIMS/*.AN_.
import { loadAnim, touchedMask, cropIndices, frameCanvas, fmtTime } from './model.js';
import { SHOP_TRIGGERS, CANDIDATE_SOUNDS, sceneMusic } from './meta.js';
import { createTimeline } from './timeline.js';
import { createSfxPlayer, audition } from './sound.js';

const FPS_PRESETS = [5, 8, 10, 12, 15, 18, 20, 24, 25, 30, 35, 50, 60, 70];
const SPEEDS = [0.25, 0.5, 1, 2, 4];

export async function renderPlayer(container, asset, ctx) {
  const ui = ctx.ui;
  const { h, button, createStage, createPaletteGrid, createSplit, createTransport, menu, popover, formatBytes, formatInt, hex, download, icon } = ui;
  const model = await loadAnim(asset, ctx);
  if (ctx.disposed) return;
  const { anim, frames, width: W, height: H, frameCount: n, purpose } = model;
  const base = asset.base;
  const S = (k, d) => ctx.settings.get(`animation.${k}`, d);
  const setS = (k, v) => ctx.settings.set(`animation.${k}`, v);
  const cleanup = [];

  // ---------------- state
  const st = {
    frame: 0,
    playing: false,
    loop: S('loop', true),
    speed: S('speed', 1),
    fpsMode: 'header', // 'header' | 'custom'
    customFps: anim.fps || 15,
    crop: S('crop', true) && !!model.cropBox,
    delta: S('delta', false),
    gameSound: S('gameSound', false),
  };
  const fps = () => (st.fpsMode === 'custom' ? st.customFps : anim.fps || 15);
  const box = () => (st.crop ? model.cropBox : null);
  const triggers = SHOP_TRIGGERS[base] || null;
  const markers = triggers ? triggers.frames.map(([f, name]) => ({ frame: f, label: name })) : [];
  if (triggers?.onStart) markers.unshift({ frame: 0, label: `${triggers.onStart} (on select)` });

  // ---------------- layout
  const root = h('div.an-player');
  container.append(root);
  const split = createSplit(root, { side: 'end', size: 296, min: 240, max: 420, storageKey: 'animation.side', autoCollapseBelow: 720 });
  const stageHost = h('div.an-stage-host');
  const transportHost = h('div.an-transport');
  const tlHost = h('div.an-timeline-host');
  const main = h('div.an-main', stageHost, transportHost, tlHost);
  split.main.append(main);
  const side = h('div.an-side');
  split.side.append(side);

  // ---------------- stage
  let pal = null;
  const stage = createStage(stageHost, {
    settings: ctx.settings, exportName: base, background: '#000000', arrowKeys: false,
    onHover: (p) => { pal?.select(p?.index ?? null); },
  });
  let cropBuf = null;
  const perf = { blits: 0, blitMs: 0, maxBlitMs: 0, ticks: 0, shown: [], late: 0, sounds: [] };
  root.animPerf = perf; // read by the headless verification script
  function blit({ keepView = true } = {}) {
    const t0 = performance.now();
    const b = box();
    const f = st.frame === n ? model.loop.frame : frames[st.frame];
    cropBuf = b ? cropIndices(f, W, b, cropBuf) : null;
    stage.setImage({ width: b ? b.w : W, height: b ? b.h : H, indices: b ? cropBuf : f, palette: anim.palette }, { keepView });
    if (st.delta) buildDeltaMask();
    const dt = performance.now() - t0;
    perf.blits++; perf.blitMs += dt; perf.maxBlitMs = Math.max(perf.maxBlitMs, dt);
  }

  // ---------------- delta visualiser (overlay)
  const mask = new Uint8Array(W * H);
  let maskCanvas = null, recBox = null;
  function buildDeltaMask() {
    const b = box() || { x: 0, y: 0, w: W, h: H };
    touchedMask(anim, st.frame, mask);
    const cur = st.frame === n ? model.loop.frame : frames[st.frame], prev = st.frame > 0 ? frames[st.frame - 1] : null;
    if (!maskCanvas) maskCanvas = document.createElement('canvas');
    if (maskCanvas.width !== b.w || maskCanvas.height !== b.h) { maskCanvas.width = b.w; maskCanvas.height = b.h; }
    const g = maskCanvas.getContext('2d');
    const img = g.createImageData(b.w, b.h);
    const u = new Uint32Array(img.data.buffer);
    // ABGR little-endian: dim = not written, cyan = rewritten with the same value, orange tint = changed
    const DIM = 0xc80b0a08, SAME = 0x99e8c645, CHG = 0x702c6bff;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0, o = 0; y < b.h; y++) {
      let i = (b.y + y) * W + b.x;
      for (let x = 0; x < b.w; x++, i++, o++) {
        if (!mask[i]) { u[o] = DIM; continue; }
        const changed = prev ? cur[i] !== prev[i] : cur[i] !== 0;
        u[o] = changed ? CHG : SAME;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    g.putImageData(img, 0, 0);
    recBox = x1 >= 0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null;
    stage.redraw();
  }
  cleanup.push(stage.addOverlay((g, view) => {
    if (!st.delta || !maskCanvas) return;
    const [sx, sy] = view.toScreen(0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(maskCanvas, sx, sy, maskCanvas.width * view.zoom, maskCanvas.height * view.zoom);
    if (recBox) {
      const [bx, by] = view.toScreen(recBox.x, recBox.y);
      g.strokeStyle = 'rgba(255,138,85,0.95)'; g.lineWidth = 1; g.setLineDash([4, 3]);
      g.strokeRect(Math.round(bx) + 0.5, Math.round(by) + 0.5, Math.round(recBox.w * view.zoom) - 1, Math.round(recBox.h * view.zoom) - 1);
      g.setLineDash([]);
    }
  }));

  // stage toolbar extras
  const cropBtn = model.cropBox ? button({ icon: 'fit', label: 'Crop', size: 'sm', title: `Auto-crop to ${model.cropBox.w}×${model.cropBox.h}${purpose.group === 'shop' || base === 'DONE' ? ' (the shop panel the game shows)' : ' (content box)'} (C)`, pressed: st.crop, onClick: () => setCrop(!st.crop) }) : null;
  const contentBtn = model.motionBox ? button({ icon: 'zoomIn', label: 'Fit motion', size: 'sm', title: `Zoom to the region that moves, ${model.motionBox.w}×${model.motionBox.h} (F)`, onClick: () => fitMotion() }) : null;
  const deltaBtn = button({ icon: 'layers', label: 'Delta', size: 'sm', title: 'Delta visualiser: show what the current record writes (D)', pressed: st.delta, onClick: () => setDelta(!st.delta) });
  stage.toolbarEl.append(...[cropBtn, contentBtn, deltaBtn].filter(Boolean), h('span.tb-sep'));

  function setCrop(v) {
    st.crop = v && !!model.cropBox; setS('crop', st.crop); cropBtn?.setPressed(st.crop);
    blit({ keepView: false }); timeline.setBox(box()); paintSideFrame();
  }
  function setDelta(v) {
    st.delta = v; setS('delta', v); deltaBtn.setPressed(v);
    deltaLegend.hidden = !v;
    if (v) buildDeltaMask(); else stage.redraw();
  }
  function fitMotion() {
    const m = model.motionBox; if (!m) return;
    const b = box() || { x: 0, y: 0, w: W, h: H };
    const x = Math.max(0, m.x - b.x), y = Math.max(0, m.y - b.y);
    const w = Math.min(b.w - x, m.w), hh = Math.min(b.h - y, m.h);
    const v = stage.view;
    let z = Math.min((v.width - 48) / w, (v.height - 48) / hh);
    z = z >= 1 ? Math.floor(z) : z;
    stage.zoomTo(z);
    stage.panTo(x + w / 2, y + hh / 2);
  }

  // ---------------- transport (driven by our own clock for exact pacing + per-frame sound triggers)
  const fpsBtn = h('button.btn.btn-ghost.btn-sm.an-fps.mono', { type: 'button', attrs: { 'data-tip': 'Playback rate: header fps or custom' } });
  const timeEl = h('span.an-time.mono', { attrs: { 'aria-live': 'off' } });
  const soundBtn = triggers ? button({ icon: 'volume', size: 'sm', title: 'Play with game sound — fires the EXE’s SFX on their frames (S)', pressed: st.gameSound, onClick: () => setGameSound(!st.gameSound), cls: 'an-sound-btn' }) : null;
  const transport = createTransport(transportHost, {
    mode: 'frames', length: n, fps: fps(), clock: false, loop: st.loop, speed: st.speed, speeds: SPEEDS,
    onFrame: (p) => { if (p !== st.frame) show(p, { user: true }); },
    onPlayChange: (pl) => (pl ? startClock() : stopClock()),
    onLoopChange: (l) => { st.loop = l; setS('loop', l); },
    onSpeedChange: (s) => { st.speed = s; setS('speed', s); acc = 0; },
    extra: h('div.an-tp-extra', fpsBtn, soundBtn, timeEl),
  });
  function syncFpsLabel() {
    fpsBtn.textContent = `${fps()} fps${st.fpsMode === 'custom' ? '*' : ''}`;
    fpsBtn.classList.toggle('is-custom', st.fpsMode === 'custom');
    transport.setFps(fps());
  }
  fpsBtn.addEventListener('click', () => {
    const items = [
      { heading: 'Rate' },
      { label: `Header — ${anim.fps} fps`, checked: st.fpsMode === 'header', onSelect: () => { st.fpsMode = 'header'; syncFpsLabel(); paintTime(); } },
      { divider: true },
      ...FPS_PRESETS.map((f) => ({ label: `${f} fps`, checked: st.fpsMode === 'custom' && st.customFps === f, onSelect: () => { st.fpsMode = 'custom'; st.customFps = f; syncFpsLabel(); paintTime(); } })),
      { divider: true },
      { label: 'Custom…', onSelect: () => customFps() },
    ];
    menu(fpsBtn, items, { placement: 'top-end' });
  });
  function customFps() {
    const input = h('input.an-fps-input.mono', { type: 'number', min: '1', max: '120', step: '1', value: String(fps()), autofocus: true, 'aria-label': 'Frames per second' });
    const apply = () => { const v = Math.max(1, Math.min(120, Math.round(Number(input.value) || 0))); if (v) { st.fpsMode = 'custom'; st.customFps = v; syncFpsLabel(); paintTime(); } close(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } e.stopPropagation(); });
    const close = popover(fpsBtn, h('div.an-fps-pop', h('label', 'Custom rate'), input, h('span.dim', 'fps'), button({ label: 'Set', size: 'sm', variant: 'subtle', onClick: apply })), { placement: 'top-end' });
  }
  function paintTime() {
    const f = fps();
    const k = st.frame === n ? 'loop' : String(st.frame).padStart(String(n - 1).length, '0');
    timeEl.replaceChildren(
      h('span.an-time-f', h('b', k), h('span.dim', ` / ${n - 1}`)),
      h('span.an-time-t', fmtTime(st.frame / f), h('span.dim', ` / ${fmtTime(n / f)}`)));
  }

  // ---------------- clock
  let raf = 0, last = 0, acc = 0;
  function startClock() {
    st.playing = true;
    if (st.frame >= n - 1 && !st.loop) show(0);
    last = performance.now(); acc = 0;
    perf.shown.length = 0;
    if (st.gameSound && triggers) {
      sfx.pauseMusic = !isSceneMusicPlaying();
      if (st.frame === 0 && triggers.onStart) sfx.play(triggers.onStart);
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function stopClock() {
    st.playing = false;
    cancelAnimationFrame(raf); raf = 0;
    paintSideFrame();
  }
  function tick(t) {
    raf = requestAnimationFrame(tick);
    let dt = Math.max(0, (t - last) / 1000); last = t; // rAF time can precede the performance.now() taken at start
    if (dt > 0.25) { dt = 0; acc = 0; } // tab was hidden: resume without a burst of frames/sounds
    acc += dt;
    const fd = 1 / (fps() * st.speed);
    let next = st.frame, steps = 0;
    while (acc >= fd) {
      acc -= fd;
      let k = next + 1;
      if (k >= n) {
        if (!st.loop) { show(n - 1); transport.pause(); return; }
        k = 0;
      }
      next = k; steps++;
      fireFrame(k);
    }
    if (steps) {
      if (steps > 1) perf.late += steps - 1;
      perf.ticks++; perf.shown.push(t);
      show(next, { fromClock: true });
    }
  }
  function fireFrame(k) {
    if (!st.gameSound || !triggers) return;
    for (const [f, name] of triggers.frames) if (f === k) { sfx.play(name); flashSound(name); }
  }

  // ---------------- show a frame
  let lastSidePaint = 0;
  function show(k, { fromClock = false, user = false } = {}) {
    k = Math.max(0, Math.min(model.loop?.frame ? n : n - 1, k | 0)); // k === n: the loop-delta result
    const prev = st.frame;
    st.frame = k;
    blit();
    transport.setPosition(Math.min(k, n - 1));
    timeline.setFrame(k, { follow: true, smooth: !fromClock && Math.abs(k - prev) > 1 });
    paintTime();
    const now = performance.now();
    if (!fromClock || now - lastSidePaint > 40) { lastSidePaint = now; paintSideFrame(); }
    if (user && !st.playing && st.gameSound && Math.abs(k - prev) === 1) fireFrame(k); // stepping auditions triggers
  }

  // ---------------- sound
  const sfx = createSfxPlayer(ctx, { id: `animation:${asset.id}` });
  sfx.onPlay = (name) => { perf.sounds.push([st.frame, name, Math.round(performance.now())]); };
  sfx.onStopped = () => { if (st.gameSound) { st.gameSound = false; soundBtn?.setPressed(false); paintSoundState(); } };
  const music = sceneMusic(base);
  const isSceneMusicPlaying = () => { const m = ctx.audio.music.state.get(); return !!(music && m.playing && m.track?.number === music.track); };
  function setGameSound(v) {
    st.gameSound = v; setS('gameSound', v); soundBtn?.setPressed(v);
    if (v) {
      ctx.audio.context();
      sfx.preload([...new Set([...(triggers?.frames || []).map((x) => x[1]), triggers?.onStart].filter(Boolean))]);
      if (!st.playing) transport.play(); else { sfx.pauseMusic = !isSceneMusicPlaying(); }
    } else sfx.release();
    paintSoundState();
  }
  cleanup.push(() => sfx.release());

  // ---------------- timeline
  const timeline = createTimeline(tlHost, {
    model, getBox: box, markers, metric: S('metric', 'bytes'),
    onMetric: (m) => setS('metric', m),
    onSeek: (k) => { if (st.playing) transport.pause(); show(k, { user: true }); },
  });

  // ---------------- side panel
  const sideFrame = h('div.an-frame-card');
  const deltaLegend = h('div.an-legend', { hidden: !st.delta },
    h('span', h('i.an-sw.an-sw-chg'), 'changed'),
    h('span', h('i.an-sw.an-sw-same'), 'rewritten, same value'),
    h('span', h('i.an-sw.an-sw-skip'), 'skipped (kept)'),
    h('span', h('i.an-sw.an-sw-box'), 'record extent'));
  side.append(h('section.an-sec', h('div.side-title', 'Current frame'), sideFrame, deltaLegend));

  function paintSideFrame() {
    const k = st.frame, isLoop = k === n, s = isLoop ? model.loop : model.stats[k], r = anim.records[k];
    const bar = (v, max, cls) => h('span.an-meter', h('i', { class: cls, style: { width: `${Math.max(v ? 2 : 0, Math.round((v / max) * 100))}%` } }));
    const N = W * H;
    const snds = triggers ? triggers.frames.filter(([f]) => f === k).map(([, nm]) => nm) : [];
    sideFrame.replaceChildren(
      h('div.an-fc-head', h('span.an-fc-num.mono', isLoop ? '∞' : String(k)), h('div.an-fc-sub',
        h('div', isLoop ? (model.loop.exact ? `Loop delta: frame ${n - 1} → frame 0, bit-exact` : `Loop delta: result differs from frame 0 by ${formatInt(model.loop.diff)} px`) : k === 0 ? 'Keyframe — drawn on a black screen' : s.bytes === 0 ? 'Empty record — frame unchanged' : `Delta against frame ${k - 1}`),
        h('div.dim.mono', `record ${k} · page ${r.page} · @0x${r.offset.toString(16)}`))),
      h('div.an-kv', h('span', 'Record'), h('b.mono', s.bytes ? formatBytes(s.bytes) : '0 B'), bar(s.bytes, model.maxBytes || (model.maxBytes = Math.max(...model.stats.map((x) => x.bytes))), 'an-m-bytes')),
      h('div.an-kv', h('span', 'Changed'), h('b.mono', `${formatInt(s.changed)} px`), bar(s.changed, N, 'an-m-chg')),
      h('div.an-kv', h('span', 'Written'), h('b.mono', `${formatInt(s.written)} px`), bar(s.written, N, 'an-m-wr')),
      h('div.an-kv', h('span', 'Ops'), h('b.mono.an-ops', `${s.runs} run · ${s.dumps} dump · ${s.skips} skip`)),
      snds.length ? h('div.an-kv', h('span', 'Sound'), h('b.mono.an-snd-now', snds.join(' + '))) : null,
    );
  }

  // sound section
  const soundSec = h('section.an-sec');
  side.append(soundSec);
  const soundRows = new Map();
  function chip(name, { note, unconfirmed = false } = {}) {
    const c = h('button.an-chip', { type: 'button', class: unconfirmed ? 'is-unconfirmed' : '', attrs: { 'data-tip': note || `Play SFX/${name}.RAW` } },
      icon('play', 12), h('span.mono', name), unconfirmed ? h('span.an-chip-tag', 'unconfirmed') : null);
    c.addEventListener('click', async () => { try { if (sfx.active) sfx.play(name); else await audition(name, ctx); } catch (e) { ctx.toast(e.message, { kind: 'error' }); } });
    return c;
  }
  function flashSound(name) {
    const row = soundRows.get(name);
    if (!row) return;
    for (const r of row) { r.classList.remove('is-firing'); void r.offsetWidth; r.classList.add('is-firing'); }
  }
  function paintSoundState() { soundSec.classList.toggle('is-on', !!st.gameSound); toggleSoundBig?.setPressed(!!st.gameSound); }
  let toggleSoundBig = null;
  {
    soundSec.append(h('div.side-title', 'Sound'));
    if (triggers) {
      toggleSoundBig = button({ icon: 'volume', label: 'Play with game sound', variant: 'subtle', size: 'sm', pressed: st.gameSound, onClick: () => setGameSound(!st.gameSound), cls: 'an-sound-toggle' });
      soundSec.append(toggleSoundBig);
      const list = h('div.an-trig');
      const row = (frameLabel, name, onSeek, hint) => {
        const r = h('div.an-trig-row', h(onSeek ? 'button.an-trig-f.mono' : 'span.an-trig-f.mono', onSeek ? { type: 'button', on: { click: onSeek }, attrs: { 'data-tip': 'Go to frame' } } : {}, frameLabel), chip(name, { note: hint }));
        if (!soundRows.has(name)) soundRows.set(name, []);
        soundRows.get(name).push(r);
        return r;
      };
      if (triggers.onStart) list.append(row('select', triggers.onStart, null, 'Played once when the item is highlighted in the shop (table 0x1a96d)'));
      for (const [f, name, n] of triggers.frames) list.append(row(`f ${f}`, name, () => { transport.pause(); show(f, { user: true }); }, `EXE frame counter ${n} — fires while frame ${f} is on screen`));
      soundSec.append(list,
        h('p.side-hint', 'Verified in NITRO.EXE: after drawing each new frame the shop calls ', h('span.mono', '0x21f39(level, category, counter)'), '; its counter is 1-based, so counter N fires on frame N − 1 here. Sounds play at 22 050 Hz. ',
          h('a', { href: ctx.docs.route('findings/audio.md') }, 'audio.md')));
    } else if (CANDIDATE_SOUNDS[base]) {
      const list = h('div.an-chips');
      for (const c of CANDIDATE_SOUNDS[base]) list.append(chip(c.file, { note: c.why, unconfirmed: true }));
      soundSec.append(list, h('p.side-hint', 'The EXE triggers no sound on this animation’s frames. These are plausible matches only.'));
    } else {
      soundSec.append(h('p.side-hint', base === 'TITLE' ? 'Not used by the game, so no sound is associated with it.' : 'No sound is associated with this animation.'));
    }
    if (music) {
      const t = ctx.data.audioTracks.find((x) => x.number === music.track);
      const mb = h('button.an-music', { type: 'button', attrs: { 'data-tip': `${music.why}; the +1 code→track mapping is inferred` } },
        icon('disc', 14), h('span', h('b', `CD track ${music.track}`), t?.title ? h('span.dim', ` · ${t.title}`) : null));
      mb.addEventListener('click', () => { ctx.audio.music.play(music.track); });
      soundSec.append(h('div.an-music-row', h('span.dim', 'Scene music'), mb));
    }
  }
  paintSoundState();

  // palette section
  const palSec = h('section.an-sec', h('div.side-title', 'Palette'));
  side.append(palSec);
  pal = createPaletteGrid(palSec, { palette: anim.palette, used: model.used, onSelect: (i) => stage.highlightIndex(i) });
  {
    const u = model.used;
    let lo = 0, hi = 0; for (let i = 0; i < 256; i++) if (u[i]) (i < 128 ? lo++ : hi++);
    const r = model.usedRange;
    const half = lo && !hi ? 'low half only' : hi && lo <= 6 ? `high half${lo ? ` (+${lo} low)` : ''}` : 'both halves';
    const strip = h('canvas.an-palstrip');
    strip.width = 256; strip.height = 1;
    const g = strip.getContext('2d'); const id = g.createImageData(256, 1);
    for (let i = 0; i < 256; i++) { const on = u[i] > 0; id.data.set(on ? [anim.palette[i * 3], anim.palette[i * 3 + 1], anim.palette[i * 3 + 2], 255] : [0, 0, 0, 0], i * 4); }
    g.putImageData(id, 0, 0);
    palSec.append(
      h('div.an-palrange', strip, h('div.an-palaxis.mono', h('span', '0'), h('span', '127|128'), h('span', '255'))),
      h('p.side-hint', h('b', `${r.count}`), ` of 256 indices used · ${r.lo}–${r.hi} · ${half}: `, h('span.mono', `${lo}`), ' in 0–127, ', h('span.mono', `${hi}`), ' in 128–255.',
        purpose.group === 'shop' || base === 'DONE' ? ' Shop animations keep to the low half so the shop screen can own the rest.' : base === 'CONTROL' ? ' CONTROL keeps to the high half, the opposite of the shop animations.' : ''),
      h('p.side-hint', 'Click a swatch to isolate its pixels; hover the stage to find an index.'));
  }

  // ---------------- inspector
  function inspector() {
    const L = model.loop;
    const loopTxt = !L ? 'none' : L.exact
      ? (L.flag ? 'valid · reproduces frame 0 bit-exactly' : 'flag says invalid, but it reproduces frame 0 bit-exactly')
      : `${L.flag ? 'flag valid' : 'flag invalid'} · really broken: ${formatInt(L.diff)} px differ from frame 0`;
    const shopLvl = purpose.group === 'shop' ? model.shop : null;
    const secs = [
      { title: 'Animation', rows: [
        { label: 'Purpose', value: purpose.where || purpose.title },
        { label: 'Format', value: 'DeluxePaint Animation (LPF), RunSkipDump' },
        { label: 'Canvas', value: `${W} × ${H} · 256 colours`, mono: true },
        { label: 'Frames', value: `${n} (+1 loop delta)`, mono: true },
        { label: 'Records', value: `${anim.header.nRecords} in ${anim.pages.length} large page${anim.pages.length > 1 ? 's' : ''}`, mono: true },
        { label: 'Header fps', value: `${anim.fps} fps · ${(n / (anim.fps || 15)).toFixed(2)} s`, mono: true, hint: anim.fps === 70 ? 'DPaint maximum (VGA retrace rate) = “as fast as possible”' : undefined },
        { label: 'Loop delta', value: loopTxt, tone: L && !L.exact ? 'warn' : L && !L.flag ? 'accent' : undefined },
        { label: 'Colour cycling', value: anim.activeCycles.length ? `${anim.activeCycles.length} active` : `none (${anim.cycles.length} inactive ranges)`, tone: 'muted' },
      ] },
      { title: 'Size', rows: [
        { label: 'On disc (LZSS)', value: formatBytes(model.sizes.disc), mono: true },
        { label: 'Decompressed', value: formatBytes(model.sizes.decoded), mono: true },
        { label: 'Ratio', value: `${((model.sizes.disc / model.sizes.decoded) * 100).toFixed(0)} %`, mono: true },
        { label: 'Frame records', value: formatBytes(model.stats.reduce((a, s) => a + s.bytes, 0)), mono: true },
        { label: 'Raw frames', value: `${formatBytes(n * W * H)} (${n} × 64000)`, mono: true, tone: 'muted' },
        { label: 'Empty records', value: String(model.stats.filter((s) => s.bytes === 0).length), mono: true },
      ] },
      { title: 'Content', rows: [
        { label: 'Crop box', value: model.cropBox ? `${model.cropBox.w} × ${model.cropBox.h} at ${model.cropBox.x},${model.cropBox.y}` : 'full screen', mono: true },
        { label: 'Motion box', value: model.motionBox ? `${model.motionBox.w} × ${model.motionBox.h} at ${model.motionBox.x},${model.motionBox.y}` : 'static', mono: true },
        { label: 'Indices', value: `${model.usedRange.count} used · ${model.usedRange.lo}–${model.usedRange.hi}`, mono: true },
      ] },
    ];
    if (shopLvl) {
      secs.push({ title: 'In the shop', rows: [
        { label: 'Item', value: purpose.title },
        { label: 'Price', value: shopLvl.price ? `£${formatInt(shopLvl.price)}` : '—', mono: true },
        shopLvl.description?.en ? { label: 'Shop text', value: h('span.an-quote', `“${shopLvl.description.en}”`) } : null,
        { label: 'Compare', value: 'All 4 levels side by side', href: ctx.routes.item('animations', purpose.cat.id) },
      ].filter(Boolean) });
    }
    secs.push({ title: 'Performance', collapsed: true, rows: [
      { label: 'Read + LZSS', value: `${model.timing.readMs.toFixed(1)} ms`, mono: true },
      { label: 'Decode all', value: `${model.timing.decodeMs.toFixed(1)} ms (${n} frames + analysis)`, mono: true },
      { label: 'Blit', value: perf.blits ? `${(perf.blitMs / perf.blits).toFixed(2)} ms avg · ${perf.maxBlitMs.toFixed(2)} max` : '—', mono: true },
    ] });
    ctx.setInspector(secs);
  }
  // shop facts from gamedata (prices, descriptions)
  if (purpose.group === 'shop' && !model.shop) {
    try {
      const gd = await ctx.gamedata();
      const c = gd?.shop?.categories?.find((x) => x.id === purpose.cat.id);
      model.shop = c?.levels?.find((l) => l.level === purpose.level) || null;
    } catch { /* optional */ }
  }
  if (ctx.disposed) return;
  inspector();
  const inspTimer = setInterval(() => { if (!st.playing) return; inspector(); }, 3000);
  cleanup.push(() => clearInterval(inspTimer));

  // ---------------- exports
  const exportName = (suffix) => `${base}${suffix}`;
  function exportFrame() { download(frameCanvas(model, st.frame, box()), `${exportName(`_f${String(st.frame).padStart(3, '0')}`)}.png`); }
  function exportSheet() {
    const b = box() || { x: 0, y: 0, w: W, h: H };
    const cols = Math.min(n, Math.max(1, Math.round(Math.sqrt((n * b.h) / b.w * 1.6))));
    const rows = Math.ceil(n / cols);
    const c = document.createElement('canvas');
    c.width = cols * b.w; c.height = rows * b.h;
    const g = c.getContext('2d');
    const tmp = document.createElement('canvas');
    for (let k = 0; k < n; k++) { frameCanvas(model, k, b, tmp); g.drawImage(tmp, (k % cols) * b.w, Math.floor(k / cols) * b.h); }
    download(c, `${exportName(`_sheet_${cols}x${rows}`)}.png`);
    ctx.toast(`Sprite sheet: ${n} frames, ${cols} × ${rows} cells of ${b.w}×${b.h}`, { kind: 'success' });
  }
  let recording = false;
  async function exportWebm() {
    if (recording) return;
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => window.MediaRecorder?.isTypeSupported?.(m));
    if (!mime) { ctx.toast('This browser cannot record WebM.', { kind: 'error' }); return; }
    recording = true;
    const b = box() || { x: 0, y: 0, w: W, h: H };
    const scale = b.w <= 320 ? 3 : 2;
    const c = document.createElement('canvas');
    c.width = b.w * scale; c.height = b.h * scale;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    const tmp = document.createElement('canvas');
    const stream = c.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8e6 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((res) => { rec.onstop = res; });
    rec.start();
    ctx.toast(`Recording ${n} frames at ${fps()} fps…`);
    const f = fps(), t0 = performance.now();
    for (let k = 0; k <= n; k++) {
      if (ctx.disposed) break;
      frameCanvas(model, Math.min(k, n - 1), b, tmp);
      g.drawImage(tmp, 0, 0, c.width, c.height);
      track.requestFrame?.();
      const wait = t0 + ((k + 1) * 1000) / f - performance.now();
      await new Promise((r) => setTimeout(r, Math.max(0, wait)));
    }
    rec.stop();
    await done;
    recording = false;
    if (ctx.disposed) return;
    download(new Blob(chunks, { type: 'video/webm' }), `${exportName(`_${f}fps`)}.webm`);
  }
  ctx.setActions([
    button({ icon: 'download', label: 'Frame', size: 'sm', variant: 'subtle', title: 'Export the current frame as PNG (E)', onClick: exportFrame }),
    button({ icon: 'grid', label: 'Sheet', size: 'sm', variant: 'subtle', title: 'Export every frame as one sprite-sheet PNG', onClick: exportSheet }),
    window.MediaRecorder ? button({ icon: 'film', label: 'WebM', size: 'sm', variant: 'subtle', title: 'Record one pass at the current rate as WebM video', onClick: exportWebm }) : null,
  ].filter(Boolean));

  // ---------------- keys
  const step = (d) => { if (st.playing) transport.pause(); show(((st.frame + d) % n + n) % n, { user: true }); };
  ctx.keys({
    Space: { fn: () => transport.toggle(), desc: 'Play / pause animation' },
    ',': { fn: () => step(-1), desc: 'Previous frame' },
    '.': { fn: () => step(1), desc: 'Next frame' },
    '<': { fn: () => step(-10), desc: 'Back 10 frames' },
    '>': { fn: () => step(10), desc: 'Forward 10 frames' },
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    'shift+ArrowLeft': () => step(-10),
    'shift+ArrowRight': () => step(10),
    Home: { fn: () => { transport.pause(); show(0, { user: true }); }, desc: 'First frame' },
    End: { fn: () => { transport.pause(); show(n - 1, { user: true }); }, desc: 'Last frame' },
    l: { fn: () => { st.loop = !st.loop; transport.setLoop(st.loop); setS('loop', st.loop); }, desc: 'Toggle loop' },
    d: { fn: () => setDelta(!st.delta), desc: 'Delta visualiser' },
    c: { fn: () => model.cropBox && setCrop(!st.crop), desc: 'Auto-crop' },
    f: { fn: () => fitMotion(), desc: 'Zoom to the moving region' },
    s: { fn: () => (triggers ? setGameSound(!st.gameSound) : false), desc: 'Play with game sound' },
    e: { fn: exportFrame, desc: 'Export frame PNG' },
  });

  // ---------------- go
  syncFpsLabel();
  show(st.frame);
  stage.el.focus({ preventScroll: true });
  // start playing right away (the asset was opened to be watched); keep sound opt-in
  const autoplay = S('autoplay', true);
  if (autoplay) requestAnimationFrame(() => { if (!ctx.disposed) { if (st.gameSound && triggers) setGameSound(true); else transport.play(); } });

  return () => {
    cancelAnimationFrame(raf);
    cleanup.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
    transport.dispose(); timeline.dispose(); pal?.dispose(); stage.dispose();
  };
}
