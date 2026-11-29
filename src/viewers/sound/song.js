// HMI song viewer (TEST.HMP / TEST.HMI): FM render through the AdLib banks read from the CD, piano roll with
// live keyboard, overview strip, track list with mute/solo, device-arrangement filter, timing info,
// HMP-vs-HMI comparison, export to Standard MIDI File / WAV.
import { loadSong, loadBanks, GM_PROGRAMS, GM_DRUMS, noteName, isBlackKey, wav16, fmtDb, dbfs } from './shared.js';

const DEV = { fm: 0xa002, gm: 0xa000, gus: 0xa00a, all: null };
const DEV_LETTER = { 0xa002: 'F', 0xa000: 'G', 0xa00a: 'U' };
const DEV_TITLE = { 0xa002: 'OPL2 FM (AdLib / Sound Blaster)', 0xa000: 'General MIDI', 0xa00a: 'Gravis UltraSound' };
const KB = 52;        // keyboard gutter width (CSS px)
const RULER = 20;     // bar ruler height
const DRUM_ROW = 10;

export async function renderSong(container, asset, ctx) {
  const { h, icon, button, createSegmented, onResize, download, formatTime, formatInt, formatBytes, clamp } = ctx.ui;
  const [{ songNotes, toStandardMidi, trackPlaysOn }, { MidiPlayer }] = await Promise.all([
    import('../../formats/hmp.js'), import('../../audio/midi-player.js'),
  ]);
  const song = await loadSong(ctx, asset.path);
  if (ctx.disposed) return;
  const otherPath = song.format === 'HMP' ? 'TEST.HMI' : 'TEST.HMP';
  const other = await loadSong(ctx, otherPath).catch(() => null);
  if (ctx.disposed) return;

  // ---------------------------------------------------------------- tracks
  const hmiNames = new Map();
  for (const s of [song, other]) if (s?.format === 'HMI') for (const t of s.tracks) if (!hmiNames.has(t.channel) || /\[F/.test(t.name)) hmiNames.set(t.channel, t.name);
  const tracks = song.tracks.map((t, i) => {
    const prog = t.events.find((e) => e.type === 'program')?.program ?? null;
    const raw = t.name || (song.format === 'HMP' ? hmiNames.get(t.channel) || '' : '');
    const clean = raw.replace(/^\[[A-Z]+\]/, '').trim();
    const drums = t.channel === 9;
    const noteCount = t.events.filter((e) => e.type === 'noteOn').length;
    return {
      i, t, channel: t.channel, prog, drums, noteCount,
      name: clean || (drums ? 'Drums' : prog != null ? GM_PROGRAMS[prog] : `Track ${i}`),
      nameFromHmi: !t.name && !!clean,
      instrument: drums ? 'GM percussion (ch 10)' : prog != null ? `${prog} · ${GM_PROGRAMS[prog]}` : '—',
      hue: (i * 137.5 + 18) % 360,
      get color() { return `hsl(${this.hue} 72% ${document.documentElement.dataset.theme === 'light' ? 45 : 62}%)`; },
      muted: false, solo: false,
    };
  });
  const allNotes = songNotes(song).map((n) => ({ ...n, tr: tracks[n.track] }));
  const maxNoteDur = allNotes.reduce((m, n) => Math.max(m, n.end - n.start), 0);
  const pitched = allNotes.filter((n) => n.channel !== 9);
  const loNote = Math.max(0, Math.min(...pitched.map((n) => n.note)) - 2);
  const hiNote = Math.min(127, Math.max(...pitched.map((n) => n.note)) + 2);
  const drumKeys = [...new Set(allNotes.filter((n) => n.channel === 9).map((n) => n.note))].sort((a, b) => a - b);
  const songDur = song.duration;

  // ---------------------------------------------------------------- state
  const hasGus = song.tracks.some((t) => t.devices?.includes(0xa00a));
  const st = {
    device: ctx.settings.get('sound.song.device', 'fm'),
    follow: ctx.settings.get('sound.song.follow', true),
    selected: null,
    t0: 0, pps: 0,
    rendering: false, progress: 0, renderMs: 0,
  };
  if (st.device === 'gus' && !hasGus) st.device = 'fm';
  const onDevice = (tr) => st.device === 'all' || trackPlaysOn(tr.t, DEV[st.device]);
  const anySolo = () => tracks.some((t) => t.solo && onDevice(t));
  const audible = (tr) => onDevice(tr) && !tr.muted && (!anySolo() || tr.solo);

  const player = new MidiPlayer(() => ctx.audio.context(), { output: () => ctx.audio.output });
  let release = null;
  const claim = () => { if (!release) release = ctx.audio.claim({ id: 'sound.song', pauseMusic: true, stop: () => { release = null; player.pause(); syncPlay(); } }); };
  const unclaim = () => { if (release) { const r = release; release = null; r(); } };
  player.onended = () => { unclaim(); syncPlay(); };

  // ---------------------------------------------------------------- DOM: banner + toolbar
  const banner = h('div.song-banner',
    icon('info', 16),
    h('div',
      h('strong', 'Setup-utility test song — not game music. '),
      `The HMI Sound Operating System setup tool (SSETP.EXE) plays ${song.format === 'HMI' ? 'this file' : 'TEST.HMI, the same song in the newer container,'} to test the configured MIDI device (SSETP.INI: MIDITest = test.hmi). NITRO.EXE never loads a song; the game's soundtrack is `,
      h('a.link', { href: ctx.routes.category('music') }, 'the CD audio tracks'), '.'));

  const playBtn = h('button.snd-play.snd-play-sm', { type: 'button', 'aria-label': 'Play', attrs: { 'data-tip': 'Play / pause', 'data-kbd': 'Space' }, on: { click: () => toggle() } }, icon('play', 18));
  const timeEl = h('span.song-time.mono');
  const progress = h('div.song-progress', h('div.song-progress-bar'));
  const progressLabel = h('span.song-progress-label.dim');
  const devSeg = createSegmented({
    ariaLabel: 'Device arrangement', value: st.device,
    items: [
      { value: 'fm', label: 'FM · AdLib', title: 'Tracks flagged for OPL2 FM (0xA002) — the arrangement the banks were made for' },
      { value: 'gm', label: 'General MIDI', title: 'Tracks flagged for General MIDI (0xA000)' },
      ...(hasGus ? [{ value: 'gus', label: 'UltraSound', title: 'Tracks flagged for Gravis UltraSound (0xA00A)' }] : []),
      { value: 'all', label: 'All tracks', title: 'Every track, ignoring the device lists' },
    ],
    onChange: (v) => { st.device = v; ctx.settings.set('sound.song.device', v); renderTrackList(); scheduleRender(); draw(); },
  });
  const followBtn = button({ icon: 'arrowRight', label: 'Follow', size: 'sm', pressed: st.follow, title: 'Keep the playhead in view', kbd: 'F', onClick: () => setFollow(!st.follow) });
  const zoomOut = button({ icon: 'zoomOut', size: 'sm', title: 'Zoom out', kbd: '−', onClick: () => zoom(1 / 1.5) });
  const zoomIn = button({ icon: 'zoomIn', size: 'sm', title: 'Zoom in', kbd: '+', onClick: () => zoom(1.5) });
  const fitBtn = button({ icon: 'fit', size: 'sm', title: 'Show the whole song', kbd: '0', onClick: () => fit() });
  const toolbar = h('div.song-toolbar',
    playBtn, timeEl, h('div.song-render', progress, progressLabel),
    h('div.spacer'),
    h('span.snd-ctl-k', 'Arrangement'), devSeg.el);

  // ---------------------------------------------------------------- DOM: workspace
  const trackList = h('div.song-tracks', { role: 'list', 'aria-label': 'Tracks' });
  const overview = h('canvas.song-overview');
  const roll = h('canvas.song-roll', { tabindex: '0', 'aria-label': 'Piano roll — click to seek, drag to scroll, Ctrl/⌘ + wheel to zoom' });
  const tip = h('div.song-tip.mono');
  const rollWrap = h('div.song-roll-wrap', h('div.song-roll-head', overview, h('div.song-zoom', zoomOut, zoomIn, fitBtn, followBtn)), h('div.song-roll-box', roll, tip));
  const work = h('div.song-work', trackList, rollWrap);

  // ---------------------------------------------------------------- DOM: info panels
  const statsHost = h('dl.snd-kv');
  const info = h('div.song-info',
    h('div.snd-panel',
      h('div.snd-panel-head', h('span.snd-panel-title', 'Timing')),
      h('dl.snd-kv',
        h('dt', 'Tick rate'), h('dd.mono', `${song.ticksPerSecond} ticks/s`),
        h('dt', 'Tempo'), h('dd', h('span.mono', '120 bpm'), h('span.dim', ' — 60 ticks per quarter note (WildMIDI convention); bars below assume 4/4')),
        song.format === 'HMP' ? [h('dt', 'Header 0x34'), h('dd', h('span.mono', String(song.division)), h('span.dim', ' — unused for timing (ticks per quarter of the authoring tool?)'))] : null,
        h('dt', 'Length'), h('dd.mono', `${formatInt(song.lengthTicks)} ticks = ${songDur.toFixed(2)} s`),
        song.songLengthSec != null ? [h('dt', 'Header length'), h('dd.mono', `${song.songLengthSec} s`)] : null,
        h('dt', 'Tracks'), h('dd.mono', `${song.tracks.length} (${tracks.filter((t) => t.noteCount).length} with notes)`),
        h('dt', 'Notes'), h('dd.mono', formatInt(allNotes.length)),
        h('dt', 'Container'), h('dd.mono', song.format === 'HMP' ? `HMIMIDIP${song.version === '013195' ? '013195' : ''}` : `HMI-MIDISONG${song.version}`))),
    h('div.snd-panel',
      h('div.snd-panel-head', h('span.snd-panel-title', 'FM render')),
      statsHost,
      h('p.snd-note.dim', 'Rendered in your browser by a 2-operator OPL2-style synth (src/audio/fm-synth.js) with the patches of MELODIC.BNK and DRUM.BNK, 9 voices, mono. Every arrangement is synthesised with these FM banks — the GM / UltraSound filter only selects which tracks play.')),
    compare());

  const root = h('div.song', banner, toolbar, work, info);
  container.append(root);
  root.__soundPlayer = player; // test hook (DOM expando)

  function compare() {
    if (!other) return null;
    const pair = song.format === 'HMP' ? [song, other] : [other, song];
    const count = (s) => s.tracks.reduce((n, t) => n + t.events.filter((e) => e.type === 'noteOn').length, 0);
    const rows = [
      ['Signature', 'HMIMIDIP013195', 'HMI-MIDISONG061595'],
      ['Header', '0x388 bytes, fixed tables', 'variable, track offset table'],
      ['Delta times', 'varint, low 7 bits first, stop bit SET on last byte', 'standard MIDI VLQ'],
      ['Note ends', 'note-off events', 'duration VLQ after each note-on'],
      ['Track names', 'none', '“[FGU]NAME” — device letters + name'],
      ['Device lists', 'FM, GM', 'FM, GM, UltraSound'],
      ['Tracks', String(pair[0].tracks.length) + ' (track 0 empty)', String(pair[1].tracks.length) + ' (+ GU copy of the star theme)'],
      ['Notes', formatInt(count(pair[0])), formatInt(count(pair[1]))],
      ['Length', `${pair[0].duration.toFixed(2)} s`, `${pair[1].duration.toFixed(2)} s`],
    ];
    const cur = song.format === 'HMP' ? 1 : 2;
    return h('div.snd-panel.song-compare',
      h('div.snd-panel-head', h('span.snd-panel-title', 'HMP vs HMI'), h('a.link.snd-hint', { href: ctx.routes.asset(otherPath) }, `open ${otherPath}`)),
      h('table.song-cmp', h('thead', h('tr', h('th', ''), h('th', { class: cur === 1 ? 'cur' : '' }, 'TEST.HMP'), h('th', { class: cur === 2 ? 'cur' : '' }, 'TEST.HMI'))),
        h('tbody', rows.map((r) => h('tr', h('th', r[0]), h('td', { class: cur === 1 ? 'cur' : '' }, r[1]), h('td', { class: cur === 2 ? 'cur' : '' }, r[2]))))),
      h('p.snd-note.dim', 'Same song: every HMP note has an HMI counterpart on the same channel and key within 4 ticks (the HMI version is re-quantised).'));
  }

  // ---------------------------------------------------------------- track list
  function renderTrackList() {
    trackList.replaceChildren(h('div.song-tracks-head', h('span', 'Tracks'), h('span.dim.mono', `${tracks.filter(onDevice).length} / ${tracks.length}`)),
      ...tracks.map((tr) => {
        const on = onDevice(tr);
        const mBtn = h('button.song-ms', { type: 'button', 'aria-pressed': String(tr.muted), attrs: { 'data-tip': 'Mute' }, on: { click: (e) => { e.stopPropagation(); tr.muted = !tr.muted; renderTrackList(); scheduleRender(); draw(); } } }, 'M');
        const sBtn = h('button.song-ms.song-solo', { type: 'button', 'aria-pressed': String(tr.solo), attrs: { 'data-tip': 'Solo' }, on: { click: (e) => { e.stopPropagation(); tr.solo = !tr.solo; renderTrackList(); scheduleRender(); draw(); } } }, 'S');
        return h('div.song-track', {
          role: 'listitem', class: [on ? '' : 'off', st.selected === tr ? 'sel' : '', audible(tr) ? '' : 'silent'].join(' '),
          style: { '--tc': tr.color },
          on: { click: () => { st.selected = st.selected === tr ? null : tr; renderTrackList(); draw(); } },
          attrs: { 'data-tip': on ? null : `Not in the ${devSeg.el.querySelector('[aria-checked="true"]')?.textContent} arrangement` },
        },
        h('span.song-swatch'),
        h('div.song-track-main',
          h('div.song-track-name', h('span.song-track-title', tr.name), tr.nameFromHmi ? h('span.song-hmi', { attrs: { 'data-tip': 'HMP tracks carry no names; taken from TEST.HMI' } }, 'HMI') : null, h('span.song-track-n.mono', { attrs: { 'data-tip': `${tr.noteCount} notes` } }, String(tr.noteCount))),
          h('div.song-track-sub', { attrs: { 'data-tip': `MIDI channel ${tr.channel + 1} · ${tr.instrument}` } }, h('span.mono', `ch ${tr.channel + 1}`), ' · ', tr.drums ? 'GM drums' : tr.prog != null ? GM_PROGRAMS[tr.prog] : '—')),
        h('span.song-devs', (tr.t.devices || []).map((d) => h('span.song-dev', { attrs: { 'data-tip': DEV_TITLE[d] || `0x${d.toString(16)}` } }, DEV_LETTER[d] || '?'))),
        tr.noteCount ? [mBtn, sBtn] : h('span.song-empty.dim', 'empty'));
      }));
  }

  // ---------------------------------------------------------------- rendering audio
  let renderTimer = 0, banks = null, renderGen = 0;
  function scheduleRender(delay = 220) { clearTimeout(renderTimer); renderTimer = setTimeout(doRender, delay); }
  async function doRender() {
    const gen = ++renderGen;
    banks ||= await loadBanks(ctx);
    if (ctx.disposed || gen !== renderGen) return;
    st.rendering = true; st.progress = 0; syncProgress();
    const sub = { ...song, tracks: song.tracks.filter((t, i) => audible(tracks[i])) };
    const t0 = performance.now();
    player.onprogress = (f) => { if (gen === renderGen) { st.progress = f; syncProgress(); } };
    try {
      await player.load(sub, banks, { device: null, keepPosition: true, signal: ctx.signal });
    } catch (e) {
      if (e?.name === 'AbortError') return;
      throw e;
    }
    if (ctx.disposed || gen !== renderGen) return;
    st.renderMs = performance.now() - t0;
    st.rendering = false; syncProgress(); syncStats();
    if (pendingPlay) { pendingPlay = false; play(); }
  }
  function syncProgress() {
    progress.classList.toggle('busy', st.rendering);
    progress.firstChild.style.width = `${Math.round((st.rendering ? st.progress : 1) * 100)}%`;
    progressLabel.textContent = st.rendering ? `rendering FM… ${Math.round(st.progress * 100)}%` : player.buffer ? 'FM render ready' : '';
    progress.parentElement.setAttribute('data-tip', player.buffer && !st.rendering ? `FM render ready — ${(st.renderMs / 1000).toFixed(1)} s in the browser, 49 716 Hz mono` : 'Rendering the song with the FM synth…');
    progress.hidden = !st.rendering && !!player.buffer;
  }
  function syncStats() {
    const s = player.samples;
    let sq = 0, nan = 0, clip = 0, pk = 0;
    for (let i = 0; i < s.length; i++) { const v = s[i]; if (v !== v) { nan++; continue; } sq += v * v; const a = Math.abs(v); if (a > pk) pk = a; if (a >= 1) clip++; }
    const rms = Math.sqrt(sq / (s.length || 1));
    const p = player.stats;
    root.dataset.renderPeak = pk.toFixed(4); root.dataset.renderRms = rms.toFixed(5); root.dataset.renderNan = String(nan); root.dataset.renderClip = String(clip);
    statsHost.replaceChildren(
      h('dt', 'Peak'), h('dd.mono', { class: clip ? 'tone-warn' : '' }, `${fmtDb(dbfs(pk))}${clip ? ` · ${formatInt(clip)} clipped` : ''}`),
      h('dt', 'RMS'), h('dd.mono', fmtDb(dbfs(rms))),
      h('dt', 'Voices stolen'), h('dd', h('span.mono', formatInt(p.stolen)), h('span.dim', ' — 9-voice limit of OPL2 melodic mode, mostly release tails')),
      h('dt', 'Silent notes'), h('dd', h('span.mono', formatInt(p.skipped)), h('span.dim', ' — no FM patch (reverse cymbal prog 119, drum keys 43/69)')),
      h('dt', 'Buffer'), h('dd.mono', `${formatTime(player.duration)} · ${formatBytes(s.length * 4)} float32`),
      nan ? [h('dt', 'NaN samples'), h('dd.tone-warn.mono', formatInt(nan))] : null);
  }

  // ---------------------------------------------------------------- transport
  let pendingPlay = false;
  function play() {
    ctx.audio.context();
    if (!player.buffer) { pendingPlay = true; syncPlay(); return; }
    claim();
    player.play();
    syncPlay();
    loop();
  }
  function pause() { pendingPlay = false; player.pause(); unclaim(); syncPlay(); draw(); }
  function toggle() { if (player.playing || pendingPlay) pause(); else play(); }
  function seek(t) {
    player.seek(clamp(t, 0, player.duration || songDur));
    if (!player.playing) { syncTime(); draw(); }
  }
  function syncPlay() {
    const on = player.playing || pendingPlay;
    playBtn.replaceChildren(icon(on ? 'pause' : 'play', 18));
    playBtn.classList.toggle('on', on);
    playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
    syncTime();
  }
  function syncTime() { timeEl.textContent = `${formatTime(player.currentTime, { ms: true })} / ${formatTime(songDur, { ms: true })}`; }
  let raf = 0;
  function loop() {
    cancelAnimationFrame(raf);
    const tick = () => {
      raf = 0;
      syncTime();
      if (st.follow && player.playing) {
        const view = viewSec();
        const now = player.currentTime;
        if (view < songDur) st.t0 = clamp(now - view * 0.3, 0, Math.max(0, songDur - view * 0.92));
      }
      draw();
      if (player.playing) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  function setFollow(v) { st.follow = v; followBtn.setPressed(v); ctx.settings.set('sound.song.follow', v); if (v) loop(); }

  // ---------------------------------------------------------------- piano roll drawing
  let W = 0, H = 0, OW = 0, OH = 0;
  const g = roll.getContext('2d'), og = overview.getContext('2d');
  const viewSec = () => (W - KB) / (st.pps || 1);
  const drumH = () => drumKeys.length * DRUM_ROW + (drumKeys.length ? 8 : 0);
  const rowH = () => (H - RULER - drumH()) / (hiNote - loNote + 1);
  const xOf = (t) => KB + (t - st.t0) * st.pps;
  const tOf = (x) => st.t0 + (x - KB) / st.pps;
  const yOfNote = (n) => RULER + (hiNote - n) * rowH();
  const yOfDrum = (k) => H - drumH() + 8 + drumKeys.indexOf(k) * DRUM_ROW;
  function fit() { st.pps = (W - KB - 8) / songDur; st.t0 = 0; draw(); }
  function zoom(f, anchorX = KB + (W - KB) * 0.3) {
    const t = tOf(anchorX);
    st.pps = clamp(st.pps * f, (W - KB - 8) / songDur, 600);
    st.t0 = clamp(t - (anchorX - KB) / st.pps, 0, Math.max(0, songDur - viewSec() * 0.5));
    draw();
  }
  const css = (v) => getComputedStyle(root).getPropertyValue(v).trim();

  function draw() {
    if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1;
    if (roll.width !== Math.round(W * dpr) || roll.height !== Math.round(H * dpr)) { roll.width = Math.round(W * dpr); roll.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const C = { bg0: css('--bg-0'), bg1: css('--bg-1'), bg2: css('--bg-2'), line: css('--line'), lineS: css('--line-strong'), fg0: css('--fg-0'), fg2: css('--fg-2'), fg3: css('--fg-3'), accent: css('--accent') };
    g.fillStyle = C.bg0; g.fillRect(0, 0, W, H);
    const rh = rowH(), now = player.currentTime;
    const t1 = st.t0 + viewSec();
    // pitch rows
    for (let n = loNote; n <= hiNote; n++) {
      const y = yOfNote(n);
      if (isBlackKey(n)) { g.fillStyle = C.bg1; g.fillRect(KB, y, W - KB, rh); }
      if (n % 12 === 0) { g.fillStyle = C.line; g.fillRect(KB, y + rh - 0.5, W - KB, 1); }
    }
    // drum lane
    if (drumKeys.length) {
      const y0 = H - drumH();
      g.fillStyle = C.bg1; g.fillRect(0, y0, W, drumH());
      g.fillStyle = C.lineS; g.fillRect(0, y0, W, 1);
      drumKeys.forEach((k, i) => { if (i % 2) { g.fillStyle = C.bg2; g.fillRect(KB, y0 + 8 + i * DRUM_ROW, W - KB, DRUM_ROW); } });
    }
    // beat/bar grid (0.5 s beats, 4/4 bars)
    const beat = 0.5;
    const showBeats = st.pps * beat > 10;
    for (let b = Math.floor(st.t0 / beat); b * beat <= t1; b++) {
      const x = Math.round(xOf(b * beat)) + 0.5;
      if (x < KB) continue;
      const bar = b % 4 === 0;
      if (!bar && !showBeats) continue;
      g.fillStyle = bar ? C.lineS : C.line;
      g.fillRect(x, RULER, 1, H - RULER);
    }
    // ruler
    g.fillStyle = C.bg1; g.fillRect(KB, 0, W - KB, RULER);
    g.fillStyle = C.line; g.fillRect(KB, RULER - 1, W - KB, 1);
    g.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'; g.textBaseline = 'middle';
    const barEvery = st.pps * 2 < 28 ? 4 : st.pps * 2 < 60 ? 2 : 1;
    for (let bar = Math.floor(st.t0 / 2); bar * 2 <= t1; bar++) {
      if (bar % barEvery) continue;
      const x = xOf(bar * 2);
      if (x < KB - 1) continue;
      g.fillStyle = C.fg2; g.fillText(String(bar + 1), x + 4, RULER / 2);
      g.fillStyle = C.lineS; g.fillRect(Math.round(x), 4, 1, RULER - 4);
    }
    // region of loaded audio? (none) — notes
    let lo = 0, hi = allNotes.length;
    const from = st.t0 - maxNoteDur;
    while (lo < hi) { const m = (lo + hi) >> 1; if (allNotes[m].start < from) lo = m + 1; else hi = m; }
    const lit = new Map();
    for (let i = lo; i < allNotes.length && allNotes[i].start <= t1; i++) {
      const n = allNotes[i];
      if (n.end < st.t0) continue;
      const tr = n.tr;
      const on = onDevice(tr), aud = audible(tr);
      const active = player.playing && n.start <= now && n.end > now;
      let x = xOf(n.start), w = Math.max(2, (n.end - n.start) * st.pps - 1);
      if (x < KB) { w -= KB - x; x = KB; if (w <= 0) continue; }
      const drum = n.channel === 9;
      const y = drum ? yOfDrum(n.note) + 1 : yOfNote(n.note);
      const hh = drum ? DRUM_ROW - 2 : Math.max(1.5, rh - (rh > 4 ? 1 : 0));
      let a = !on ? 0.07 : !aud ? 0.18 : 0.35 + 0.65 * (n.velocity / 127);
      if (st.selected && st.selected !== tr) a *= 0.3;
      g.globalAlpha = a;
      g.fillStyle = tr.color;
      if (drum) w = Math.max(3, Math.min(w, 6));
      g.fillRect(x, y, w, hh);
      if (active && aud) {
        g.globalAlpha = 1; g.strokeStyle = C.fg0; g.lineWidth = 1;
        g.strokeRect(x + 0.5, y + 0.5, w - 1, hh - 1);
        if (!drum) { if (!lit.has(n.note)) lit.set(n.note, tr.color); } else lit.set(`d${n.note}`, tr.color);
      }
    }
    g.globalAlpha = 1;
    // keyboard: continuous ivory, black keys at 60 % width, seams between white keys
    g.fillStyle = C.bg1; g.fillRect(0, 0, KB, H);
    const kTop = yOfNote(hiNote), kBot = yOfNote(loNote) + rh;
    g.fillStyle = '#e4e6ea'; g.fillRect(0, kTop, KB - 1, kBot - kTop);
    for (let n = loNote; n <= hiNote; n++) {
      const y = yOfNote(n);
      const litC = lit.get(n);
      if (!isBlackKey(n)) {
        if (litC) { g.fillStyle = litC; g.fillRect(0, y, KB - 1, rh); }
        if (n % 12 === 0 || n % 12 === 5) { g.fillStyle = '#a3a9b1'; g.fillRect(0, Math.round(y + rh) - 0.5, KB - 1, 1); }
      }
    }
    for (let n = loNote; n <= hiNote; n++) {
      if (!isBlackKey(n)) continue;
      const y = yOfNote(n);
      g.fillStyle = lit.get(n) || '#22262c';
      g.fillRect(0, y + 0.5, KB * 0.6, Math.max(1, rh - 1));
    }
    g.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (let n = loNote; n <= hiNote; n++) if (n % 12 === 0 && rh * 12 > 36) { g.fillStyle = '#5b616b'; g.fillText(noteName(n), KB - 20, yOfNote(n) + rh / 2); }
    g.fillStyle = C.line; g.fillRect(KB - 1, 0, 1, H);
    // drum labels
    if (drumKeys.length) {
      g.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      drumKeys.forEach((k) => {
        const y = yOfDrum(k);
        const litC = lit.get(`d${k}`);
        if (litC) { g.fillStyle = litC; g.fillRect(0, y, KB - 1, DRUM_ROW); }
        g.fillStyle = litC ? '#000' : C.fg2;
        g.fillText(shortDrum(k), 3, y + DRUM_ROW / 2);
      });
      g.fillStyle = C.fg3; g.font = '9px ui-sans-serif, system-ui'; g.fillText('DRUMS', 3, H - drumH() + 4);
    }
    g.fillStyle = C.bg1; g.fillRect(0, 0, KB, RULER);
    // playhead
    const px = xOf(now);
    if (px >= KB && px <= W) { g.fillStyle = C.accent; g.fillRect(Math.round(px) - 0.5, 0, 2, H); g.beginPath(); g.moveTo(px - 5, 0); g.lineTo(px + 6, 0); g.lineTo(px + 0.5, 7); g.fill(); }
    if (hoverX != null && hoverX > KB) { g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(Math.round(hoverX), RULER, 1, H - RULER); }
    drawOverview(C, now);
  }

  let ovImage = null;
  function drawOverview(C, now) {
    if (!OW || !OH) return;
    const dpr = window.devicePixelRatio || 1;
    if (overview.width !== Math.round(OW * dpr) || overview.height !== Math.round(OH * dpr)) { overview.width = Math.round(OW * dpr); overview.height = Math.round(OH * dpr); ovImage = null; }
    og.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!ovImage || ovImage.key !== ovKey()) {
      const off = document.createElement('canvas'); off.width = overview.width; off.height = overview.height;
      const o = off.getContext('2d'); o.setTransform(dpr, 0, 0, dpr, 0, 0);
      o.fillStyle = C.bg1; o.fillRect(0, 0, OW, OH);
      const span = hiNote - loNote + 1, ow = OW - KB;
      for (const n of allNotes) {
        if (!onDevice(n.tr)) continue;
        o.globalAlpha = audible(n.tr) ? 0.85 : 0.2;
        o.fillStyle = n.tr.color;
        const y = n.channel === 9 ? OH - 4 : 2 + ((hiNote - n.note) / span) * (OH - 8);
        o.fillRect(KB + (n.start / songDur) * ow, y, Math.max(1, ((n.end - n.start) / songDur) * ow), n.channel === 9 ? 2 : 1.5);
      }
      o.globalAlpha = 1;
      ovImage = { canvas: off, key: ovKey() };
    }
    og.setTransform(1, 0, 0, 1, 0, 0);
    og.drawImage(ovImage.canvas, 0, 0);
    og.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ow = OW - KB;
    const vx = KB + (st.t0 / songDur) * ow, vw = Math.min(ow, (viewSec() / songDur) * ow);
    og.fillStyle = 'rgba(0,0,0,.35)'; og.fillRect(KB, 0, vx - KB, OH); og.fillRect(vx + vw, 0, OW - vx - vw, OH);
    og.strokeStyle = C.fg2; og.lineWidth = 1; og.strokeRect(vx + 0.5, 0.5, vw - 1, OH - 1);
    og.fillStyle = C.accent; og.fillRect(KB + (now / songDur) * ow, 0, 1.5, OH);
    og.fillStyle = C.fg3; og.font = '9px ui-sans-serif, system-ui'; og.textBaseline = 'middle'; og.fillText('SONG', 6, OH / 2);
  }
  const ovKey = () => `${document.documentElement.dataset.theme}|${st.device}|${tracks.map((t) => (t.muted ? 1 : 0) + (t.solo ? 2 : 0)).join('')}|${OW}x${OH}`;

  // ---------------------------------------------------------------- interaction
  let hoverX = null, drag = null;
  roll.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) { zoom(Math.exp(-e.deltaY * 0.01), e.offsetX); return; }
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    st.t0 = clamp(st.t0 + d / st.pps, 0, Math.max(0, songDur - viewSec() * 0.5));
    if (st.follow && player.playing) setFollow(false);
    draw();
  }, { passive: false });
  roll.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    roll.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, t0: st.t0, moved: false };
  });
  roll.addEventListener('pointermove', (e) => {
    const r = roll.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    hoverX = x;
    if (drag) {
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 3) drag.moved = true;
      if (drag.moved) { st.t0 = clamp(drag.t0 - dx / st.pps, 0, Math.max(0, songDur - viewSec() * 0.5)); if (st.follow && player.playing) setFollow(false); }
    }
    // hover readout
    const t = tOf(x);
    const n = noteAt(t, y);
    if (n && x > KB) {
      tip.textContent = `${n.tr.name} · ${n.channel === 9 ? (GM_DRUMS[n.note] || `drum ${n.note}`) : noteName(n.note)} · vel ${n.velocity} · ${n.start.toFixed(2)}–${n.end.toFixed(2)} s`;
      tip.style.transform = `translate(${Math.min(x + 12, W - 260)}px, ${Math.max(0, y - 30)}px)`;
      tip.classList.add('show');
    } else if (x > KB) {
      tip.textContent = `${formatTime(t, { ms: true })} · bar ${Math.floor(t / 2) + 1}.${Math.floor((t % 2) / 0.5) + 1}${y > RULER && y < H - drumH() ? ` · ${noteName(Math.round(hiNote - (y - RULER) / rowH() - 0.5))}` : ''}`;
      tip.style.transform = `translate(${Math.min(x + 12, W - 200)}px, ${Math.max(0, y - 30)}px)`;
      tip.classList.add('show');
    } else tip.classList.remove('show');
    draw();
  });
  roll.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved) {
      const r = roll.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (x > KB) seek(tOf(x));
    }
    drag = null;
  });
  roll.addEventListener('pointerleave', () => { hoverX = null; tip.classList.remove('show'); draw(); });
  function noteAt(t, y) {
    const inDrums = y > H - drumH();
    for (let i = allNotes.length - 1; i >= 0; i--) {
      const n = allNotes[i];
      if (n.start > t) continue;
      if (n.start < t - maxNoteDur - 0.1) break;
      if (!onDevice(n.tr)) continue;
      if (inDrums !== (n.channel === 9)) continue;
      if (n.channel === 9) { const yy = yOfDrum(n.note); if (y >= yy && y < yy + DRUM_ROW && t <= n.start + Math.max(6 / st.pps, n.end - n.start)) return n; }
      else { const yy = yOfNote(n.note); if (y >= yy && y < yy + rowH() && t <= n.end) return n; }
    }
    return null;
  }
  // overview navigation
  let ovDrag = false;
  const ovSeek = (e) => {
    const r = overview.getBoundingClientRect();
    const t = clamp(((e.clientX - r.left - KB) / (r.width - KB)) * songDur, 0, songDur);
    st.t0 = clamp(t - viewSec() / 2, 0, Math.max(0, songDur - viewSec() * 0.5));
    if (st.follow && player.playing) setFollow(false);
    draw();
  };
  overview.addEventListener('pointerdown', (e) => { overview.setPointerCapture(e.pointerId); ovDrag = true; ovSeek(e); });
  overview.addEventListener('pointermove', (e) => { if (ovDrag) ovSeek(e); });
  overview.addEventListener('pointerup', () => { ovDrag = false; });

  const offR1 = onResize(roll.parentElement, (w, hh) => {
    const first = !W;
    W = Math.floor(w); H = Math.floor(hh);
    roll.style.width = `${W}px`; roll.style.height = `${H}px`;
    if (first || !st.pps) st.pps = Math.max((W - KB - 8) / songDur, (W - KB) / 16);
    draw();
  });
  const offR2 = onResize(overview, (w, hh) => { OW = Math.floor(w); OH = Math.floor(hh); draw(); });

  // ---------------------------------------------------------------- header actions + keys
  ctx.setActions([
    button({ icon: 'download', label: '.mid', size: 'sm', title: 'Export as Standard MIDI File (type 1) — the selected arrangement', onClick: () => {
      const smf = toStandardMidi(song, { device: DEV[st.device] ?? undefined });
      const name = `${asset.base}_${song.format}${st.device === 'all' ? '' : `_${st.device}`}.mid`;
      download(new Blob([smf], { type: 'audio/midi' }), name);
      ctx.toast(`Exported ${name} (${formatBytes(smf.length)})`, { timeout: 2500 });
    } }),
    button({ icon: 'download', label: 'WAV', size: 'sm', title: 'Export the FM render (16-bit mono, 49 716 Hz)', onClick: () => {
      if (!player.samples) return ctx.toast('Still rendering…');
      const name = `${asset.base}_${song.format}_fm.wav`;
      download(new Blob([wav16(player.samples, player.stats.sampleRate)], { type: 'audio/wav' }), name);
    } }),
  ]);
  ctx.keys({
    Space: { fn: () => toggle(), desc: 'Play / pause' },
    Home: { fn: () => { seek(0); st.t0 = 0; draw(); }, desc: 'Back to start' },
    ArrowLeft: { fn: (e) => { if (e.target?.closest?.('.seg')) return false; seek(player.currentTime - 5); }, desc: 'Back 5 s' },
    ArrowRight: { fn: (e) => { if (e.target?.closest?.('.seg')) return false; seek(player.currentTime + 5); }, desc: 'Forward 5 s' },
    '+': { fn: () => zoom(1.5), desc: 'Zoom in' }, '=': () => zoom(1.5),
    '-': { fn: () => zoom(1 / 1.5), desc: 'Zoom out' },
    0: { fn: () => fit(), desc: 'Fit song' },
    f: { fn: () => setFollow(!st.follow), desc: 'Follow playhead' },
  });

  ctx.setInspector([{ title: 'Song', rows: [
    { label: 'Format', value: song.format === 'HMP' ? 'HMI HMP (HMIMIDIP)' : 'HMI song (HMI-MIDISONG)' },
    { label: 'Used by', value: 'SSETP.EXE setup test', tone: 'warn' },
    { label: 'Duration', value: `${songDur.toFixed(2)} s`, mono: true },
    { label: 'Tick rate', value: `${song.ticksPerSecond} Hz`, mono: true },
    { label: 'Tracks', value: song.tracks.length, mono: true },
    { label: 'Notes', value: formatInt(allNotes.length), mono: true },
    { label: 'Banks', value: h('span', h('a.link', { href: ctx.routes.asset('MELODIC.BNK') }, 'MELODIC.BNK'), ' · ', h('a.link', { href: ctx.routes.asset('DRUM.BNK') }, 'DRUM.BNK')) },
  ] }]);

  renderTrackList();
  syncPlay(); syncProgress();
  scheduleRender(0);

  return () => {
    clearTimeout(renderTimer);
    renderGen++;
    cancelAnimationFrame(raf);
    player.dispose();
    unclaim();
    offR1(); offR2();
  };
}

function shortDrum(k) {
  const n = GM_DRUMS[k] || `Key ${k}`;
  return n.replace('Acoustic ', 'Ac ').replace('Bass Drum 1', 'Kick').replace('Cymbal', 'Cym').replace('Closed Hi-hat', 'HH cl').replace('Open Hi-hat', 'HH op').replace('Pedal Hi-hat', 'HH pd').replace('Floor ', 'Fl ').slice(0, 9);
}
