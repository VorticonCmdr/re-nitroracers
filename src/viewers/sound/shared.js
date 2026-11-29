// Shared helpers for the sound plug-in: SFX loading/caching, a low-latency voice pool on the shared
// AudioContext, WAV export, STFT + colour map for spectrograms, category styling, game-usage lookups.
// Everything is decoded at runtime from the CD through ctx.data.
import { parseRawPcm, computePeaks } from '../../formats/pcm.js';
import { sfxMeta, SFX_SETS } from '../../formats/sfx-meta.js';

export { sfxMeta, SFX_SETS };

// ------------------------------------------------------------------ taxonomy
export const CATEGORY = {
  countdown: { label: 'Countdown', color: 'var(--yellow)' },
  collision: { label: 'Collision', color: 'var(--red)' },
  surface: { label: 'Surface', color: 'var(--cyan)' },
  pickup: { label: 'Pick-up', color: 'var(--green)' },
  pit: { label: 'Pit stop', color: 'var(--violet)' },
  result: { label: 'Result', color: 'var(--accent)' },
  ui: { label: 'Interface', color: 'var(--fg-1)' },
  engine: { label: 'Engine', color: 'var(--accent-hi)' },
  'shop-tyres': { label: 'Tyres', color: 'var(--cyan)' },
  'shop-brakes': { label: 'Brakes', color: 'var(--red)' },
  'shop-mechanic': { label: 'Mechanic', color: 'var(--yellow)' },
  'shop-pitcrew': { label: 'Pit crew', color: 'var(--violet)' },
  unknown: { label: 'Other', color: 'var(--fg-2)' },
};
export const categoryInfo = (c) => CATEGORY[c] || CATEGORY.unknown;

export const SET_ORDER = ['menu', 'race', 'shop', 'setup', 'unused'];
export const SET_TITLE = { menu: 'Menu', race: 'Race', shop: 'Shop', setup: 'Setup utility', unused: 'Not used by the game' };

/** Every .RAW sound on the disc (SFX/*.RAW + MENU.RAW + TEST.RAW), skipping CD-only extras. */
export function sfxAssets(ctx) {
  return ctx.data.assets.filter((a) => a.source === 'iso' && a.ext === 'RAW' && !a.cdOnly);
}

export const isSfx = (a) => a?.source === 'iso' && a.ext === 'RAW' && !a.cdOnly;

// ------------------------------------------------------------------ decoding
/** FNV-1a 32-bit hash of bytes (duplicate detection). */
export function fnv1a(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/**
 * Decoded sound (memoised for the session): { asset, bytes, meta, pcm, peaks: {peak, rms}, hash, clipped, levels }.
 * `pcm` is parsed at the game's rate (sfx-meta); other rates only change playback/duration.
 */
export function loadSfx(ctx, asset) {
  return ctx.cache(`sound:sfx:${asset.id}`, async () => {
    const { bytes } = await ctx.data.readAsset(asset);
    const meta = sfxMeta(asset.name);
    const pcm = parseRawPcm(bytes, { sampleRate: meta.rate });
    let clipped = 0, zc = 0, prev = 0;
    const used = new Uint8Array(256);
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      used[b] = 1;
      if (b === 0 || b === 255) clipped++;
      const v = pcm.samples[i] - pcm.dcOffset;
      if ((v >= 0) !== (prev >= 0)) zc++;
      prev = v;
    }
    let levels = 0; for (let i = 0; i < 256; i++) levels += used[i];
    return { asset, bytes, meta, pcm, hash: fnv1a(bytes), clipped, zeroCrossings: zc, levels, peaksCache: new Map() };
  });
}

