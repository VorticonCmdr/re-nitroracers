// Persistent bottom music player for the CD soundtrack.
import { h, formatTime } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { button, popover, spinner, toast } from '../ui/controls.js';
import { createWaveform } from '../ui/waveform.js';
import { routes } from './router.js';

export function mountPlayer(host, app) {
  const { audio, settings } = app;
  const m = audio.music;
  const playBtn = button({ icon: 'play', title: 'Play / pause CD music', kbd: 'M', cls: 'pl-play', variant: 'solid', onClick: () => m.toggle() });
  const prevBtn = button({ icon: 'prev', title: 'Previous track', kbd: ',', size: 'sm', onClick: () => m.step(-1) });
  const nextBtn = button({ icon: 'next', title: 'Next track', kbd: '.', size: 'sm', onClick: () => m.step(1) });
  const num = h('span.pl-num.mono');
  const titleA = h('a.pl-title', { href: '#/' });
  const credit = h('span.pl-credit');
  const status = h('span.pl-status');
  const time = h('span.pl-time.mono');
  const waveHost = h('div.pl-wave');
  const wave = createWaveform(waveHost, { height: 32, compact: true, onSeek: (t) => m.seek(t) });
  const repeatBtn = button({ icon: 'loop', title: 'Repeat: all', size: 'sm', onClick: () => { const order = ['all', 'one', 'off']; const cur = m.state.get().repeat; m.setRepeat(order[(order.indexOf(cur) + 1) % 3]); } });
  const vol = h('input.pl-vol', { type: 'range', min: '0', max: '1', step: '0.01', value: String(settings.get('audio.volume', 0.8)), 'aria-label': 'Volume' });
  const muteBtn = button({ icon: settings.get('audio.muted', false) ? 'mute' : 'volume', title: 'Mute', size: 'sm', onClick: () => settings.set('audio.muted', !settings.get('audio.muted', false)) });
  const listBtn = button({ icon: 'queue', title: 'Track list', size: 'sm' });
  vol.addEventListener('input', () => { settings.set('audio.volume', Number(vol.value)); if (settings.get('audio.muted')) settings.set('audio.muted', false); });
  settings.subscribe('audio.muted', (v) => muteBtn.setIcon(v ? 'mute' : 'volume'));
  const syncVol = () => vol.style.setProperty('--p', `${(settings.get('audio.muted') ? 0 : Number(vol.value)) * 100}%`);
  settings.subscribe('audio.volume', syncVol); settings.subscribe('audio.muted', syncVol); syncVol();

  listBtn.addEventListener('click', () => {
    const cur = m.state.get().track?.number;
    const list = h('ol.pl-list', { role: 'listbox', 'aria-label': 'CD tracks' }, m.tracks.map((t) => h('li', h('button.pl-li', {
      type: 'button', role: 'option', 'aria-selected': String(t.number === cur), class: t.number === cur ? 'current' : '',
      on: { click: () => { m.play(t.number); close(); } },
    }, h('span.mono.dim', String(t.number).padStart(2, '0')), h('span.pl-li-title', t.title || `Track ${t.number}`), h('span.mono.dim', formatTime(t.durationSec))))));
    const close = popover(listBtn, h('div.pl-pop', h('div.pl-pop-head', h('b', 'Nitro Racers — CD audio'), h('span.dim', `${m.tracks.length} tracks`)), list), { placement: 'top-end' });
    list.addEventListener('keydown', (e) => {
      const b = [...list.querySelectorAll('button')]; const i = b.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); b[Math.min(b.length - 1, i + 1)].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); b[Math.max(0, i - 1)].focus(); }
    });
    requestAnimationFrame(() => list.querySelector('.current')?.focus());
  });

  const el = h('div.player', { role: 'region', 'aria-label': 'CD music player' },
    h('div.pl-controls', prevBtn, playBtn, nextBtn),
    h('div.pl-info', h('div.pl-line1', num, titleA, status), h('div.pl-line2', credit)),
    waveHost, time,
    h('div.pl-right', repeatBtn, muteBtn, vol, listBtn));
  host.append(el);

  let peaksOff = null, peaksFor = null;
  function render(s) {
    const t = s.track || m.tracks[0];
    if (!t) { el.hidden = true; return; }
    num.textContent = String(t.number).padStart(2, '0');
    titleA.textContent = t.title || `Track ${t.number}`;
    titleA.href = routes.asset(`@audio/${String(t.number).padStart(2, '0')}`);
    credit.textContent = s.track ? (t.credits || 'Nitro Racers OST') : 'CD soundtrack · press play';
    status.replaceChildren(s.loading ? spinner(12) : null);
    playBtn.setIcon(s.playing ? 'pause' : 'play');
    playBtn.setAttribute('aria-label', s.playing ? 'Pause CD music' : 'Play CD music');
    el.classList.toggle('playing', s.playing);
    time.textContent = `${formatTime(s.position)} / ${formatTime(t.durationSec)}`;
    wave.setDuration(t.durationSec);
    wave.setPosition(s.position);
    repeatBtn.setPressed(s.repeat !== 'off');
    repeatBtn.dataset.tip = `Repeat: ${s.repeat}`;
    repeatBtn.classList.toggle('repeat-one', s.repeat === 'one');
    if (s.track && peaksFor !== t.number) {
      peaksFor = t.number;
      peaksOff?.();
      const pk = m.trackPeaks(t.number);
      wave.setPeaks(pk);
      peaksOff = pk.on('progress', () => wave.redraw());
    }
    if (s.error) { toast(`Playback failed: ${s.error}`, { kind: 'error' }); m.state.set({ error: null }); }
  }
  m.state.subscribe(render);
  render(m.state.get());
}
