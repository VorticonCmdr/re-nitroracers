/**
 * WebAudio player for HMI songs (TEST.HMP / TEST.HMI) rendered with the OPL2-style FM synth.
 *
 * The song is pre-rendered (in small chunks, yielding to the event loop) by the pure DSP core
 * `FmRenderer` from ./fm-synth.js into one AudioBuffer at the OPL rate (49716 Hz); playback,
 * pause and seek are then just AudioBufferSourceNode start offsets.
 *
 *   const player = new MidiPlayer(audioCtx);
 *   await player.load(parseHmiSong(bytes), { melodic: parseBnk(m), drum: parseBnk(d) });
 *   player.onnotes = (active) => drawPianoRoll(active);   // [{channel, note, velocity, track, start, end}]
 *   player.play(); player.seek(12); player.pause();
 */
import { FmRenderer, OPL_RATE, renderSong } from './fm-synth.js';
import { songNotes, DEVICE_FM } from '../formats/hmp.js';
import { parseBnk } from '../formats/bnk.js';

export { renderSong, FmRenderer, OPL_RATE };

const nextTick = () => new Promise((r) => setTimeout(r, 0));

export class MidiPlayer {
  /**
   * @param {AudioContext | (() => AudioContext)} [audioCtx] context, or a getter called lazily on first play
   *   (lets callers honour the autoplay policy: nothing touches WebAudio until play()). Created if omitted.
   * @param {{ output?: AudioNode | (() => AudioNode) }} [opts] destination node (default: ctx.destination)
   */
  constructor(audioCtx, opts = {}) {
    this._ctxArg = audioCtx || null;
    this._ctx = typeof audioCtx === 'function' ? null : audioCtx || null;
    this._output = opts.output || null;
    this.buffer = null;
    this.source = null;
    this.gainNode = null;
    this._offset = 0;      // song position (s) when paused / at last start
    this._startedAt = 0;   // ctx.currentTime at last start
    this._playing = false;
    this._raf = 0;
    this._lastKey = '';
    this.notes = [];       // full note list for drawing a piano roll (seconds)
    this.song = null;
    this.stats = null;
    /** @type {(active: object[]) => void | null} called (per animation frame) when the set of sounding notes changes */
    this.onnotes = null;
    /** @type {() => void | null} */
    this.onended = null;
    /** @type {(fraction: number) => void | null} render progress during load() */
    this.onprogress = null;
  }

  /**
   * Render the song. banks = { melodic, drum } as parsed objects (bnk.js) or raw Uint8Arrays.
   * opts are passed to FmRenderer (device: 0xA002 = AdLib/OPL track set (default), null = all tracks;
   * gain, maxVoices, sampleRate, ...).
   */
  async load(song, banks, opts = {}) {
    if (!opts.keepPosition) this.stop();
    const gen = (this._gen = (this._gen || 0) + 1);
    const b = {
      melodic: banks.melodic instanceof Uint8Array ? parseBnk(banks.melodic) : banks.melodic,
      drum: banks.drum instanceof Uint8Array ? parseBnk(banks.drum) : banks.drum,
    };
    const device = opts.device === undefined ? DEVICE_FM : opts.device;
    this.song = song;
    this.notes = songNotes(song, { device });
    this._maxDur = this.notes.reduce((m, n) => Math.max(m, n.end - n.start), 0);
    const r = new FmRenderer(song, b, { ...opts, device });
    const samples = new Float32Array(r.length);
    const chunk = Math.round(r.sr / 2);
    let pos = 0;
    while (!r.done) {
      if (opts.signal?.aborted || gen !== this._gen) throw new DOMException('render superseded', 'AbortError');
      const part = r.render(chunk);
      samples.set(part, pos);
      pos += part.length;
      if (this.onprogress) this.onprogress(pos / r.length);
      await nextTick();
    }
    if (opts.signal?.aborted || gen !== this._gen) throw new DOMException('render superseded', 'AbortError');
    this.stats = { peak: r.peak, stolen: r.stolen, skipped: r.skipped, sampleRate: r.sr };
    // AudioBuffer can be constructed without a context (no autoplay-policy warning before a gesture).
    const buffer = typeof AudioBuffer === 'function'
      ? new AudioBuffer({ length: Math.max(1, samples.length), numberOfChannels: 1, sampleRate: r.sr })
      : this.ctx.createBuffer(1, Math.max(1, samples.length), r.sr);
    buffer.getChannelData(0).set(samples);
    // swap in the new render; with keepPosition a playing song continues seamlessly from the same spot
    const was = this._playing, at = this.currentTime;
    if (was) this._halt();
    this.buffer = buffer;
    this.samples = samples;
    this._offset = opts.keepPosition ? Math.min(at, buffer.duration) : 0;
    if (was && opts.keepPosition) this.play();
    return this;
  }

