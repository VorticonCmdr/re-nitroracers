// Global audio service: one AudioContext, a master volume, the persistent CD soundtrack player
// (streams Red Book PCM straight from the bin with HTTP Range reads — never downloads whole tracks),
// runtime waveform peaks, and an exclusive-playback "claim" so viewers can coordinate.
import { readPCM, pcmToFloat32Channels, SAMPLE_RATE, FRAMES_PER_SECTOR, BYTES_PER_FRAME } from '../cd/audio.js';
import { createStore, createEmitter } from './store.js';

const LOOKAHEAD = 6;          // seconds of audio scheduled ahead of the playhead
const FIRST_CHUNK = 0.75;     // seconds; small first read for a fast start
const CHUNK = 3;              // seconds per subsequent Range read (≈ 529 KB)

export function createAudioService({ disc, settings }) {
  let ctx = null, master = null, musicGain = null, fxBus = null;
  const em = createEmitter();

  function context() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      master = ctx.createGain(); master.connect(ctx.destination);
      musicGain = ctx.createGain(); musicGain.connect(master);
      fxBus = ctx.createGain(); fxBus.connect(master);
      applyVolume();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function applyVolume() {
    if (!master) return;
    const v = settings.get('audio.volume', 0.8), muted = settings.get('audio.muted', false);
    master.gain.setTargetAtTime(muted ? 0 : v * v, ctx.currentTime, 0.015);
  }
  settings.subscribe('audio.volume', applyVolume);
  settings.subscribe('audio.muted', applyVolume);

  // ---------- CD music ----------
  const tracks = disc.audioTracks.filter((t) => t.lengthSectors > 0);
  const state = createStore({
    track: null,              // cue track object (number, title, durationSec…)
    playing: false, loading: false, position: 0, duration: 0,
    repeat: settings.get('music.repeat', 'all'), // 'off' | 'all' | 'one'
    error: null,
  });
  let session = null; // { id, track, frameAtStart, ctxStart, nextFrame, nodes:Set, ended }
  let sid = 0, ticker = 0;

  const frames = (t) => t.lengthSectors * FRAMES_PER_SECTOR;
  const position = () => {
    const s = session;
    if (!s) return state.get().position;
    if (!ctx) return s.frameAtStart / SAMPLE_RATE;
    return Math.min(frames(s.track), s.frameAtStart + Math.max(0, ctx.currentTime - s.ctxStart) * SAMPLE_RATE) / SAMPLE_RATE;
  };

  function stopSession() {
    if (!session) return;
    for (const n of session.nodes) { try { n.onended = null; n.stop(); n.disconnect(); } catch { /* */ } }
    session.nodes.clear();
    session = null;
    clearInterval(ticker); ticker = 0;
  }

  async function pump(s) {
    if (s.pumping || s !== session) return;
    s.pumping = true;
    try {
      const total = frames(s.track);
      while (s === session && s.nextFrame < total) {
        const ahead = (s.frameAtStart + (s.nextFrame - s.frameAtStart)) / SAMPLE_RATE - position();
        if (ahead > LOOKAHEAD) break;
        const len = Math.min(Math.round((s.nextFrame === s.firstFrame ? FIRST_CHUNK : CHUNK) * SAMPLE_RATE), total - s.nextFrame);
        const start = s.nextFrame;
        s.nextFrame += len;
        const pcm = await readPCM(disc.rawSource, s.track, start, len);
        if (s !== session) return;
        const [L, R] = pcmToFloat32Channels(pcm);
        const buf = ctx.createBuffer(2, L.length, SAMPLE_RATE);
        buf.copyToChannel(L, 0); buf.copyToChannel(R, 1);
        const node = ctx.createBufferSource();
        node.buffer = buf; node.connect(musicGain);
        let when = s.ctxStart + (start - s.frameAtStart) / SAMPLE_RATE;
        if (when < ctx.currentTime) {
          // network stalled: re-anchor the clock so playback continues gaplessly from here
          s.ctxStart += ctx.currentTime + 0.05 - when; when = ctx.currentTime + 0.05;
        }
        node.start(when);
        s.nodes.add(node);
        const last = s.nextFrame >= total;
        node.onended = () => { s.nodes.delete(node); if (last && s === session) onTrackEnded(); };
        if (state.get().loading) state.set({ loading: false });
      }
    } catch (e) {
      if (s === session) { console.error(e); state.set({ error: e.message, loading: false, playing: false }); stopSession(); em.emit('error', e); }
    } finally { s.pumping = false; }
  }

  function onTrackEnded() {
    const { repeat, track } = state.get();
    if (repeat === 'one') return play(track.number, 0);
    const i = tracks.findIndex((t) => t.number === track.number);
    if (i < tracks.length - 1) return play(tracks[i + 1].number, 0);
    if (repeat === 'all') return play(tracks[0].number, 0);
    stopSession(); state.set({ playing: false, position: 0 });
  }

  /** Play CD track `number` (2..17) from `at` seconds. */
  function play(number = state.get().track?.number ?? tracks[0]?.number, at = 0) {
    const track = tracks.find((t) => t.number === Number(number));
    if (!track) return;
    context();
    stopSession();
    releaseClaims('music');
    const startFrame = Math.max(0, Math.min(frames(track) - 1, Math.floor(at * SAMPLE_RATE)));
    const s = session = { id: ++sid, track, firstFrame: startFrame, frameAtStart: startFrame, nextFrame: startFrame, ctxStart: ctx.currentTime + 0.12, nodes: new Set() };
    state.set({ track, playing: true, loading: true, duration: track.durationSec, position: at, error: null });
    ticker = setInterval(() => { if (s === session) { pump(s); state.set({ position: position() }); } }, 200);
    pump(s);
    updateMediaSession();
  }
  function pause() {
    if (!session) return;
    const pos = position();
    stopSession();
    state.set({ playing: false, loading: false, position: pos });
  }
  function toggle() { if (state.get().playing) pause(); else play(state.get().track?.number, state.get().position); }
  function seek(sec) {
    const { track, playing } = state.get();
    if (!track) return;
    if (playing) play(track.number, sec); else state.set({ position: Math.max(0, Math.min(sec, track.durationSec)) });
  }
  function step(dir) {
    if (!tracks.length) return; // a folder has no CD audio
    const { track } = state.get();
    if (dir < 0 && track && position() > 3) return seek(0);
    const i = track ? tracks.findIndex((t) => t.number === track.number) : -1;
    const next = tracks[(i + dir + tracks.length) % tracks.length];
    if (state.get().playing || !track) play(next.number, 0); else state.set({ track: next, position: 0, duration: next.durationSec });
  }
  function setRepeat(mode) { settings.set('music.repeat', mode); state.set({ repeat: mode }); }

  function updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const t = state.get().track;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t?.title || `Track ${t?.number}`, artist: t?.credits || 'Nitro Racers OST', album: 'Nitro Racers (1997) — CD audio' });
      navigator.mediaSession.setActionHandler('play', () => toggle());
      navigator.mediaSession.setActionHandler('pause', () => pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
    } catch { /* */ }
  }

  // ---------- runtime waveform peaks ----------
  const peakCache = new Map();
  /**
   * Progressive peaks for a CD track: returns { peak, rms, done:Uint8Array, points, progress, on(fn) }.
   * Buckets are filled in bit-reversed order so the whole envelope sharpens at once.
   * Each bucket reads `probes` single sectors (2352 bytes) — ~2.8 MB per track at 600 points.
   */
  function trackPeaks(number, { points = 600, probes = 2, concurrency = 4 } = {}) {
    const key = `${number}:${points}`;
    if (peakCache.has(key)) return peakCache.get(key);
    const track = disc.audioTracks.find((t) => t.number === Number(number));
    if (!track) return null;
    const out = { points, peak: new Float32Array(points), rms: new Float32Array(points), done: new Uint8Array(points), progress: 0, ...createEmitter() };
    peakCache.set(key, out);
    const total = frames(track), per = total / points;
    const bits = Math.ceil(Math.log2(points));
    const order = [];
    for (let i = 0; i < 1 << bits; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); if (r < points) order.push(r); }
    let next = 0, finished = 0, lastEmit = 0;
    async function worker() {
      while (next < order.length) {
        const p = order[next++];
        let m = 0, sq = 0, n = 0;
        for (let k = 0; k < probes; k++) {
          const centre = Math.floor((p + (k + 0.5) / probes) * per);
          const start = Math.max(0, Math.min(total - FRAMES_PER_SECTOR, centre - (FRAMES_PER_SECTOR >> 1)));
          const pcm = await readPCM(disc.rawSource, track, start, FRAMES_PER_SECTOR);
          for (let i = 0; i < pcm.length; i++) { const v = pcm[i]; sq += v * v; const a = v < 0 ? -v : v; if (a > m) m = a; }
          n += pcm.length;
        }
        out.peak[p] = m / 32768; out.rms[p] = Math.sqrt(sq / (n || 1)) / 32768; out.done[p] = 1;
        out.progress = ++finished / points;
        const now = performance.now();
        if (now - lastEmit > 120 || finished === points) { lastEmit = now; out.emit('progress', out); }
      }
    }
    Promise.all(Array.from({ length: concurrency }, worker)).catch((e) => { console.error(e); peakCache.delete(key); out.emit('error', e); });
    return out;
  }

  // ---------- exclusive playback claims (viewers) ----------
  const claims = new Map(); // id -> { stop, pauseMusic }
  let musicPausedBy = null;
  /**
   * claim({ id, stop, pauseMusic = false }) -> release()
   * Registers a viewer's playback. Any other active claim is stopped (its `stop` is called) so
   * two viewers never play over each other. With pauseMusic the CD player pauses and resumes
   * automatically when the claim is released.
   */
  function claim({ id = Math.random().toString(36), stop = () => {}, pauseMusic = false } = {}) {
    releaseClaims(id);
    claims.set(id, { stop, pauseMusic });
    if (pauseMusic && state.get().playing) { pause(); musicPausedBy = id; }
    return () => {
      if (!claims.has(id)) return;
      claims.delete(id);
      if (musicPausedBy === id) { musicPausedBy = null; toggle(); }
    };
  }
  function releaseClaims(except) {
    for (const [id, c] of [...claims]) {
      if (id === except) continue;
      claims.delete(id);
      try { c.stop(); } catch (e) { console.error(e); }
      if (musicPausedBy === id) musicPausedBy = null;
    }
  }

  /** Play a short AudioBuffer through the fx bus (one-shot helper). Returns { stop, node, ended:Promise }. */
  function playBuffer(buffer, { loop = false, rate = 1, id = 'oneshot', pauseMusic = false, when = 0, offset = 0 } = {}) {
    const c = context();
    const node = c.createBufferSource();
    node.buffer = buffer; node.loop = loop; node.playbackRate.value = rate;
    node.connect(fxBus);
    let release;
    const ended = new Promise((res) => { node.onended = () => { release?.(); res(); }; });
    const stop = () => { try { node.stop(); } catch { /* */ } };
    release = claim({ id, stop, pauseMusic });
    node.start(c.currentTime + when, offset);
    return { node, stop, ended, startedAt: c.currentTime + when };
  }

  /**
   * Non-exclusive one-shot: mixes `buffer` into the fx bus WITHOUT claiming (other viewers' playback and
   * the CD music keep going). For soundboards that layer sounds and frame-triggered SFX inside an
   * animation that holds its own claim. Returns { node, stop, ended, startedAt }.
   */
  function mix(buffer, { rate = 1, gain = 1, when = 0, offset = 0, loop = false } = {}) {
    const c = context();
    const node = c.createBufferSource();
    node.buffer = buffer; node.loop = loop; node.playbackRate.value = rate;
    let out = fxBus, g = null;
    if (gain !== 1) { g = c.createGain(); g.gain.value = gain; g.connect(fxBus); out = g; }
    node.connect(out);
    const ended = new Promise((res) => { node.onended = () => { try { node.disconnect(); g?.disconnect(); } catch { /* */ } res(); }; });
    node.start(c.currentTime + when, offset);
    return { node, stop: () => { try { node.stop(); } catch { /* */ } }, ended, startedAt: c.currentTime + when };
  }

  return {
    /** The shared AudioContext (created/resumed lazily; call from a user gesture the first time). */
    context,
    /** Destination for viewer audio (respects master volume): connect your nodes to `audio.output`. */
    get output() { context(); return fxBus; },
    claim, playBuffer, mix,
    music: { tracks, state, play, pause, toggle, seek, step, setRepeat, position, trackPeaks },
    on: em.on,
  };
}

export const PCM_BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_FRAME;