/** Peak/RMS envelope (0..1, DC removed) with `n` buckets, cached on the sound. */
export function soundPeaks(snd, n) {
  if (snd.peaksCache.has(n)) return snd.peaksCache.get(n);
  const { samples, dcOffset } = snd.pcm;
  const len = samples.length;
  const peak = new Float32Array(n), rms = new Float32Array(n);
  for (let b = 0; b < n; b++) {
    const s = Math.floor((b * len) / n), e = Math.max(s + 1, Math.floor(((b + 1) * len) / n));
    let m = 0, sq = 0, c = 0;
    for (let i = s; i < e && i < len; i++) { const v = samples[i] - dcOffset; const a = v < 0 ? -v : v; if (a > m) m = a; sq += v * v; c++; }
    peak[b] = m; rms[b] = c ? Math.sqrt(sq / c) : 0;
  }
  const out = { peak, rms };
  snd.peaksCache.set(n, out);
  return out;
}

export { computePeaks };

/** AudioBuffer of the sound at `rate` (constructed without a context: no autoplay warning). Cached per rate. */
export function soundBuffer(snd, rate = snd.meta.rate) {
  snd.buffers ||= new Map();
  if (snd.buffers.has(rate)) return snd.buffers.get(rate);
  const { samples, dcOffset, length } = snd.pcm;
  const buf = new AudioBuffer({ length: Math.max(1, length), numberOfChannels: 1, sampleRate: rate });
  const ch = buf.getChannelData(0);
  for (let i = 0; i < length; i++) ch[i] = samples[i] - dcOffset;
  snd.buffers.set(rate, buf);
  return buf;
}

