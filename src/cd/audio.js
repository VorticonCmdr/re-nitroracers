// Red Book audio access over a byte source + cue track. Browser + Node, no deps.
// PCM layout: 2352-byte sectors = 588 stereo frames of 16-bit little-endian, 44100 Hz, L then R.
export const SAMPLE_RATE = 44100;
export const CHANNELS = 2;
export const BYTES_PER_FRAME = 4;
export const FRAMES_PER_SECTOR = 588;

const isLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** Byte range of an audio track inside the bin, plus frame/duration info. */
export function audioTrackRange(track) {
  if (!track.isAudio) throw new Error(`Track ${track.number} is not audio`);
  const frames = track.lengthSectors * FRAMES_PER_SECTOR;
  return { offset: track.offset, length: track.length, frames, duration: frames / SAMPLE_RATE, sampleRate: SAMPLE_RATE, channels: CHANNELS };
}

/** Convert raw LE bytes to an interleaved Int16Array (copies; handles odd alignment / BE hosts). */
export function bytesToInt16(bytes) {
  const n = bytes.length >> 1;
  if (isLE && bytes.byteOffset % 2 === 0) return new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + n * 2));
  const out = new Int16Array(n), dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true);
  return out;
}

/**
 * Read interleaved PCM frames [startFrame, startFrame+frameCount) of a track.
 * @returns {Promise<Int16Array>} interleaved L,R
 */
export async function readPCM(source, track, startFrame, frameCount) {
  const { offset, frames } = audioTrackRange(track);
  startFrame = Math.max(0, startFrame);
  frameCount = Math.max(0, Math.min(frameCount, frames - startFrame));
  return bytesToInt16(await source.read(offset + startFrame * BYTES_PER_FRAME, frameCount * BYTES_PER_FRAME));
}

/** Split interleaved Int16 PCM into two Float32Arrays (-1..1), ready for AudioBuffer.copyToChannel. */
export function pcmToFloat32Channels(int16) {
  const n = int16.length >> 1, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = int16[2 * i] / 32768; R[i] = int16[2 * i + 1] / 32768; }
  return [L, R];
}

/**
 * Async iterator of PCM chunks for streaming playback (e.g. schedule AudioBufferSourceNodes back to back).
 * Default chunk = 5 s (882 KB of reads).
 * @yields {{ startFrame:number, frames:number, pcm:Int16Array }}
 */
export async function* streamPCM(source, track, { startFrame = 0, chunkFrames = SAMPLE_RATE * 5 } = {}) {
  const { frames } = audioTrackRange(track);
  for (let f = startFrame; f < frames; f += chunkFrames) {
    const n = Math.min(chunkFrames, frames - f);
    yield { startFrame: f, frames: n, pcm: await readPCM(source, track, f, n) };
  }
}

/**
 * Convenience: decode a whole track (or part) into a WebAudio AudioBuffer. ~40 MB of reads for a 4-minute track.
 * @param {BaseAudioContext} ctx
 */
export async function readAudioBuffer(ctx, source, track, startFrame = 0, frameCount = Infinity) {
  const pcm = await readPCM(source, track, startFrame, frameCount);
  const [L, R] = pcmToFloat32Channels(pcm);
  const buf = ctx.createBuffer(2, L.length, SAMPLE_RATE);
  buf.copyToChannel(L, 0); buf.copyToChannel(R, 1);
  return buf;
}

/** Max |sample| (0..1) of interleaved PCM over [from, to) frames, both channels. */
function maxAbs(pcm, from = 0, to = pcm.length >> 1) {
  let m = 0;
  for (let i = from * 2, e = to * 2; i < e; i++) { const v = pcm[i] < 0 ? -pcm[i] : pcm[i]; if (v > m) m = v; }
  return m / 32768;
}

/** Exact peaks from PCM already in memory: max(|L|,|R|) per bucket, normalised 0..1. */
export function peaksFromPCM(pcm, points) {
  const n = pcm.length >> 1, out = new Float32Array(points);
  for (let p = 0; p < points; p++) out[p] = maxAbs(pcm, Math.floor((p * n) / points), Math.floor(((p + 1) * n) / points));
  return out;
}

/** Max |sample| and sum of squares of interleaved PCM over [from, to) frames. */
function stats(pcm, from, to) {
  let m = 0, s = 0;
  for (let i = from * 2, e = to * 2; i < e; i++) { const v = pcm[i]; s += v * v; const a = v < 0 ? -v : v; if (a > m) m = a; }
  return [m, s];
}

/**
 * Waveform envelope computed at runtime. Returns { peak, rms } Float32Arrays of length `points`
 * (both normalised 0..1, both channels pooled) plus the number of bytes read.
 *
 * mode 'sampled' (default): for each bucket read `probes` (default 4) short windows of `probeSectors`
 *   (default 1 sector = 588 frames = 13.3 ms = 2352 bytes) spread evenly across the bucket.
 *   1000 points x 4 probes = 9.4 MB read for any track length, in 4000 small requests (`concurrency` 8).
 *   Measured against exact on tracks 2/4/9/15 at 1000 points: rms envelope correlation 0.95-0.99,
 *   peak envelope 0.88-0.95 (1 probe/bucket would be only 0.52-0.81). Use `rms` for drawing; `peak`
 *   underestimates true peaks because transients between probes are missed.
 * mode 'exact': stream the whole track in `chunkSeconds` (default 10 s = 1.76 MB) reads, i.e. ~20 requests
 *   but 30-50 MB per track. On a local dev server this is usually FASTER than 'sampled' (few large
 *   requests beat thousands of tiny ones); prefer 'sampled' on slow/remote links.
 * If the probes would cover the whole bucket anyway, 'sampled' falls back to 'exact'.
 */
