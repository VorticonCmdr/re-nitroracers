// SFX detail view: big waveform + spectrogram sharing one time axis, rate / pitch / loop controls,
// level statistics, where the game uses the sound, related shop animations, lossless WAV export.
import {
  loadSfx, soundPeaks, soundBuffer, createVoicePool, wav8, dbfs, fmtDb, fmtSec, fmtRate, categoryInfo,
  SET_TITLE, SFX_SETS, gameSfx, animLinks, triggerNotes, sfxAssets,
} from './shared.js';
import { createSpectrogram, magmaLegend } from './spectrogram.js';

export async function renderSfx(container, asset, ctx) {
  const { h, icon, button, createWaveform, createSegmented, download, formatInt, formatBytes } = ctx.ui;
  const snd = await loadSfx(ctx, asset);
  if (ctx.disposed) return;
  const gs = await gameSfx(ctx, asset);
  if (ctx.disposed) return;
  const { meta, pcm, bytes } = snd;
  const ci = categoryInfo(meta.category);
  const voices = createVoicePool(ctx, 'sound.sfx');

  // ---------------------------------------------------------------- state
  const st = {
    rate: meta.rate,
    customRate: ctx.settings.get('sound.sfx.customRate', 16000),
    semis: 0,
    loop: false,
    region: null,
    position: 0,   // seconds at the current rate
    voice: null,
  };
  const dur = () => pcm.length / st.rate;
  const speed = () => Math.pow(2, st.semis / 12);

  // ---------------------------------------------------------------- header / transport
  const playBtn = h('button.snd-play', { type: 'button', 'aria-label': 'Play', attrs: { 'data-tip': 'Play / pause', 'data-kbd': 'Space' }, on: { click: () => toggle() } }, icon('play', 22));
  const timeEl = h('span.snd-time.mono');
  const loopBtn = button({ icon: 'loop', label: 'Loop', size: 'sm', pressed: false, title: 'Loop the sound, or the Shift-dragged region', kbd: 'L', onClick: () => setLoop(!st.loop) });
  const exportBtn = button({ icon: 'download', label: 'WAV', size: 'sm', variant: 'subtle', title: 'Export as WAV (lossless 8-bit, at the selected rate) — generated in the browser', onClick: exportWav });
  const clearRegionBtn = button({ icon: 'x', label: 'Clear region', size: 'sm', title: 'Clear the loop region', kbd: 'Esc', onClick: () => setRegion(null) });
  clearRegionBtn.hidden = true;

  const otherRate = meta.rate === 22050 ? 11025 : 22050;
  const rateSeg = createSegmented({
    ariaLabel: 'Sample rate',
    items: [
      { value: String(meta.rate), label: `${fmtRate(meta.rate)}`, title: 'The rate the game plays this sound at' },
      { value: String(otherRate), label: `${fmtRate(otherRate)}` },
      { value: 'custom', label: 'Custom' },
    ],
    value: String(meta.rate),
    onChange: (v) => { customInput.hidden = v !== 'custom'; setRate(v === 'custom' ? st.customRate : Number(v)); if (v === 'custom') customInput.focus(); },
  });
  rateSeg.el.querySelector('.seg-item')?.append(h('span.snd-game-dot', { attrs: { 'aria-label': '(game rate)' } }));
  const customInput = h('input.snd-num.mono', {
    type: 'number', min: 2000, max: 96000, step: 25, value: st.customRate, hidden: true, 'aria-label': 'Custom sample rate (Hz)',
    on: { change: () => { const v = Math.max(2000, Math.min(96000, Number(customInput.value) || 11025)); customInput.value = v; st.customRate = v; ctx.settings.set('sound.sfx.customRate', v); setRate(v); } },
  });
  const pitch = h('input.snd-range', { type: 'range', min: -24, max: 24, step: 1, value: 0, 'aria-label': 'Pitch / speed (semitones)', on: { input: () => setSemis(Number(pitch.value)), dblclick: () => setSemis(0) } });
  const pitchOut = h('span.snd-range-out.mono');

  const eyebrow = [SET_TITLE[meta.set] + (meta.set === 'unused' || meta.set === 'setup' ? '' : ' set'), meta.slot != null ? `slot ${meta.slot}` : null, ci.label].filter(Boolean).join(' · ');
  const hero = h('div.snd-hero',
    playBtn,
    h('div.snd-titles',
      h('div.snd-eyebrow', h('span.snd-cat-dot', { style: { background: ci.color } }), eyebrow),
      h('h2.snd-title', meta.label.replace(/ \(unused\)$/, ''),
        meta.set === 'unused' ? h('span.snd-flag.snd-flag-warn', { attrs: { 'data-tip': 'On the disc but never referenced by NITRO.EXE' } }, 'Unused by the game') : null,
        meta.set === 'setup' ? h('span.snd-flag', 'Setup utility') : null),
      h('div.snd-sub.mono', `${asset.path} · ${formatInt(bytes.length)} samples · 8-bit unsigned mono`)),
    h('div.spacer'),
    h('div.snd-hero-actions', loopBtn, exportBtn));

  const controls = h('div.snd-controls',
    h('div.snd-ctl', h('span.snd-ctl-k', 'Sample rate'), rateSeg.el, customInput),
    h('div.snd-ctl', h('span.snd-ctl-k', 'Pitch / speed'), pitch, pitchOut,
      button({ icon: 'x', size: 'sm', title: 'Reset pitch', onClick: () => setSemis(0) })));

  // ---------------------------------------------------------------- waveform + spectrogram
  const waveHost = h('div.snd-wave');
  const wave = createWaveform(waveHost, {
    peaks: soundPeaks(snd, 1600), duration: dur(), height: 150,
    onSeek: (t) => seek(t), onRegion: (r) => setRegion(r),
  });
  const ruler = h('div.snd-ruler.mono');
  const scaleSeg = createSegmented({
    ariaLabel: 'Frequency scale', value: ctx.settings.get('sound.spg.scale', 'log'),
    items: [{ value: 'log', label: 'Log' }, { value: 'linear', label: 'Linear' }],
    onChange: (v) => { ctx.settings.set('sound.spg.scale', v); spg.setScale(v); },
  });
  const sizeSeg = createSegmented({
    ariaLabel: 'FFT size', value: String(ctx.settings.get('sound.spg.size', 512)),
    items: [256, 512, 1024, 2048].map((n) => ({ value: String(n), label: String(n), title: `${n}-point FFT (Hann window)` })),
    onChange: (v) => { ctx.settings.set('sound.spg.size', Number(v)); spg.setSize(Number(v)); legendRange(); },
  });
  const spgHost = h('div.snd-spg');
  const spg = createSpectrogram(spgHost, {
    samples: pcm.samples, dc: pcm.dcOffset, rate: st.rate, size: Number(sizeSeg.value), scale: scaleSeg.value, height: 260,
    onSeek: (t) => { seek(t); }, onRegion: (r) => setRegion(r), onRegionPreview: (r) => wave.setRegion(r),
  });
  const legendLabels = h('span.spg-legend-labels.mono');
  const legendRange = () => { legendLabels.textContent = `${spg.top - spg.range} … ${spg.top} dB`; };
  legendRange();

  const panelWave = h('div.snd-panel',
    h('div.snd-panel-head', h('span.snd-panel-title', 'Waveform'), h('span.dim.snd-hint', 'click to seek · Shift-drag to set a loop region · ←/→ nudge'), h('div.spacer'), clearRegionBtn, timeEl),
    waveHost, ruler,
    h('div.snd-panel-head.snd-spg-head', h('span.snd-panel-title', 'Spectrogram'),
      h('span.spg-legend', magmaLegend(96, 8), legendLabels),
      h('div.spacer'), h('span.snd-ctl-k', 'Frequency'), scaleSeg.el, h('span.snd-ctl-k', 'FFT'), sizeSeg.el),
    spgHost);

  // ---------------------------------------------------------------- stats
  const peakDb = dbfs(pcm.peak), rmsDb = dbfs(pcm.rms);
  const dcLsb = pcm.dcOffset * 128;
  const fact = (k, v, tip, tone) => h('div.snd-fact', { attrs: { 'data-tip': tip || null } }, h('div.snd-fact-k', k), h('div.snd-fact-v.mono', { class: tone ? `tone-${tone}` : '' }, v));
  const durFact = h('div.snd-fact-v.mono');
  const facts = h('div.snd-facts',
    h('div.snd-fact', h('div.snd-fact-k', 'Duration'), durFact),
    fact('Samples', formatInt(pcm.length), 'Headerless: every byte is one sample'),
    fact('Peak', fmtDb(peakDb), `Largest excursion after removing the DC offset (${pcm.peak.toFixed(3)} of full scale)`),
    fact('RMS', fmtDb(rmsDb), 'Average level over the whole file'),
    fact('Crest factor', `${(peakDb - rmsDb).toFixed(1)} dB`, 'Peak-to-RMS ratio: high = punchy/transient, low = dense/compressed'),
    fact('DC offset', `${dcLsb >= 0 ? '+' : ''}${dcLsb.toFixed(2)} LSB`, 'Mean sample value relative to 0x80 (silence). MENU.RAW / TEST.RAW idle at 0x7F', Math.abs(dcLsb) > 0.5 ? 'warn' : null),
    fact('Clipped', `${formatInt(snd.clipped)} (${((snd.clipped / pcm.length) * 100).toFixed(2)}%)`, 'Samples at 0x00 or 0xFF (the 8-bit rails)', snd.clipped / pcm.length > 0.001 ? 'warn' : null),
    fact('Levels used', `${snd.levels} / 256`, 'Distinct 8-bit values that occur'),
    fact('Zero crossings', formatInt(snd.zeroCrossings)),
    fact('Loop seam', `${pcm.loopScore.toFixed(2)}${pcm.loopable ? ' · loopable' : ''}`, 'Heuristic discontinuity at the wrap point (< 0.6 = seamless). The game never loops a sample'));

  // ---------------------------------------------------------------- game usage
  const rateEvidence = meta.set === 'shop'
    ? 'Every shop-animation call site passes 22 050 Hz (0x5622) to the play function 0x2f81f — trigger table 0x21f39 and level table 0x1a96d.'
    : meta.set === 'menu' || meta.set === 'race'
      ? 'All menu and race call sites pass 11 025 Hz (0x2B11) to the play function 0x2f81f; there is no computed rate (no runtime pitch-shifting).'
      : meta.set === 'setup'
        ? 'Rate in the setup tool is not known; 11 025 Hz is assumed (the SOS default for raw samples).'
        : meta.rate === 22050
          ? 'Never played by the game. Shown at 22 050 Hz like its shop-set sibling; the raw loader default would be 11 025 Hz.'
          : 'Never played by the game. 11 025 Hz is the raw loader\'s default (0x2B11) and matches its spectrum.';
  const anims = animLinks(gs?.label || meta.description, ctx, asset.name);
  const trig = triggerNotes(asset.name);
  const dupHost = h('div.snd-dups');
  const usage = h('div.snd-panel.snd-usage',
    h('div.snd-panel-head', h('span.snd-panel-title', 'In the game'), h('span.snd-conf', { class: `conf-${meta.confidence}`, attrs: { 'data-tip': { high: 'Usage verified in NITRO.EXE', medium: 'Name + EXE context', low: 'File name / analysis only' }[meta.confidence] } }, `${meta.confidence} confidence`)),
    h('dl.snd-kv',
      h('dt', 'Sound set'), h('dd', meta.set === 'unused' ? h('span.tone-warn', 'None — not referenced by NITRO.EXE') : SFX_SETS[meta.set] || SET_TITLE[meta.set]),
      meta.slot != null ? [h('dt', 'Slot'), h('dd.mono', `${meta.slot}${asset.name === 'LIGHT1.RAW' ? ' and 4 (loaded twice)' : ''} · argument of play(slot, rate)`)] : null,
      h('dt', 'Trigger'), h('dd', gs?.label && gs.label !== 'unused by NITRO.EXE' ? capital(gs.label.replace(/^(race|shop|menu|menu\/shop|pit stop): /, '')) : meta.description),
      trig ? [h('dt', 'Call site'), h('dd', trig)] : null,
      h('dt', 'Played at'), h('dd', h('span.mono', fmtRate(meta.rate)), h('span.dim', ` — ${rateEvidence}`)),
      h('dt', 'Looping'), h('dd', 'Never: the loader zero-fills the SOS sample struct (no loop points); repeating sounds are re-triggered.'),
      anims.length ? [h('dt', 'Animations'), h('dd.snd-anims', anims.map((a) => h('a.snd-chip', { href: ctx.routes.asset(a.path) }, icon('film', 12), h('span', a.path.replace('ANIMS/', '')), a.onStart ? h('span.dim', ' on select') : a.frames.length ? h('span.dim', ` frame${a.frames.length > 1 ? 's' : ''} ${[...new Set(a.frames)].join(', ')}`) : null)))] : null,
      h('dt', 'Duplicates'), h('dd', dupHost)),
    h('p.snd-note.dim', 'Sources: sound-bank tables at NITRO.EXE 0x55670 and the play call sites, see ', h('a.link', { href: ctx.docs.route('findings/audio.md') }, 'findings/audio.md'), '.'));
  dupHost.textContent = 'checking…';
  findDuplicates();

  const page = h('div.snd', hero, controls, panelWave, facts, usage);
  container.append(page);

  // ---------------------------------------------------------------- inspector
  ctx.setInspector([{ title: 'Sound', rows: [
    { label: 'Label', value: meta.label },
    { label: 'Set', value: SET_TITLE[meta.set], tone: meta.set === 'unused' ? 'warn' : null },
    { label: 'Slot', value: meta.slot ?? '—', mono: true },
    { label: 'Category', value: ci.label },
    { label: 'Game rate', value: fmtRate(meta.rate), mono: true },
    { label: 'Duration', value: fmtSec(pcm.length / meta.rate), mono: true },
    { label: 'Format', value: 'u8 mono PCM, no header' },
    { label: 'Peak / RMS', value: `${fmtDb(peakDb).replace(' dBFS', '')} / ${fmtDb(rmsDb)}`, mono: true },
    { label: 'Confidence', value: meta.confidence },
  ] }]);

  // ---------------------------------------------------------------- behaviour
  function syncStatic() {
    const d = dur();
    durFact.textContent = `${fmtSec(d)} @ ${fmtRate(st.rate)}`;
    const s = speed();
    pitchOut.textContent = `${st.semis > 0 ? '+' : ''}${st.semis} st · ×${s.toFixed(2)}`;
    pitch.value = st.semis;
    // ruler: ~8 ticks
    const step = niceStep(d / 8);
    const ticks = [];
    for (let t = 0; t <= d + 1e-9; t += step) ticks.push(h('span', { style: { left: `${(t / d) * 100}%` } }, t >= 1 || step >= 1 ? `${+t.toFixed(2)} s` : `${Math.round(t * 1000)} ms`));
    ruler.replaceChildren(...ticks);
  }
  function syncTime() {
    timeEl.textContent = `${st.position.toFixed(2)} / ${dur().toFixed(2)} s`;
    wave.setPosition(st.position);
    spg.setPosition(st.position);
  }
  function syncPlay() {
    const on = !!st.voice;
    playBtn.replaceChildren(icon(on ? 'pause' : 'play', 22));
    playBtn.classList.toggle('on', on);
    playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
  }

  let raf = 0;
  function frame() {
    raf = 0;
    if (!st.voice) return;
    st.position = st.voice.position();
    syncTime();
    raf = requestAnimationFrame(frame);
  }
  function start(at = st.position) {
    ctx.audio.context();
    stopVoice();
    const buf = soundBuffer(snd, st.rate);
    const d = buf.duration;
    const r = st.region;
    if (at >= d - 1e-3) at = r && st.loop ? r.start : 0;
    if (st.loop && r && (at < r.start || at > r.end)) at = r.start;
    const v = voices.play(buf, {
      rate: speed(), offset: at,
      loop: st.loop, loopStart: st.loop && r ? r.start : 0, loopEnd: st.loop && r ? r.end : 0,
      onended: () => { if (st.voice === v) { st.voice = null; st.position = v.position() >= d - 0.02 ? 0 : st.position; syncPlay(); syncTime(); } },
    });
    st.voice = v;
    syncPlay();
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stopVoice() { const v = st.voice; st.voice = null; if (v) { v.onended = null; v.stop(); } }
  function pause() { if (st.voice) { st.position = st.voice.position(); stopVoice(); syncPlay(); syncTime(); } }
  function toggle() { if (st.voice) pause(); else start(); }
  function seek(t) {
    st.position = Math.max(0, Math.min(dur(), t));
    if (st.voice) start(st.position); else syncTime();
  }
  function setRate(r) {
    const frac = st.position / dur();
    const oldDur = dur();
    st.rate = r;
    const k = dur() / oldDur;
    if (st.region) st.region = { start: st.region.start * k, end: st.region.end * k };
    st.position = frac * dur();
    wave.setDuration(dur()); wave.setRegion(st.region);
    spg.setRate(r); spg.setRegion(st.region);
    syncStatic(); syncTime();
    if (st.voice) start(st.position);
  }
  function setSemis(n) {
    st.semis = n;
    syncStatic();
    if (st.voice) start(st.voice.position());
  }
  function setLoop(on) {
    st.loop = on;
    loopBtn.setPressed(on);
    if (st.voice) start(st.voice.position());
  }
  function setRegion(r) {
    st.region = r && r.end - r.start > 0.005 ? r : null;
    wave.setRegion(st.region); spg.setRegion(st.region);
    clearRegionBtn.hidden = !st.region;
    if (st.region && !st.loop) { st.loop = true; loopBtn.setPressed(true); }
    if (st.voice) start(st.region ? st.region.start : st.voice.position());
  }
  function exportWav() {
    const name = `${asset.base}_${st.rate}Hz.wav`;
    download(new Blob([wav8(bytes, st.rate)], { type: 'audio/wav' }), name);
    ctx.toast(`Exported ${name} (${formatBytes(bytes.length + 44)}, original 8-bit samples)`, { timeout: 2500 });
  }
  async function findDuplicates() {
    const same = sfxAssets(ctx).filter((a) => a.id !== asset.id && a.size === asset.size);
    const dups = [];
    for (const a of same) {
      try { const o = await loadSfx(ctx, a); if (o.hash === snd.hash) dups.push(a); } catch { /* */ }
    }
    if (ctx.disposed) return;
    dupHost.replaceChildren(dups.length
      ? h('span', 'Byte-identical to ', dups.map((a, i) => [i ? ', ' : '', h('a.link', { href: ctx.routes.asset(a, { in: 'sounds' }) }, a.path)]))
      : h('span.dim', 'None — no other sound has the same bytes.'));
  }

  syncStatic(); syncTime(); syncPlay();
  ctx.keys({
    Space: { fn: () => toggle(), desc: 'Play / pause' },
    l: { fn: () => setLoop(!st.loop), desc: 'Toggle loop' },
    Home: { fn: () => seek(0), desc: 'Back to start' },
    Escape: { fn: () => {
      if (document.querySelector('.popover, .modal')) return false;
      if (st.region) { setRegion(null); return undefined; }
      return false; // shell: back to the list the user came from
    }, desc: 'Clear region / back to list' },
  });

  return () => {
    cancelAnimationFrame(raf);
    stopVoice();
    voices.dispose();
    wave.dispose(); spg.dispose();
  };
}

function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