/** Run async jobs with bounded concurrency; `fn(item, i)`. Stops early when `signal` aborts. */
export async function pool(items, limit, fn, signal) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal?.aborted) {
      const i = next++;
      try { await fn(items[i], i); } catch (e) { if (e?.name !== 'AbortError') console.warn('[sound]', e); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// ------------------------------------------------------------------ playback
/**
 * A pool of overlapping one-shot voices on the shared AudioContext (like the game's SOS mixer: retriggering
 * a sound starts another voice). Registers a claim with ctx.audio while anything sounds, so other viewers /
 * the CD player stop us (and we stop them) per the contract. `stopAll()` on dispose.
 */
export function createVoicePool(ctx, id = 'sound') {
  const voices = new Set();
  let release = null;
  const stopAll = () => {
    for (const v of [...voices]) { try { v.node.onended = null; v.node.stop(); v.node.disconnect(); } catch { /* */ } voices.delete(v); v.onended?.(); }
  };
  function play(buffer, { rate = 1, loop = false, loopStart = 0, loopEnd = 0, offset = 0, gain = 1, onended, tag } = {}) {
    const ac = ctx.audio.context();
    const node = ac.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = rate;
    if (loop) { node.loop = true; if (loopEnd > loopStart) { node.loopStart = loopStart; node.loopEnd = loopEnd; } }
    let out = ctx.audio.output;
    let g = null;
    if (gain !== 1) { g = ac.createGain(); g.gain.value = gain; g.connect(out); out = g; }
    node.connect(out);
    if (!release) release = ctx.audio.claim({ id, stop: () => { release = null; stopAll(); } });
    const when = ac.currentTime;
    const v = { node, startedAt: when, offset, rate, buffer, loop, loopStart, loopEnd, onended, tag };
    voices.add(v);
    node.onended = () => {
      voices.delete(v);
      try { node.disconnect(); g?.disconnect(); } catch { /* */ }
      v.onended?.();
      if (!voices.size && release) { const r = release; release = null; r(); }
    };
    node.start(when, offset);
    v.stop = () => { try { node.stop(); } catch { /* */ } };
    /** Current position in buffer seconds. */
    v.position = () => {
      let p = offset + (ac.currentTime - when) * node.playbackRate.value;
      if (loop) {
        const ls = loopEnd > loopStart ? loopStart : 0, le = loopEnd > loopStart ? loopEnd : buffer.duration;
        if (p > le) p = ls + ((p - ls) % (le - ls));
      }
      return Math.min(p, buffer.duration);
    };
    return v;
  }
  return {
    play, stopAll, voices,
    get playing() { return voices.size > 0; },
    dispose() { stopAll(); if (release) { const r = release; release = null; r(); } },
  };
}

// ------------------------------------------------------------------ export
/** 8-bit unsigned mono WAV wrapping the original bytes losslessly at `rate`. */
export function wav8(bytes, rate) {
  const n = bytes.length;
  const out = new Uint8Array(44 + n + (n & 1));
  const dv = new DataView(out.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n + (n & 1), true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true);
  str(36, 'data'); dv.setUint32(40, n, true);
  out.set(bytes, 44);
  return out;
}

/** 16-bit PCM WAV from float samples. */
export function wav16(samples, rate) {
  const n = samples.length;
  const out = new Uint8Array(44 + n * 2);
  const dv = new DataView(out.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), true);
  return out;
}

// ------------------------------------------------------------------ DSP
/** In-place iterative radix-2 FFT on (re, im) of power-of-two length. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/**
 * Short-time Fourier transform (Hann window). Returns { frames, bins, hop, size, db: Float32Array(frames*bins) }
 * with magnitudes in dBFS (a full-scale sine ≈ 0 dB).
 */
export function stft(samples, { size = 512, hop = size / 4, dc = 0 } = {}) {
  const bins = size / 2 + 1;
  const frames = Math.max(1, Math.ceil(samples.length / hop));
  const db = new Float32Array(frames * bins);
  const win = new Float32Array(size);
  let wsum = 0;
  for (let i = 0; i < size; i++) { win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size); wsum += win[i]; }
  const scale = 2 / wsum;
  const re = new Float32Array(size), im = new Float32Array(size);
  for (let f = 0; f < frames; f++) {
    const start = Math.round(f * hop - size / 2);
    for (let i = 0; i < size; i++) {
      const k = start + i;
      re[i] = k >= 0 && k < samples.length ? (samples[k] - dc) * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    const o = f * bins;
    for (let b = 0; b < bins; b++) {
      const m = Math.hypot(re[b], im[b]) * scale;
      db[o + b] = 20 * Math.log10(m + 1e-9);
    }
  }
  return { frames, bins, hop, size, db };
}

/** 256-entry RGB lookup table approximating matplotlib "magma" (perceptually uniform, dark → bright). */
export const MAGMA = (() => {
  const stops = [
    [0, 0, 0, 4], [0.13, 28, 16, 68], [0.25, 79, 18, 123], [0.38, 129, 37, 129], [0.5, 181, 54, 122],
    [0.63, 229, 80, 100], [0.75, 251, 135, 97], [0.88, 254, 194, 135], [1, 252, 253, 191],
  ];
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0; while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, r0, g0, b0] = stops[k], [t1, r1, g1, b1] = stops[k + 1];
    const u = (t - t0) / (t1 - t0);
    lut[i * 3] = r0 + (r1 - r0) * u; lut[i * 3 + 1] = g0 + (g1 - g0) * u; lut[i * 3 + 2] = b0 + (b1 - b0) * u;
  }
  return lut;
})();