  /** The AudioContext (resolved lazily from the constructor argument). */
  get ctx() {
    if (!this._ctx) this._ctx = typeof this._ctxArg === 'function' ? this._ctxArg() : new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    return this._ctx;
  }

  get duration() { return this.buffer ? this.buffer.duration : 0; }
  get playing() { return this._playing; }
  get currentTime() {
    if (!this._playing || !this._ctx) return this._offset;
    return Math.min(this.duration, this._offset + (this.ctx.currentTime - this._startedAt));
  }

  /** Output volume 0..1+ */
  set volume(v) { this._volume = v; if (this.gainNode) this.gainNode.gain.value = v; }
  get volume() { return this._volume ?? 1; }

  play() {
    if (!this.buffer || this._playing) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (this._offset >= this.duration) this._offset = 0;
    if (!this.gainNode) {
      this.gainNode = this.ctx.createGain(); this.gainNode.gain.value = this.volume;
      const out = typeof this._output === 'function' ? this._output() : this._output;
      this.gainNode.connect(out || this.ctx.destination);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gainNode);
    src.onended = () => {
      if (this.source !== src) return;
      this._playing = false; this._offset = this.duration; this.source = null;
      this._emit(true);
      if (this.onended) this.onended();
    };
    this._startedAt = this.ctx.currentTime;
    src.start(0, this._offset);
    this.source = src;
    this._playing = true;
    this._loop();
  }

  pause() {
    if (!this._playing) return;
    this._offset = this.currentTime;
    this._halt();
  }

  stop() {
    if (this._playing) this._halt();
    this._offset = 0;
    this._emit(true);
  }

  seek(sec) {
    const was = this._playing;
    if (was) this._halt();
    this._offset = Math.max(0, Math.min(this.duration, sec));
    this._emit(true);
    if (was) this.play();
  }

  /** Notes sounding at time t (default: now), from the score (not the synth voice state). */
  activeNotes(t = this.currentTime) {
    const out = [];
    const ns = this.notes;
    let lo = 0, hi = ns.length;
    const from = t - this._maxDur;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ns[m].start < from) lo = m + 1; else hi = m; }
    for (let i = lo; i < ns.length && ns[i].start <= t; i++) if (ns[i].end > t) out.push(ns[i]);
    return out;
  }

  /** Active notes grouped per MIDI channel: Map<channel, note[]> */
  activeByChannel(t = this.currentTime) {
    const m = new Map();
    for (const n of this.activeNotes(t)) { if (!m.has(n.channel)) m.set(n.channel, []); m.get(n.channel).push(n); }
    return m;
  }

  _halt() {
    const s = this.source;
    this.source = null;
    this._playing = false;
    if (s) { s.onended = null; try { s.stop(); } catch { /* already stopped */ } s.disconnect(); }
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
  }

  /** Stop playback and drop the audio graph (call when the view goes away). */
  dispose() {
    this._gen = (this._gen || 0) + 1;
    this.stop();
    this.onnotes = this.onended = this.onprogress = null;
    if (this.gainNode) { try { this.gainNode.disconnect(); } catch { /* */ } this.gainNode = null; }
  }

  _emit(force) {
    if (!this.onnotes) return;
    const a = this.activeNotes();
    const key = a.map((n) => n.channel * 128 + n.note).join(',');
    if (force || key !== this._lastKey) { this._lastKey = key; this.onnotes(a); }
  }

  _loop() {
    if (!this._playing || typeof requestAnimationFrame !== 'function') return;
    this._emit(false);
    this._raf = requestAnimationFrame(() => this._loop());
  }
}
