// Shop SFX for animations: decode SFX/*.RAW from the disc, play them through ctx.audio at the game's rate.
import { parseRawPcm, toAudioBuffer } from '../../formats/pcm.js';
import { sfxMeta } from '../../formats/sfx-meta.js';

/** Decoded AudioBuffer for SFX/<name>.RAW at the rate the game uses (22050 Hz for the shop set). */
export function loadSfx(name, ctx) {
  const file = `SFX/${name}.RAW`;
  return ctx.cache(`anim:sfx:${file}`, async () => {
    const asset = ctx.data.get(file);
    if (!asset) throw new Error(`${file} is not on this disc`);
    const { bytes } = await ctx.data.readAsset(asset);
    const meta = sfxMeta(file);
    const pcm = parseRawPcm(bytes, { sampleRate: meta.rate });
    return { asset, meta, pcm, buffer: toAudioBuffer(ctx.audio.context(), pcm) };
  });
}

/**
 * A small voice manager: one voice per sound name (re-triggering a sample restarts it, like the
 * game's SOS slots), all routed into ctx.audio.output. Claims the shared audio while active.
 */
export function createSfxPlayer(ctx, { id = 'animation-sfx', pauseMusic = true } = {}) {
  const voices = new Map(); // name -> AudioBufferSourceNode
  let release = null;
  let onStopped = null;
  function ensureClaim() {
    if (release) return;
    release = ctx.audio.claim({ id, pauseMusic: api.pauseMusic, stop: () => { release = null; stopAll(); onStopped?.(); } });
  }
  function stopAll() {
    for (const n of voices.values()) { try { n.onended = null; n.stop(); n.disconnect(); } catch { /* */ } }
    voices.clear();
  }
  const api = {
    pauseMusic,
    /** Called when another viewer takes the audio (our claim was stopped). */
    set onStopped(fn) { onStopped = fn; },
    /** Start playing `name` now (decoded on first use; call preload() to be sample-accurate from the start). */
    async play(name) {
      ensureClaim();
      const s = await loadSfx(name, ctx);
      if (!release || ctx.disposed) return;
      const ac = ctx.audio.context();
      voices.get(name)?.stop?.();
      const node = ac.createBufferSource();
      node.buffer = s.buffer;
      node.connect(ctx.audio.output);
      node.onended = () => { if (voices.get(name) === node) voices.delete(name); node.disconnect(); };
      voices.set(name, node);
      node.start();
      api.onPlay?.(name);
    },
    /** Decode ahead of time so the first trigger is on time. */
    preload(names) { return Promise.all(names.map((n) => loadSfx(n, ctx).catch(() => null))); },
    stopAll,
    /** Stop voices and give the audio back (CD music resumes if we paused it). */
    release() { stopAll(); const r = release; release = null; r?.(); },
    get active() { return !!release; },
  };
  return api;
}

/** One-shot audition of a sound (chips). Returns stop(). */
export async function audition(name, ctx) {
  const s = await loadSfx(name, ctx);
  const h = ctx.audio.playBuffer(s.buffer, { id: `animation-audition` });
  return h;
}
