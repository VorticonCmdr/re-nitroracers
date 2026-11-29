// Soundboard: the "Sounds" category page. Every .RAW grouped by the game's sound set and category,
// click / Space / number keys to fire instantly (overlapping voices, like the game's mixer).
import {
  sfxAssets, sfxMeta, SFX_SETS, SET_ORDER, SET_TITLE, categoryInfo, loadSfx, soundPeaks, soundBuffer,
  createVoicePool, pool, cssColor, fmtSec, fmtRate,
} from './shared.js';

const HOTKEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

export function renderSoundboard(container, ctx) {
  const { h, icon, button, onResize, formatBytes, kbd } = ctx.ui;
  const voices = createVoicePool(ctx, 'sound.board');
  const overlap = { on: ctx.settings.get('sound.board.overlap', true) };

  // ---------------------------------------------------------------- model
  const entries = sfxAssets(ctx).map((asset) => {
    const meta = sfxMeta(asset.name);
    return { asset, meta, snd: null, voices: new Set(), dupOf: [], el: null, canvas: null, duration: asset.size / meta.rate };
  });
  const bySet = new Map();
  for (const e of entries) {
    const set = SET_ORDER.includes(e.meta.set) ? e.meta.set : 'unused';
    if (!bySet.has(set)) bySet.set(set, []);
    bySet.get(set).push(e);
  }
  const catOrder = ['ui', 'countdown', 'pickup', 'collision', 'surface', 'pit', 'result', 'shop-tyres', 'shop-brakes', 'engine', 'shop-mechanic', 'shop-pitcrew', 'unknown'];
  const sections = SET_ORDER.filter((s) => bySet.has(s)).map((set) => {
    const list = bySet.get(set).sort((a, b) => (a.meta.slot ?? 99) - (b.meta.slot ?? 99) || a.asset.name.localeCompare(b.asset.name));
    const rows = [];
    for (const c of catOrder) {
      const items = list.filter((e) => (catOrder.includes(e.meta.category) ? e.meta.category : 'unknown') === c);
      if (items.length) rows.push({ category: c, items });
    }
    const ordered = rows.flatMap((r) => r.items);
    ordered.forEach((e, i) => { e.hotkey = HOTKEYS[i] || null; e.set = set; });
    return { set, rows, ordered };
  });
  const flat = sections.flatMap((s) => s.ordered);
  flat.forEach((e, i) => { e.index = i; });

  // ---------------------------------------------------------------- DOM
  const totalBytes = entries.reduce((s, e) => s + e.asset.size, 0);
  const totalDur = entries.reduce((s, e) => s + e.duration, 0);
  const search = h('input.sb-search', { type: 'search', placeholder: 'Filter sounds…', 'aria-label': 'Filter sounds', spellcheck: false });
  const countEl = h('span.sb-count.mono');
  const stopBtn = button({ icon: 'x', label: 'Stop all', size: 'sm', variant: 'subtle', title: 'Stop every playing sound', kbd: 'Esc', onClick: () => voices.stopAll() });
  stopBtn.disabled = true;
  const overlapBtn = button({ icon: 'layers', label: 'Overlap', size: 'sm', pressed: overlap.on, title: 'Retriggering starts another voice (as in the game) instead of restarting the sound', onClick: () => { overlap.on = !overlap.on; overlapBtn.setPressed(overlap.on); ctx.settings.set('sound.board.overlap', overlap.on); } });
  const voiceMeter = h('span.sb-voices.mono', { attrs: { 'data-tip': 'Voices sounding right now' } });
  const toolbar = h('div.sb-toolbar',
    h('div.sb-search-wrap', icon('search', 14), search, h('kbd.sb-slash', '/')),
    countEl,
    h('span.sb-stats.dim', `${entries.length} sounds · ${formatBytes(totalBytes)} · ${Math.round(totalDur)} s of audio · 8-bit mono PCM`),
    h('div.spacer'), voiceMeter, overlapBtn, stopBtn);

  const body = h('div.sb-body');
  const cardEls = [];
  for (const sec of sections) {
    const slots = sec.ordered.map((e) => e.meta.slot).filter((x) => x != null);
    const rates = [...new Set(sec.ordered.map((e) => e.meta.rate))];
    const head = h('div.sb-sec-head',
      h('h2.sb-sec-title', SET_TITLE[sec.set]),
      h('span.sb-sec-count.mono', String(sec.ordered.length)),
      rates.map((r) => h('span.sb-pill.mono', fmtRate(r))),
      slots.length ? h('span.sb-pill.mono', { attrs: { 'data-tip': 'Slot numbers in the game\'s sound-bank table (NITRO.EXE 0x55670)' } }, `slots ${Math.min(...slots)}–${Math.max(...slots)}`) : null,
      h('span.sb-sec-desc.dim', setBlurb(sec.set)));
    const rowsEl = sec.rows.map((r) => {
      const ci = categoryInfo(r.category);
      return h('div.sb-row', { dataset: { category: r.category } },
        h('div.sb-row-label', h('span.sb-dot', { style: { background: ci.color } }), h('span', ci.label), h('span.sb-row-n.mono', String(r.items.length))),
        h('div.sb-cards', r.items.map((e) => card(e))));
    });
    body.append(h('section.sb-sec', { class: `sb-set-${sec.set}`, dataset: { set: sec.set } }, head, h('div.sb-groups', rowsEl)));
  }
  const legend = h('div.sb-legend.dim',
    h('span', kbd('←', '→', '↑', '↓'), ' move'), h('span', kbd('Space'), ' or ', kbd('↵'), ' play'),
    h('span', kbd('1'), '…', kbd('0'), ' play within the focused set'), h('span', kbd('O'), ' open details'),
    h('span', kbd('Esc'), ' stop all'), h('span', kbd('/'), ' filter'));
  const empty = h('div.sb-empty.dim', 'No sound matches the filter.');
  empty.hidden = true;
  const root = h('div.sb', toolbar, h('div.sb-scroll', body, empty, legend));
  container.append(root);

  function card(e) {
    const ci = categoryInfo(e.meta.category);
    const canvas = h('canvas.sb-wave');
    const unused = e.meta.set === 'unused';
    const dupEl = h('span.sb-flag.sb-flag-dup');
    dupEl.hidden = true;
    const el = h('div.sb-card', {
      role: 'button', tabindex: '-1', dataset: { i: '' },
      class: unused ? 'is-unused' : '',
      style: { '--cat': ci.color },
      'aria-label': `${e.meta.label} (${e.asset.name}) — play`,
      on: {
        pointerdown: (ev) => { if (ev.button !== 0 || ev.target.closest('.sb-open')) return; ev.preventDefault(); focusCard(e, false); play(e); },
        keydown: (ev) => { if (ev.key === 'Enter' && ev.target === el && !ev.shiftKey) { ev.preventDefault(); play(e); } },
        pointerenter: () => prepare(e),
        focus: () => prepare(e),
      },
    },
    h('div.sb-card-top',
      e.hotkey ? h('kbd.sb-key', e.hotkey) : null,
      h('span.sb-label', e.meta.label.replace(/ \(unused\)$/, '')),
      h('span.sb-dur.mono', fmtSec(e.duration))),
    h('div.sb-wave-wrap', canvas, h('div.sb-skel')),
    h('div.sb-card-foot',
      h('span.sb-file.mono', e.asset.dir ? e.asset.name : `/${e.asset.name}`),
      e.meta.slot != null ? h('span.sb-slot.mono', { attrs: { 'data-tip': `${SET_TITLE[e.meta.set]} set, slot ${e.meta.slot}` } }, `#${e.meta.slot}`) : null,
      unused ? h('span.sb-flag.sb-flag-unused', { attrs: { 'data-tip': e.meta.set === 'unused' ? 'Present on the disc but never referenced by NITRO.EXE' : '' } }, 'unused') : null,
      e.meta.set === 'setup' ? h('span.sb-flag', { attrs: { 'data-tip': 'Played by the HMI setup utility, not by the game' } }, 'setup') : null,
      dupEl),
    h('a.sb-open', { href: ctx.routes.asset(e.asset, { in: 'sounds' }), tabindex: '-1', 'aria-label': `Open ${e.asset.name}`, attrs: { 'data-tip': 'Open details', 'data-kbd': 'O' } }, icon('arrowRight', 14)));
    el.dataset.i = String(cardEls.length);
    e.el = el; e.canvas = canvas; e.dupEl = dupEl;
    cardEls.push(el);
    return el;
  }

  // ---------------------------------------------------------------- loading
  let cardW = 0;
  const offResize = onResize(body, () => {
    const w = flat[0]?.canvas?.clientWidth || 0;
    if (w && w !== cardW) { cardW = w; for (const e of flat) drawCard(e); }
  });
  const ready = pool(flat, 6, async (e) => {
    const snd = await loadSfx(ctx, e.asset);
    if (ctx.disposed) return;
    e.snd = snd;
    soundBuffer(snd);  // pre-build the AudioBuffer so the first press is instant
    e.el.classList.add('is-ready');
    drawCard(e);
  }, ctx.signal).then(() => {
    if (ctx.disposed) return;
    // byte-identical duplicates (e.g. PICKUPM = PICKUPN)
    const byHash = new Map();
    for (const e of flat) if (e.snd) { const k = `${e.snd.hash}:${e.snd.bytes.length}`; if (!byHash.has(k)) byHash.set(k, []); byHash.get(k).push(e); }
    for (const group of byHash.values()) {
      if (group.length < 2) continue;
      for (const e of group) {
        e.dupOf = group.filter((x) => x !== e);
        e.dupEl.hidden = false;
        e.dupEl.textContent = `= ${e.dupOf.map((x) => x.asset.base).join(', ')}`;
        e.dupEl.setAttribute('data-tip', `Byte-identical to ${e.dupOf.map((x) => x.asset.path).join(', ')}`);
      }
    }
  });
  void ready;
  const prepare = (e) => { if (e.snd) soundBuffer(e.snd); };

  function drawCard(e, playheads = null) {
    const c = e.canvas;
    if (!c || !e.snd) return;
    const w = c.clientWidth, hgt = c.clientHeight;
    if (!w || !hgt) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hgt * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    const col = e.col || (e.col = cssColor(categoryInfo(e.meta.category).color, e.el));
    const n = Math.max(1, Math.floor(w / 2));
    const { peak, rms } = soundPeaks(e.snd, n);
    const mid = hgt / 2;
    const norm = 1 / Math.max(0.3, e.snd.pcm.peak); // normalise quiet sounds so their shape stays readable
    const played = playheads ? Math.max(...playheads) : -1;
    for (let i = 0; i < n; i++) {
      const x = i * 2;
      const ph = Math.max(0.5, Math.pow(Math.min(1, peak[i] * norm), 0.8) * (mid - 1));
      const rh = Math.max(0.5, Math.pow(Math.min(1, rms[i] * norm), 0.8) * (mid - 1));
      const isPlayed = played >= 0 && x / w <= played;
      g.globalAlpha = isPlayed ? 0.55 : 0.28;
      g.fillStyle = col;
      g.fillRect(x, mid - ph, 1.4, ph * 2);
      g.globalAlpha = isPlayed ? 1 : 0.7;
      g.fillRect(x, mid - rh, 1.4, rh * 2);
    }
    g.globalAlpha = 1;
    if (playheads) {
      g.fillStyle = cssColor('var(--fg-0)', e.el);
      for (const p of playheads) g.fillRect(Math.round(p * w), 0, 1, hgt);
    }
  }

  // ---------------------------------------------------------------- playback
  let raf = 0;
  async function play(e) {
    // Resume/create the shared context synchronously inside the gesture, before any await.
    ctx.audio.context();
    if (!e.snd) { e.el.classList.add('is-loading'); try { e.snd = await loadSfx(ctx, e.asset); } finally { e.el.classList.remove('is-loading'); } if (ctx.disposed) return; drawCard(e); }
    if (!overlap.on) for (const v of [...e.voices]) v.stop();
    const v = voices.play(soundBuffer(e.snd), {
      tag: e,
      onended: () => { e.voices.delete(v); if (!e.voices.size) { e.el.classList.remove('playing'); drawCard(e); } syncVoices(); },
    });
    e.voices.add(v);
    e.el.classList.remove('flash'); void e.el.offsetWidth; e.el.classList.add('playing', 'flash');
    syncVoices();
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function syncVoices() {
    const n = voices.voices.size;
    stopBtn.disabled = n === 0;
    voiceMeter.textContent = n ? `${n} voice${n > 1 ? 's' : ''}` : '';
  }
  function tick() {
    raf = 0;
    let any = false;
    for (const e of flat) {
      if (!e.voices.size) continue;
      any = true;
      const dur = e.snd.pcm.duration;
      drawCard(e, [...e.voices].map((v) => Math.min(1, v.position() / dur)));
    }
    if (any) raf = requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------- focus & keyboard
  let focused = null;
  function focusCard(e, scroll = true) {
    if (!e) return;
    if (focused && focused !== e) focused.el.tabIndex = -1;
    focused = e;
    e.el.tabIndex = 0;
    e.el.focus({ preventScroll: !scroll });
    if (scroll) e.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const visible = () => flat.filter((e) => !e.el.hidden && !e.el.closest('[hidden]'));
  function move(dx, dy) {
    const vis = visible();
    if (!vis.length) return;
    if (!focused || !vis.includes(focused)) return focusCard(vis[0]);
    if (dx) { const i = vis.indexOf(focused); return focusCard(vis[Math.max(0, Math.min(vis.length - 1, i + dx))]); }
    const r0 = focused.el.getBoundingClientRect();
    const cx = r0.left + r0.width / 2;
    let best = null, bestScore = Infinity;
    for (const e of vis) {
      if (e === focused) continue;
      const r = e.el.getBoundingClientRect();
      const dyPx = dy > 0 ? r.top - r0.bottom : r0.top - r.bottom;
      if (dyPx < -2) continue;
      const score = dyPx * 4 + Math.abs(r.left + r.width / 2 - cx);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best) focusCard(best);
  }
  const keyMap = {
    ArrowRight: { fn: () => move(1, 0), desc: 'Next sound' },
    ArrowLeft: { fn: () => move(-1, 0), desc: 'Previous sound' },
    ArrowDown: { fn: () => move(0, 1), desc: 'Sound below' },
    ArrowUp: { fn: () => move(0, -1), desc: 'Sound above' },
    Space: { fn: () => { if (!focused) move(0, 0); if (focused) play(focused); }, desc: 'Play focused sound' },
    Enter: { fn: (ev) => { if (ev.target?.closest?.('a, button:not(.sb-card)')) return false; if (!focused) move(0, 0); if (focused) play(focused); } },
    'shift+Enter': () => focused && ctx.navigate(ctx.routes.asset(focused.asset, { in: 'sounds' })),
    o: { fn: () => focused && ctx.navigate(ctx.routes.asset(focused.asset, { in: 'sounds' })), desc: 'Open focused sound' },
    Escape: { fn: () => { if (!voices.playing) return false; voices.stopAll(); }, desc: 'Stop all sounds' },
    '/': { fn: () => { search.focus(); search.select(); }, desc: 'Filter sounds' },
    Home: () => focusCard(visible()[0]),
    End: () => { const v = visible(); focusCard(v[v.length - 1]); },
  };
  HOTKEYS.forEach((k, n) => {
    keyMap[k] = { fn: () => {
      const set = focused?.set || sections[0]?.set;
      const sec = sections.find((s) => s.set === set);
      const e = sec?.ordered.filter((x) => !x.el.closest('[hidden]'))[n] || null;
      if (e) { focusCard(e, true); play(e); }
    }, desc: n === 0 ? 'Play sound 1–10 of the focused set' : undefined };
  });
  ctx.keys(keyMap);

  // ---------------------------------------------------------------- filter
  function applyFilter() {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const e of flat) {
      const hay = `${e.meta.label} ${e.asset.name} ${categoryInfo(e.meta.category).label} ${SET_TITLE[e.set]} ${e.meta.description}`.toLowerCase();
      const ok = !q || q.split(/\s+/).every((w) => hay.includes(w));
      e.el.hidden = !ok;
      if (ok) shown++;
    }
    for (const row of body.querySelectorAll('.sb-row')) row.hidden = ![...row.querySelectorAll('.sb-card')].some((c) => !c.hidden);
    for (const sec of body.querySelectorAll('.sb-sec')) sec.hidden = ![...sec.querySelectorAll('.sb-row')].some((r) => !r.hidden);
    countEl.textContent = q ? `${shown} / ${flat.length}` : '';
    empty.hidden = shown > 0;
    requestAnimationFrame(() => { for (const e of flat) if (!e.el.hidden) drawCard(e); });
  }
  search.addEventListener('input', applyFilter);
  search.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); if (search.value) { search.value = ''; applyFilter(); } else search.blur(); }
    if (ev.key === 'ArrowDown' || ev.key === 'Enter') { ev.preventDefault(); const v = visible(); if (v[0]) focusCard(v[0]); }
  });

  // initial focus: ?focus=<asset id> when coming back from a detail page
  const focusId = ctx.params.focus || '';
  const initial = flat.find((e) => e.asset.id === focusId);
  requestAnimationFrame(() => {
    if (ctx.disposed) return;
    if (initial) focusCard(initial, true);
    else { focused = flat[0] || null; if (focused) focused.el.tabIndex = 0; }
  });

  return () => {
    cancelAnimationFrame(raf);
    offResize();
    voices.dispose();
  };
}

function setBlurb(set) {
  switch (set) {
    case 'menu': return 'Front-end bank, loaded at start-up and kept resident.';
    case 'race': return 'Loaded by the race loader; countdown, collisions, surfaces, pick-ups, results.';
    case 'shop': return 'Triggered on specific frames of the shop upgrade animations, played at 22 050 Hz.';
    case 'setup': return 'Test sample of the HMI SOS setup utility (SSETP.EXE), not the game.';
    case 'unused': return SFX_SETS.unused + ' — on the disc, never loaded by any program.';
    default: return '';
  }
}
