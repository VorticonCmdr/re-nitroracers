// CD audio track viewer: big runtime waveform, transport bound to the global soundtrack player,
// and the track's Red Book facts (MSF, LBA, offsets). Audio is streamed by ctx.audio.music.
import { defineViewer } from '../registry.js';

export default defineViewer({
  id: 'cdtrack',
  title: 'CD audio',
  match: (a) => (a.source === 'cdda' ? 100 : 0),
  render(container, asset, ctx) {
    const { h, icon, createWaveform, formatTime, formatBytes, formatInt, button } = ctx.ui;
    const m = ctx.audio.music;
    const t = asset.track;
    const isCur = () => m.state.get().track?.number === t.number;
    const playBtn = h('button.cd-play', { type: 'button', 'aria-label': 'Play', on: { click: () => (isCur() ? m.toggle() : m.play(t.number)) } }, icon('play', 22));
    const time = h('span.cd-time.mono');
    const progress = h('span.cd-progress.dim');
    const peaks = m.trackPeaks(t.number); // same peaks (and cache entry) as the player bar: no second probe pass
    const waveHost = h('div.cd-wave');
    const wave = createWaveform(waveHost, {
      peaks, duration: t.durationSec, height: 180,
      onSeek: (sec) => (isCur() ? m.seek(sec) : m.play(t.number, sec)),
    });
    const offP = peaks.on('progress', () => { wave.redraw(); progress.textContent = peaks.progress < 1 ? `computing waveform ${Math.round(peaks.progress * 100)}%` : ''; });
    progress.textContent = peaks.progress < 1 ? 'computing waveform…' : '';
    const n = String(t.number).padStart(2, '0');
    const fact = (k, v) => h('div.cd-fact', h('div.cd-fact-k', k), h('div.cd-fact-v.mono', v));
    const prevNext = (d) => {
      const list = m.tracks; const i = list.findIndex((x) => x.number === t.number);
      const nx = list[(i + d + list.length) % list.length];
      return ctx.routes.asset(`@audio/${String(nx.number).padStart(2, '0')}`);
    };
    container.append(h('div.cd',
      h('div.cd-head',
        h('div.cd-num', n),
        h('div.cd-titles',
          h('div.cd-eyebrow', `Track ${t.number} of ${ctx.data.tracks.length} · Red Book audio`),
          h('h2.cd-title', asset.title),
          h('div.cd-credits', t.credits ? `Written by ${t.credits}` : 'Nitro Racers soundtrack')),
        h('div.spacer'),
        h('div.cd-nav', h('a.btn.btn-ghost.btn-sm', { href: prevNext(-1) }, icon('chevronLeft', 14), 'Prev track'), h('a.btn.btn-ghost.btn-sm', { href: prevNext(1) }, 'Next track', icon('chevronRight', 14)))),
      h('div.cd-player', playBtn, h('div.cd-wave-col', waveHost, h('div.cd-under', time, progress, h('span.dim', 'click to seek · Shift-drag to mark a region')))),
      h('div.cd-facts',
        fact('Duration', formatTime(t.durationSec)), fact('Start (MSF)', t.startMSF), fact('Length (MSF)', t.lengthMSF),
        fact('Start LBA', formatInt(t.startLba)), fact('Sectors', formatInt(t.lengthSectors)), fact('Bytes', formatBytes(t.length)),
        fact('Bin offset', `0x${t.offset.toString(16).toUpperCase()}`), fact('Format', '44.1 kHz · 16-bit · stereo')),
      h('p.cd-note.dim', 'Streamed straight from NITRO.bin: the player issues HTTP Range requests for a few seconds of PCM at a time, and the waveform is sampled at runtime from 1-sector probes spread across the track.')));
    const sync = (s) => {
      const cur = s.track?.number === t.number;
      const pos = cur ? s.position : 0;
      wave.setPosition(pos);
      time.textContent = `${formatTime(pos)} / ${formatTime(t.durationSec)}`;
      playBtn.replaceChildren(icon(cur && s.playing ? 'pause' : 'play', 22));
      playBtn.setAttribute('aria-label', cur && s.playing ? 'Pause' : 'Play');
      playBtn.classList.toggle('on', cur && s.playing);
    };
    const off = m.state.subscribe(sync);
    sync(m.state.get());
    ctx.keys({ Space: { fn: () => (isCur() ? m.toggle() : m.play(t.number)), desc: 'Play / pause this track' } });
    void button;
    return () => { off(); offP(); wave.dispose(); };
  },
});