export async function computePeaks(source, track, {
  points = 1000, mode = 'sampled', probes = 4, probeSectors = 1, concurrency = 8, chunkSeconds = 10, onProgress,
} = {}) {
  const { frames } = audioTrackRange(track);
  const peak = new Float32Array(points), rms = new Float32Array(points);
  const per = frames / points;
  const probeFrames = probeSectors * FRAMES_PER_SECTOR;
  let bytesRead = 0;
  if (mode === 'exact' || probes * probeFrames >= per) {
    const sq = new Float64Array(points), cnt = new Float64Array(points);
    let done = 0;
    for await (const { startFrame, frames: n, pcm } of streamPCM(source, track, { chunkFrames: Math.round(SAMPLE_RATE * chunkSeconds) })) {
      bytesRead += n * BYTES_PER_FRAME;
      for (let p = Math.floor(startFrame / per); p < points && p * per < startFrame + n; p++) {
        const a = Math.max(Math.floor(p * per), startFrame) - startFrame, b = Math.min(Math.floor((p + 1) * per), startFrame + n) - startFrame;
        if (b <= a) continue;
        const [m, s] = stats(pcm, a, b);
        if (m > peak[p]) peak[p] = m;
        sq[p] += s; cnt[p] += (b - a) * 2;
      }
      onProgress?.((done += n) / frames);
    }
    for (let p = 0; p < points; p++) { peak[p] /= 32768; rms[p] = cnt[p] ? Math.sqrt(sq[p] / cnt[p]) / 32768 : 0; }
    return { peak, rms, bytesRead, mode: 'exact' };
  }
  const jobs = points * probes;
  const sq = new Float64Array(points);
  let next = 0, finished = 0;
  async function worker() {
    while (next < jobs) {
      const j = next++, p = Math.floor(j / probes), k = j % probes;
      const centre = Math.floor((p + (k + 0.5) / probes) * per);
      const start = Math.max(0, Math.min(frames - probeFrames, centre - (probeFrames >> 1)));
      const pcm = await readPCM(source, track, start, probeFrames);
      bytesRead += pcm.length * 2;
      const [m, s] = stats(pcm, 0, pcm.length >> 1);
      if (m > peak[p]) peak[p] = m;
      sq[p] += s;
      onProgress?.(++finished / jobs);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs) }, worker));
  for (let p = 0; p < points; p++) { peak[p] /= 32768; rms[p] = Math.sqrt(sq[p] / (probes * probeFrames * 2)) / 32768; }
  return { peak, rms, bytesRead, mode: 'sampled' };
}

/** RMS and peak (0..1) of interleaved PCM. */
export function levels(pcm) {
  let sum = 0, peak = 0;
  for (let i = 0; i < pcm.length; i++) { const v = pcm[i]; sum += v * v; const a = v < 0 ? -v : v; if (a > peak) peak = a; }
  return { rms: Math.sqrt(sum / (pcm.length || 1)) / 32768, peak: peak / 32768 };
}

/**
 * Find leading/trailing digital silence of a track by scanning sectors from each end (reads only the
 * silent part plus one sector). NITRO tracks 2-16 end with ~4 s of digital silence (gap before the next
 * track, since the cue has no INDEX 00) and start with 0.02-0.14 s.
 * @returns {Promise<{ leadFrames:number, trailFrames:number }>}
 */
export async function findSilence(source, track, { threshold = 2, maxScanSectors = 750 } = {}) {
  const { frames } = audioTrackRange(track);
  const thr = threshold / 32768;
  const chunk = 75 * FRAMES_PER_SECTOR; // 1 s
  let lead = 0;
  scanLead: for (let f = 0; f < Math.min(frames, maxScanSectors * FRAMES_PER_SECTOR); f += chunk) {
    const pcm = await readPCM(source, track, f, chunk);
    for (let i = 0; i < pcm.length >> 1; i++) {
      if (Math.max(Math.abs(pcm[2 * i]), Math.abs(pcm[2 * i + 1])) / 32768 > thr) { lead = f + i; break scanLead; }
    }
    lead = f + (pcm.length >> 1);
  }
  let trail = 0;
  scanTrail: for (let e = frames; e > Math.max(0, frames - maxScanSectors * FRAMES_PER_SECTOR); e -= chunk) {
    const s = Math.max(0, e - chunk);
    const pcm = await readPCM(source, track, s, e - s);
    for (let i = (pcm.length >> 1) - 1; i >= 0; i--) {
      if (Math.max(Math.abs(pcm[2 * i]), Math.abs(pcm[2 * i + 1])) / 32768 > thr) { trail = frames - (s + i + 1); break scanTrail; }
    }
    trail = frames - s;
  }
  return { leadFrames: lead, trailFrames: trail };
}
