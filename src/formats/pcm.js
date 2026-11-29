/**
 * Nitro Racers (1997) raw PCM sound effects: SFX/*.RAW, MENU.RAW, TEST.RAW.
 *
 * Format (see docs/findings/audio.md):
 *   headerless, unsigned 8-bit, mono, no loop points stored in the file.
 *   Silence is 0x80 (SFX) or 0x7F (MENU.RAW / TEST.RAW: slight DC offset).
 *   Sample rate is not stored; the shipped files are 11025 Hz (see audio.md for evidence).
 *
 * Dependency-free; works in Node and browsers. Uint8Array in, plain objects out.
 */

export const DEFAULT_SAMPLE_RATE = 11025;

/**
 * Decode a raw 8-bit unsigned PCM buffer.
 * @param {Uint8Array} bytes
 * @param {{sampleRate?: number, channels?: number, loopThreshold?: number}} [opts]
 * @returns {{sampleRate:number, channels:number, length:number, duration:number,
 *            samples:Float32Array, loopable:boolean, loopScore:number, dcOffset:number,
 *            peak:number, rms:number}}
 *   samples: interleaved if channels > 1, range [-1, 1) with (b - 128) / 128.
 *   length: frames (samples per channel). peak/rms are computed after removing the DC offset
 *   (dcOffset, in the same float units) so MENU.RAW's 0x7F idle level does not count as signal.
 */
export function parseRawPcm(bytes, opts = {}) {
  const sampleRate = opts.sampleRate || DEFAULT_SAMPLE_RATE;
  const channels = opts.channels || 1;
  const n = bytes.length - (bytes.length % channels);
  const samples = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = (bytes[i] - 128) / 128;
    samples[i] = v;
    sum += v;
  }
  const dcOffset = n ? sum / n : 0;
  let peak = 0, sq = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i] - dcOffset;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    sq += v * v;
  }
  const rms = n ? Math.sqrt(sq / n) : 0;
  const length = n / channels;
  const loopScore = loopContinuity(samples, channels, rms);
  return {
    sampleRate,
    channels,
    length,
    duration: length / sampleRate,
    samples,
    loopable: loopScore < (opts.loopThreshold ?? 0.6) && rms > 0.01,
    loopScore,
    dcOffset,
    peak,
    rms,
  };
}

/**
 * Heuristic loop seam score: compares the energy of the jump across the wrap point
 * (and the level of the first/last 10 ms) with the typical sample-to-sample step of the
 * whole signal. ~0..1 = seamless and loud at both ends (loop material), >> 1 = a click,
 * and one-shot sounds (fade to silence at the end, attack at the start) score high
 * because the head/tail level mismatch is penalised.
 */
export function loopContinuity(samples, channels = 1, rms = 0) {
  const len = Math.floor(samples.length / channels);
  if (len < 64) return Infinity;
  let step = 0;
  for (let i = 1; i < len; i++) {
    const d = samples[i * channels] - samples[(i - 1) * channels];
    step += d * d;
  }
  step = Math.sqrt(step / (len - 1)) || 1e-9;
  const seam = Math.abs(samples[0] - samples[(len - 1) * channels]) / step;
  const w = Math.min(110, len >> 3);
  const lvl = (from) => {
    let s = 0;
    for (let i = 0; i < w; i++) { const v = samples[(from + i) * channels]; s += v * v; }
    return Math.sqrt(s / w);
  };
  const head = lvl(0), tail = lvl(len - w);
  const ref = Math.max(rms, 1e-6);
  // ends that are silent relative to the body mean "one-shot", not loop
  const quiet = Math.max(0, 0.35 - Math.min(head, tail) / ref) * 4;
  const mismatch = Math.abs(head - tail) / ref;
  return seam * 0.5 + mismatch + quiet;
}

/**
 * Min/max pairs for waveform drawing (channel 0 / mono only).
 * @param {Float32Array} samples
 * @param {number} buckets
 * @param {number} [channels=1]
 * @returns {Float32Array} length 2*buckets: [min0, max0, min1, max1, ...]
 */
export function computePeaks(samples, buckets, channels = 1) {
  const out = new Float32Array(buckets * 2);
  const len = Math.floor(samples.length / channels);
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor((b * len) / buckets);
    const e = Math.max(s + 1, Math.floor(((b + 1) * len) / buckets));
    let mn = 1, mx = -1;
    for (let i = s; i < e && i < len; i++) {
      const v = samples[i * channels];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (mn > mx) mn = mx = 0;
    out[b * 2] = mn;
    out[b * 2 + 1] = mx;
  }
  return out;
}

/**
 * Wrap a parsed PCM object in a WebAudio AudioBuffer (browser only).
 * The buffer keeps the file's native rate; WebAudio resamples on playback.
 * DC offset is removed. Use `source.loop = true` for sounds whose meta says loop.
 */
export function toAudioBuffer(audioCtx, pcm) {
  const { channels, length, sampleRate, samples, dcOffset = 0 } = pcm;
  const buf = audioCtx.createBuffer(channels, Math.max(1, length), sampleRate);
  for (let c = 0; c < channels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < length; i++) ch[i] = samples[i * channels + c] - dcOffset;
  }
  return buf;
}

/** Encode a parsed PCM object (or Float32 mono samples) as a 16-bit WAV, for Node-side verification. */
export function toWav(pcm) {
  const { channels, length, sampleRate, samples } = pcm;
  const dataLen = length * channels * 2;
  const out = new Uint8Array(44 + dataLen);
  const dv = new DataView(out.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + dataLen, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * channels * 2, true);
  dv.setUint16(32, channels * 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, dataLen, true);
  for (let i = 0; i < length * channels; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    dv.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return out;
}