export const dbfs = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
export const fmtDb = (v) => (Number.isFinite(v) ? `${(Math.abs(v) < 0.05 ? 0 : v).toFixed(1).replace('-', '−')} dBFS` : '−∞ dBFS');
export const fmtHz = (hz) => (hz >= 1000 ? `${String(+(hz / 1000).toFixed(hz >= 10000 ? 1 : 2))} kHz` : `${Math.round(hz)} Hz`);
export const fmtSec = (s) => (s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`);
export const fmtRate = (r) => `${String(r).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} Hz`;

/** Resolve a CSS colour expression (e.g. 'var(--cyan)') to a concrete colour string. */
export function cssColor(expr, el = document.documentElement) {
  const m = /^var\((--[\w-]+)\)$/.exec(expr);
  if (!m) return expr;
  return getComputedStyle(el).getPropertyValue(m[1]).trim() || '#888';
}

export { animLinks } from './links.js';

/** gamedata.json sfx[] entry for a path, or null. */
export async function gameSfx(ctx, asset) {
  const g = await ctx.gamedata();
  return g?.sfx?.find((s) => s.file.toUpperCase() === asset.path.toUpperCase()) || null;
}

/** Trigger explanation for a few sounds whose call sites are documented in audio.md. */
export function triggerNotes(name) {
  const n = name.toUpperCase();
  const T = {
    'LIGHT1.RAW': 'Countdown routine 0x2668d: step 1 plays slot 3 and step 4 plays slot 4 — both slots hold LIGHT1 (red light beep, played twice).',
    'LIGHT2.RAW': 'Countdown routine 0x2668d: step 7 plays slot 5 (green light / go).',
    'NITRO.RAW': 'Played where the per-car nitro counter (+0xEF) is decremented, i.e. when nitro is fired.',
    'DRILL.RAW': 'Played repeatedly by the in-race pit-stop routine.',
    'PICKUPM.RAW': 'Money pick-up (blue). Byte-identical to PICKUPN — the game loads the same sound into two slots.',
    'PICKUPN.RAW': 'Nitro pick-up (red). Byte-identical to PICKUPM — the game loads the same sound into two slots.',
    'WARNING.RAW': 'Played three times in the race-end / lap logic.',
    'TEST.RAW': 'Not used by NITRO.EXE: the HMI setup utility SSETP.EXE plays it as its “DigitalTest” sample (SSETP.INI).',
    'MENU.RAW': 'Root-level file referenced by no shipped program. Its silence sits at 0x7F instead of 0x80 (a DC offset).',
  };
  if (T[n]) return T[n];
  const pos = /^POS([1-8])\.RAW$/.exec(n);
  if (pos) return `POS1–POS8 are loaded into consecutive race slots 19–26; POS${pos[1]} is the sting for finishing ${['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][pos[1] - 1]}.`;
  return null;
}

// ------------------------------------------------------------------ GM names (for MIDI / banks)
export const GM_PROGRAMS = ['Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano', 'Electric Piano 1', 'Electric Piano 2', 'Harpsichord', 'Clavinet', 'Celesta', 'Glockenspiel', 'Music Box', 'Vibraphone', 'Marimba', 'Xylophone', 'Tubular Bells', 'Dulcimer', 'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ', 'Reed Organ', 'Accordion', 'Harmonica', 'Tango Accordion', 'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)', 'Electric Guitar (jazz)', 'Electric Guitar (clean)', 'Electric Guitar (muted)', 'Overdriven Guitar', 'Distortion Guitar', 'Guitar Harmonics', 'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)', 'Fretless Bass', 'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2', 'Violin', 'Viola', 'Cello', 'Contrabass', 'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani', 'String Ensemble 1', 'String Ensemble 2', 'Synth Strings 1', 'Synth Strings 2', 'Choir Aahs', 'Voice Oohs', 'Synth Voice', 'Orchestra Hit', 'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet', 'French Horn', 'Brass Section', 'Synth Brass 1', 'Synth Brass 2', 'Soprano Sax', 'Alto Sax', 'Tenor Sax', 'Baritone Sax', 'Oboe', 'English Horn', 'Bassoon', 'Clarinet', 'Piccolo', 'Flute', 'Recorder', 'Pan Flute', 'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina', 'Lead 1 (square)', 'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)', 'Lead 5 (charang)', 'Lead 6 (voice)', 'Lead 7 (fifths)', 'Lead 8 (bass + lead)', 'Pad 1 (new age)', 'Pad 2 (warm)', 'Pad 3 (polysynth)', 'Pad 4 (choir)', 'Pad 5 (bowed)', 'Pad 6 (metallic)', 'Pad 7 (halo)', 'Pad 8 (sweep)', 'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)', 'FX 5 (brightness)', 'FX 6 (goblins)', 'FX 7 (echoes)', 'FX 8 (sci-fi)', 'Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba', 'Bagpipe', 'Fiddle', 'Shanai', 'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock', 'Taiko Drum', 'Melodic Tom', 'Synth Drum', 'Reverse Cymbal', 'Guitar Fret Noise', 'Breath Noise', 'Seashore', 'Bird Tweet', 'Telephone Ring', 'Helicopter', 'Applause', 'Gunshot'];
export const GM_DRUMS = { 35: 'Acoustic Bass Drum', 36: 'Bass Drum 1', 37: 'Side Stick', 38: 'Acoustic Snare', 39: 'Hand Clap', 40: 'Electric Snare', 41: 'Low Floor Tom', 42: 'Closed Hi-hat', 43: 'High Floor Tom', 44: 'Pedal Hi-hat', 45: 'Low Tom', 46: 'Open Hi-hat', 47: 'Low-Mid Tom', 48: 'Hi-Mid Tom', 49: 'Crash Cymbal 1', 50: 'High Tom', 51: 'Ride Cymbal 1', 52: 'Chinese Cymbal', 53: 'Ride Bell', 54: 'Tambourine', 55: 'Splash Cymbal', 56: 'Cowbell', 57: 'Crash Cymbal 2', 58: 'Vibraslap', 59: 'Ride Cymbal 2', 60: 'Hi Bongo', 61: 'Low Bongo', 62: 'Mute Hi Conga', 63: 'Open Hi Conga', 64: 'Low Conga', 65: 'High Timbale', 66: 'Low Timbale', 67: 'High Agogo', 68: 'Low Agogo', 69: 'Cabasa', 70: 'Maracas', 71: 'Short Whistle', 72: 'Long Whistle', 73: 'Short Guiro', 74: 'Long Guiro', 75: 'Claves', 76: 'Hi Wood Block', 77: 'Low Wood Block', 78: 'Mute Cuica', 79: 'Open Cuica', 80: 'Mute Triangle', 81: 'Open Triangle' };
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (n) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
export const isBlackKey = (n) => [1, 3, 6, 8, 10].includes(n % 12);

// ------------------------------------------------------------------ song / bank loading (shared by song + bank viewers)
export function loadSong(ctx, path) {
  return ctx.cache(`sound:song:${path}`, async () => {
    const { parseHmiSong } = await import('../../formats/hmp.js');
    const a = ctx.data.get(path);
    if (!a) return null;
    return parseHmiSong((await ctx.data.readAsset(a)).bytes);
  });
}

export function loadBanks(ctx) {
  return ctx.cache('sound:banks', async () => {
    const { parseBnk } = await import('../../formats/bnk.js');
    const read = async (n) => { const a = ctx.data.get(n); if (!a) throw new Error(`${n} not found on the disc`); return parseBnk((await ctx.data.readAsset(a)).bytes); };
    const [melodic, drum] = await Promise.all([read('MELODIC.BNK'), read('DRUM.BNK')]);
    return { melodic, drum };
  });
}

/** Which programs / drum keys TEST.HMI uses (FM arrangement), with note counts and channels. */
export function bankUsage(ctx) {
  return ctx.cache('sound:bank-usage', async () => {
    const song = await loadSong(ctx, 'TEST.HMI') || await loadSong(ctx, 'TEST.HMP');
    const programs = new Map(), drums = new Map();
    if (!song) return { programs, drums };
    for (const t of song.tracks) {
      if (t.devices?.length && !t.devices.includes(0xa002)) continue;
      let prog = 0;
      for (const e of t.events) {
        if (e.type === 'program') prog = e.program;
        if (e.type !== 'noteOn') continue;
        const map = e.channel === 9 ? drums : programs;
        const key = e.channel === 9 ? e.note : prog;
        const u = map.get(key) || { notes: 0, channels: new Set(), tracks: new Set() };
        u.notes++; u.channels.add(e.channel); u.tracks.add(t.name || `track ${t.index}`);
        map.set(key, u);
      }
    }
    return { programs, drums };
  });
}
