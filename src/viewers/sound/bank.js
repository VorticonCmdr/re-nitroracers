// AdLib instrument bank viewer (MELODIC.BNK / DRUM.BNK): instrument table, 2-operator patch anatomy
// (envelopes, waveforms, algorithm, OPL register bytes) and a playable audition keyboard driven by the
// same FM renderer as the song player, streamed in small chunks to the shared AudioContext.
import { loadBanks, bankUsage, GM_PROGRAMS, GM_DRUMS, noteName, isBlackKey, cssColor } from './shared.js';

const OPL_MULT = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];
const WAVE_NAMES = ['Sine', 'Half-sine', 'Abs-sine', 'Quarter-sine'];
const KEYMAP_LO = ['z', 's', 'x', 'd', 'c', 'v', 'g', 'b', 'h', 'n', 'j', 'm', ',', 'l', '.', ';', '/'];
const KEYMAP_HI = ['q', '2', 'w', '3', 'e', 'r', '5', 't', '6', 'y', '7', 'u', 'i', '9', 'o', '0', 'p'];

// ---------------------------------------------------------------- envelope maths (mirrors fm-synth.js)
const rateIndex = (R, keyCode, ksr) => (R === 0 ? 0 : Math.min(63, R * 4 + (ksr ? keyCode : keyCode >> 2)));
const rateScale = (ri) => ((4 + (ri & 3)) / 4) * Math.pow(2, (ri >> 2) - 1);
export function envelopeTimes(op, keyCode = 7) {
  const ra = rateIndex(op.attack, keyCode, op.ksr), rd = rateIndex(op.decay, keyCode, op.ksr), rr = rateIndex(op.release, keyCode, op.ksr);
  const slDb = op.sustainLevel === 15 ? 93 : op.sustainLevel * 3;
  return {
    attack: op.attack === 0 ? Infinity : ra >= 60 ? 0 : 2.826 / rateScale(ra),
    decay: rd === 0 ? Infinity : (slDb / 96) * (39.28 / rateScale(rd)),
    release: rr === 0 ? Infinity : 39.28 / rateScale(rr),          // full 96 dB
    slDb,
    sustained: op.sustain,
  };
}
const fmtMs = (s) => (!Number.isFinite(s) ? '∞' : s === 0 ? '0 ms' : s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`);

export async function renderBank(container, asset, ctx) {
  const { h, icon, button, onResize, svg, hex, clamp } = ctx.ui;
  const [banks, usage, { FmRenderer, OPL_RATE }, raw] = await Promise.all([
    loadBanks(ctx), bankUsage(ctx), import('../../audio/fm-synth.js'), ctx.data.readAsset(asset).then((r) => r.bytes),
  ]);
  if (ctx.disposed) return;
  const isDrum = asset.base.toUpperCase() === 'DRUM';
  const bank = isDrum ? banks.drum : banks.melodic;
  const use = isDrum ? usage.drums : usage.programs;
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const dataOff = dv.getUint32(16, true), nameOff = dv.getUint32(12, true);

  const insts = bank.instruments.filter(Boolean);
  const nonBlank = insts.filter((i) => !i.blank);
  const st = {
    showBlank: ctx.settings.get('sound.bank.showBlank', false),
    sel: ctx.settings.get(`sound.bank.sel.${asset.base}`, null),
    octave: null, velocity: 112,
  };
  if (st.sel == null || !bank.instruments[st.sel]) st.sel = (nonBlank.find((i) => use.has(i.index)) || nonBlank[0] || insts[0]).index;

  // ---------------------------------------------------------------- list
  const list = h('div.bnk-list', { role: 'listbox', tabindex: '0', 'aria-label': 'Instruments' });
  const blankBtn = button({ label: `Show blank (${insts.length - nonBlank.length})`, size: 'sm', pressed: st.showBlank, onClick: () => { st.showBlank = !st.showBlank; blankBtn.setPressed(st.showBlank); ctx.settings.set('sound.bank.showBlank', st.showBlank); renderList(); } });
  const side = h('div.bnk-side',
    h('div.bnk-side-head', h('div', h('div.bnk-side-title', isDrum ? 'Drum patches' : 'Melodic patches'), h('div.dim.bnk-side-sub', `${nonBlank.length} real · ${insts.length - nonBlank.length} “Blank” · ${nonBlank.filter((i) => use.has(i.index)).length} used by the test song`)), blankBtn),
    list);
  function renderList() {
    const rows = insts.filter((i) => st.showBlank || !i.blank || i.index === st.sel);
    list.replaceChildren(...rows.map((i) => {
      const u = use.get(i.index);
      return h('div.bnk-row', {
        role: 'option', 'aria-selected': String(i.index === st.sel), class: i.blank ? 'blank' : '', dataset: { index: i.index },
        on: { click: () => select(i.index) },
      },
      h('span.bnk-num.mono', String(i.index).padStart(3, '0')),
      h('div.bnk-row-main', h('div.bnk-name.mono', i.name || '—'), h('div.bnk-gm.dim', isDrum ? (GM_DRUMS[i.index] || '—') : GM_PROGRAMS[i.index])),
      u ? h('span.bnk-used', { attrs: { 'data-tip': `Used by TEST.HMI: ${u.notes} notes on ch ${[...u.channels].map((c) => c + 1).join(', ')}` } }, String(u.notes)) : null,
      !i.blank ? h('span.bnk-algtag', { attrs: { 'data-tip': i.connection === 'fm' ? 'FM (modulator → carrier)' : 'Additive (both operators audible)' } }, i.connection === 'fm' ? 'FM' : 'ADD') : null);
    }));
  }
  list.addEventListener('keydown', (e) => {
    const rows = [...list.querySelectorAll('.bnk-row')];
    const i = rows.findIndex((r) => Number(r.dataset.index) === st.sel);
    let j = null;
    if (e.key === 'ArrowDown') j = Math.min(rows.length - 1, i + 1);
    if (e.key === 'ArrowUp') j = Math.max(0, i - 1);
    if (e.key === 'Home') j = 0; if (e.key === 'End') j = rows.length - 1;
    if (j != null) { e.preventDefault(); e.stopPropagation(); select(Number(rows[j].dataset.index)); }
  });

  // ---------------------------------------------------------------- patch panel
  const panel = h('div.bnk-panel');
  let envDraws = [];
  const synth = createAuditionSynth(ctx, FmRenderer, OPL_RATE);
  const kb = createKeyboard();
  const scope = h('canvas.bnk-scope');
  const velIn = h('input.snd-range', { type: 'range', min: 1, max: 127, value: st.velocity, 'aria-label': 'Velocity', on: { input: () => { st.velocity = Number(velIn.value); velOut.textContent = String(st.velocity); } } });
  const velOut = h('span.snd-range-out.mono', String(st.velocity));
  const octOut = h('span.mono.bnk-oct');
  const audition = h('div.snd-panel.bnk-audition',
    h('div.snd-panel-head', h('span.snd-panel-title', 'Audition'),
      h('span.dim.snd-hint', { attrs: { 'data-tip': 'Lower octave: Z S X D C V G B H N J M · upper: Q 2 W 3 E R 5 T 6 Y 7 U · ← → change octave (while the keyboard has focus)' } }, 'click / drag the keys, or focus the keyboard and type'),
      h('div.bnk-aud-ctl',
        h('span.snd-ctl-k', 'Velocity'), velIn, velOut,
        button({ icon: 'chevronLeft', size: 'sm', title: 'Octave down', onClick: () => shiftOct(-1) }), octOut,
        button({ icon: 'chevronRight', size: 'sm', title: 'Octave up', onClick: () => shiftOct(1) }),
        button({ icon: 'play', label: 'Demo', size: 'sm', title: 'Play a short phrase with this patch', onClick: () => demo() }))),
    h('div.bnk-aud-body', kb.el, scope));
  const main = h('div.bnk-main', panel);
  const root = h('div.bnk', side, main);
  container.append(root);

  function select(i, focusRow = true) {
    st.sel = i;
    ctx.settings.set(`sound.bank.sel.${asset.base}`, i);
    for (const r of list.querySelectorAll('.bnk-row')) r.setAttribute('aria-selected', String(Number(r.dataset.index) === i));
    if (!list.querySelector(`[data-index="${i}"]`)) renderList();
    if (focusRow) list.querySelector(`[data-index="${i}"]`)?.scrollIntoView({ block: 'nearest' });
    const p = bank.instruments[i];
    synth.setPatch(p);
    if (st.octave == null || !kb.userOct) st.octave = defaultOctave(p);
    kb.setRange(st.octave * 12 + 12, isDrum && p.flag ? p.flag : null);
    octOut.textContent = `C${st.octave}`;
    renderPanel(p);
  }
  function defaultOctave(p) {
    if (isDrum) return clamp(Math.floor((p.flag || 48) / 12) - 2, 0, 6);
    const u = use.get(p.index);
    if (u && /BASS/i.test(p.name)) return 1;
    return 3;
  }
  function shiftOct(d) { st.octave = clamp(st.octave + d, 0, 7); kb.userOct = true; kb.setRange(st.octave * 12 + 12, isDrum ? bank.instruments[st.sel].flag : null); octOut.textContent = `C${st.octave}`; }

  function renderPanel(p) {
    const u = use.get(p.index);
    const recOff = dataOff + p.dataIndex * 30;
    const rec = raw.subarray(recOff, recOff + 30);
    const nameRec = raw.subarray(nameOff + p.index * 12, nameOff + p.index * 12 + 12);
    const tm = envelopeTimes(p.modulator), tc = envelopeTimes(p.carrier);
    const span = envSpan([tm, tc]);
    envDraws = [];
    panel.replaceChildren(
      h('div.bnk-head',
        h('div.bnk-big.mono', String(p.index).padStart(3, '0')),
        h('div.bnk-titles',
          h('div.snd-eyebrow', isDrum ? `GM drum key ${p.index} · ${GM_DRUMS[p.index] || 'non-GM key'}` : `Program ${p.index} · ${GM_PROGRAMS[p.index]}`),
          h('h2.snd-title.mono', p.name || '—', p.blank ? h('span.snd-flag', 'Blank') : null),
          h('div.bnk-badges',
            h('span.snd-chip', p.connection === 'fm' ? 'FM synthesis' : 'Additive synthesis'),
            h('span.snd-chip', `Feedback ${p.feedback}`),
            isDrum ? h('span.snd-chip', { attrs: { 'data-tip': 'Name-record flag byte: the note the driver sounds this drum at' } }, `sounded at ${noteName(p.flag)} (${p.flag})`) : null,
            u ? h('span.snd-chip.chip-good', `TEST song: ${u.notes} notes · ch ${[...u.channels].map((c) => c + 1).join(', ')}`) : h('span.snd-chip.dim', 'not used by the test song')))),
      h('div.bnk-alg-row', algorithmDiagram(p), h('div.bnk-c0',
        h('div.snd-ctl-k', 'Register C0'),
        h('div.bnk-reg.mono', `${hex(p.regC0)}h`),
        h('div.dim.bnk-reg-sub', `FB ${p.feedback} · CNT ${p.connection === 'fm' ? 0 : 1}`))),
      h('div.bnk-ops', opCard('Modulator', 'operator 1 — modulates the carrier’s phase (FM) or sounds itself (additive)', p.modulator, tm, span, p.connection === 'fm' ? 'mod' : 'car'),
        opCard('Carrier', 'operator 2 — the audible output', p.carrier, tc, span, 'car')),
      h('details.bnk-raw',
        h('summary', 'BNK record bytes'),
        h('div.bnk-raw-body.mono',
          h('div', h('span.dim', `name  @ 0x${hex(nameOff + p.index * 12, 4)}  `), [...nameRec].map((b) => hex(b)).join(' ')),
          h('div', h('span.dim', `data  @ 0x${hex(recOff, 4)}  `), [...rec].map((b, k) => h('span', { class: k < 2 ? 'b-hdr' : k < 15 ? 'b-mod' : k < 28 ? 'b-car' : 'b-wave' }, hex(b) + ' '))),
          h('div.dim', 'percussive · voice │ modulator ×13 │ carrier ×13 │ waveforms — fields: ksl mult fb ar sl eg dr rr tl am vib ksr cnt'))));
    panel.firstChild.after(audition); // audition right under the patch title, anatomy below
  }

  function opCard(title, sub, op, t, span, role) {
    const regs = { 0x20: (op.am << 7) | (op.vib << 6) | (op.sustain << 5) | (op.ksr << 4) | op.mult, 0x40: (op.ksl << 6) | op.totalLevel, 0x60: (op.attack << 4) | op.decay, 0x80: (op.sustainLevel << 4) | op.release, 0xe0: op.waveform };
    const env = h('canvas.bnk-env');
    const cell = (k, v, tip) => h('div.bnk-p', { attrs: { 'data-tip': tip || null } }, h('div.bnk-pk', k), h('div.bnk-pv.mono', v));
    const card = h('div.bnk-op', { class: `op-${role}` },
      h('div.bnk-op-head', h('span.bnk-op-title', title), h('span.dim.bnk-op-sub', sub)),
      h('div.bnk-env-wrap', env, h('div.bnk-env-legend.mono',
        h('span', `A ${fmtMs(t.attack)}`), h('span', `D ${fmtMs(t.decay)}`), h('span', t.sustained ? `S −${t.slDb} dB` : 'no sustain'), h('span', `R ${fmtMs(t.release)}`))),
      h('div.bnk-op-grid',
        h('div.bnk-wave', waveGlyph(op.waveform), h('div', h('div.bnk-pk', 'Waveform'), h('div.bnk-pv', `${op.waveform} · ${WAVE_NAMES[op.waveform]}`))),
        cell('Multiplier', `×${OPL_MULT[op.mult]}`, `MULT ${op.mult}: frequency = note × ${OPL_MULT[op.mult]}`),
        cell('Total level', `${op.totalLevel} · ${op.totalLevel ? `−${(op.totalLevel * 0.75).toFixed(2)}` : '0'} dB`, 'TL: attenuation in 0.75 dB steps'),
        cell('Key scaling', op.ksl ? ['', '3 dB/oct', '1.5 dB/oct', '6 dB/oct'][op.ksl] : 'off', 'KSL: level drops toward higher notes'),
        cell('Attack', `${op.attack} · ${fmtMs(t.attack)}`, 'AR: 0–15, time to full level (at C4)'),
        cell('Decay', `${op.decay} · ${fmtMs(t.decay)}`, 'DR: time to fall to the sustain level'),
        cell('Sustain level', `${op.sustainLevel} · −${t.slDb} dB`, 'SL: 3 dB steps (15 = −93 dB)'),
        cell('Release', `${op.release} · ${fmtMs(t.release)}`, 'RR: time to fall silent after key-off'),
        cell('EG type', op.sustain ? 'sustained' : 'percussive', 'EGT: hold at the sustain level while the key is down, or decay straight into release'),
        cell('Flags', [op.am && 'AM', op.vib && 'VIB', op.ksr && 'KSR'].filter(Boolean).join(' · ') || '—', 'AM = tremolo, VIB = vibrato, KSR = envelope speeds up with pitch')),
      h('div.bnk-regs.mono', Object.entries(regs).map(([r, v]) => h('span.bnk-regbyte', { attrs: { 'data-tip': { 32: 'AM VIB EGT KSR MULT', 64: 'KSL TL', 96: 'AR DR', 128: 'SL RR', 224: 'waveform' }[r] } }, h('span.dim', `${hex(Number(r))}h `), hex(v)))));
    const redraw = () => drawEnvelope(env, op, t, span, role);
    envDraws.push(redraw);
    requestAnimationFrame(redraw);
    return card;
  }

  function envSpan(ts) {
    let m = 0.2;
    for (const t of ts) {
      const a = Number.isFinite(t.attack) ? t.attack : 0;
      const d = Number.isFinite(t.decay) ? Math.min(t.decay, 2.5) : 0.6;
      const r = Number.isFinite(t.release) ? Math.max(0.15, Math.min(t.release * 0.6, 2.5)) : 1.2;
      m = Math.max(m, a + d + (t.sustained ? 0.4 : 0) + r);
    }
    return Math.min(6, m);
  }

  function drawEnvelope(c, op, t, span, role) {
    const w = c.clientWidth, hh = c.clientHeight;
    if (!w || !hh) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr);
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const col = cssColor(role === 'car' ? 'var(--accent)' : 'var(--cyan)', c);
    const grid = cssColor('var(--line)', c), txt = cssColor('var(--fg-3)', c);
    const RANGE = 48, L = 30, B = 14;
    const pw = w - L - 4, ph = hh - B - 6;
    const xOf = (s) => L + (s / span) * pw, yOf = (db) => 4 + Math.min(1, db / RANGE) * ph;
    g.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace'; g.textBaseline = 'middle';
    for (let db = 0; db <= RANGE; db += 12) { g.fillStyle = grid; g.fillRect(L, Math.round(yOf(db)) + 0.5, pw, 1); g.fillStyle = txt; g.fillText(db ? `−${db}` : '0 dB', 2, yOf(db)); }
    const step = span > 3 ? 1 : span > 1.2 ? 0.5 : span > 0.5 ? 0.2 : 0.1;
    g.textBaseline = 'alphabetic';
    for (let s = 0; s <= span + 1e-6; s += step) { g.fillStyle = grid; g.fillRect(Math.round(xOf(s)) + 0.5, 4, 1, ph); if (xOf(s) < w - 28) { g.fillStyle = txt; g.fillText(s === 0 ? '0' : s < 1 ? `${Math.round(s * 1000)} ms` : `${+s.toFixed(1)} s`, xOf(s) + 2, hh - 2); } }
    // simulate in dB (same equations as fm-synth.js), key-off after attack+decay+hold
    const pts = [];
    const N = 400, dt = span / N;
    const keyOff = (Number.isFinite(t.attack) ? t.attack : 0) + (Number.isFinite(t.decay) ? Math.min(t.decay, 2.5) : 0.6) + (t.sustained ? 0.4 : 0);
    let env = 96, phase = op.attack === 0 ? 'off' : t.attack === 0 ? 'dec' : 'att';
    if (phase === 'dec') env = 0;
    const att = Number.isFinite(t.attack) && t.attack > 0 ? 6.87 / t.attack : 0;
    const dec = Number.isFinite(t.decay) && t.slDb ? t.slDb / t.decay : 0;
    const rel = Number.isFinite(t.release) ? 96 / t.release : 0;
    let offAt = null;
    for (let i = 0; i <= N; i++) {
      const s = i * dt;
      pts.push([s, env]);
      if (phase !== 'off' && phase !== 'rel' && s >= keyOff) { phase = 'rel'; offAt = s; }
      if (phase === 'att') { env -= env * att * dt + 0.005; if (env <= 0.05) { env = 0; phase = 'dec'; } }
      else if (phase === 'dec') { env += dec * dt; if (env >= t.slDb) { env = t.slDb; phase = op.sustain ? 'sus' : 'rel'; if (!op.sustain && offAt == null) offAt = s; } }
      else if (phase === 'rel') { env = Math.min(96, env + rel * dt); }
    }
    g.beginPath();
    pts.forEach(([s, db], i) => (i ? g.lineTo(xOf(s), yOf(db)) : g.moveTo(xOf(s), yOf(db))));
    g.lineTo(xOf(span), yOf(RANGE)); g.lineTo(xOf(0), yOf(RANGE)); g.closePath();
    g.globalAlpha = 0.16; g.fillStyle = col; g.fill(); g.globalAlpha = 1;
    g.beginPath();
    pts.forEach(([s, db], i) => (i ? g.lineTo(xOf(s), yOf(db)) : g.moveTo(xOf(s), yOf(db))));
    g.strokeStyle = col; g.lineWidth = 1.75; g.stroke();
    if (offAt != null && op.sustain) { g.setLineDash([3, 3]); g.strokeStyle = txt; g.beginPath(); g.moveTo(xOf(offAt) + 0.5, 4); g.lineTo(xOf(offAt) + 0.5, 4 + ph); g.stroke(); g.setLineDash([]); g.fillStyle = txt; const lw = g.measureText('key off').width; g.fillText('key off', xOf(offAt) + 3 + lw > w ? xOf(offAt) - lw - 3 : xOf(offAt) + 3, 14); }
  }

  function waveGlyph(wf) {
    const pts = [];
    for (let i = 0; i <= 64; i++) {
      const ph = (i / 64) * 2;              // two cycles
      const idx = (ph % 1) * 1024 | 0;
      const s = Math.sin((ph % 1) * 2 * Math.PI);
      const v = wf === 0 ? s : wf === 1 ? (idx < 512 ? s : 0) : wf === 2 ? Math.abs(s) : (idx & 256) ? 0 : Math.abs(s);
      pts.push(`${(i / 64) * 44 + 2},${15 - v * 11}`);
    }
    return svg('svg', { viewBox: '0 0 48 30', width: 48, height: 30, class: 'bnk-wave-svg' },
      svg('line', { x1: 2, y1: 15, x2: 46, y2: 15, class: 'axis' }),
      svg('polyline', { points: pts.join(' ') }));
  }

  function algorithmDiagram(p) {
    const fm = p.connection === 'fm';
    const box = (x, y, label, cls) => [svg('rect', { x, y, width: 78, height: 34, rx: 6, class: `alg-box ${cls}` }), svg('text', { x: x + 39, y: y + 21, 'text-anchor': 'middle', class: 'alg-t' }, label)];
    const arrow = (x1, y1, x2, y2) => svg('path', { d: `M${x1} ${y1} L${x2} ${y2}`, class: 'alg-line', 'marker-end': 'url(#alg-arrow)' });
    const fb = p.feedback ? [svg('path', { d: 'M88 30 C 104 30, 104 6, 49 6 C 18 6, 18 18, 18 22', class: 'alg-line alg-fb', 'marker-end': 'url(#alg-arrow)' }), svg('text', { x: 98, y: 10, class: 'alg-s' }, `FB ${p.feedback}`)] : [];
    const defs = svg('defs', {}, svg('marker', { id: 'alg-arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, svg('path', { d: 'M0 0 L8 4 L0 8 z', class: 'alg-head' })));
    if (fm) {
      return svg('svg', { viewBox: '0 0 360 70', class: 'bnk-alg', role: 'img', 'aria-label': 'FM: modulator modulates carrier' }, defs,
        box(10, 22, 'Modulator', 'mod'), arrow(88, 39, 138, 39), svg('text', { x: 113, y: 33, 'text-anchor': 'middle', class: 'alg-s' }, 'phase'),
        box(140, 22, 'Carrier', 'car'), arrow(218, 39, 268, 39), svg('text', { x: 300, y: 43, class: 'alg-t' }, 'out'), fb);
    }
    return svg('svg', { viewBox: '0 0 360 70', class: 'bnk-alg', role: 'img', 'aria-label': 'Additive: modulator and carrier summed' }, defs,
      box(10, 22, 'Modulator', 'car'), box(140, 22, 'Carrier', 'car'),
      svg('circle', { cx: 252, cy: 39, r: 12, class: 'alg-box' }), svg('text', { x: 252, y: 44, 'text-anchor': 'middle', class: 'alg-t' }, '+'),
      svg('path', { d: 'M88 39 C 110 39, 110 62, 175 62 C 230 62, 240 56, 246 50', class: 'alg-line', 'marker-end': 'url(#alg-arrow)' }),
      arrow(218, 39, 239, 39), arrow(264, 39, 296, 39), svg('text', { x: 304, y: 43, class: 'alg-t' }, 'out'), fb);
  }

  // ---------------------------------------------------------------- keyboard widget
  function createKeyboard() {
    const el = h('div.bnk-kb', { tabindex: '0', role: 'group', 'aria-label': 'Audition keyboard' });
    const api = { el, base: 48, userOct: false, keys: new Map() };
    const down = new Map(); // pointerId|key -> note
    let mark = null;
    api.setRange = (base, markNote) => {
      api.base = base; mark = markNote;
      el.replaceChildren();
      api.keys.clear();
      const whites = [];
      for (let n = base; n < base + 36 + 1; n++) if (!isBlackKey(n)) whites.push(n);
      const ww = 100 / whites.length;
      let wi = 0;
      for (let n = base; n < base + 37; n++) {
        const black = isBlackKey(n);
        const k = h('div.bnk-key', { class: black ? 'black' : 'white', dataset: { note: n }, style: black ? { left: `calc(${wi * ww}% - ${ww * 0.3}%)`, width: `${ww * 0.6}%` } : { left: `${wi * ww}%`, width: `${ww}%` } },
          !black && n % 12 === 0 ? h('span.bnk-key-l', noteName(n)) : null,
          n === mark ? h('span.bnk-key-mark', { attrs: { 'data-tip': 'The drum’s native note (flag byte)' } }) : null);
        if (!black) wi++;
        api.keys.set(n, k);
        el.append(k);
      }
      // computer-key hints
      KEYMAP_LO.forEach((c, i) => { const k = api.keys.get(base + i); if (k) k.append(h('span.bnk-key-hint', c.toUpperCase())); });
      KEYMAP_HI.forEach((c, i) => { const k = api.keys.get(base + 12 + i); if (k && !k.querySelector('.bnk-key-hint')) k.append(h('span.bnk-key-hint', c.toUpperCase())); });
    };
    const on = (id, n) => { if (down.get(id) === n) return; off(id); down.set(id, n); api.keys.get(n)?.classList.add('down'); synth.noteOn(n, st.velocity); };
    const off = (id) => { const n = down.get(id); if (n == null) return; down.delete(id); if (![...down.values()].includes(n)) api.keys.get(n)?.classList.remove('down'); synth.noteOff(n); };
    const noteAt = (e) => { const k = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.bnk-key'); return k && el.contains(k) ? Number(k.dataset.note) : null; };
    el.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); el.focus(); el.setPointerCapture(e.pointerId); const n = noteAt(e); if (n != null) on(`p${e.pointerId}`, n); });
    el.addEventListener('pointermove', (e) => { if (!down.has(`p${e.pointerId}`)) return; const n = noteAt(e); if (n != null) on(`p${e.pointerId}`, n); });
    const up = (e) => off(`p${e.pointerId}`);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); shiftOct(e.key === 'ArrowLeft' ? -1 : 1); return; }
      const k = e.key.toLowerCase();
      let i = KEYMAP_LO.indexOf(k), n = null;
      if (i >= 0) n = api.base + i; else if ((i = KEYMAP_HI.indexOf(k)) >= 0) n = api.base + 12 + i;
      if (n == null) return;
      e.preventDefault();
      if (!e.repeat) { ctx.audio.context(); on(`k${k}`, n); }
    });
    el.addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (down.has(`k${k}`)) { e.preventDefault(); off(`k${k}`); } });
    el.addEventListener('blur', () => { for (const id of [...down.keys()]) off(id); });
    api.flash = (n, on2) => api.keys.get(n)?.classList.toggle('down', on2);
    return api;
  }

  let demoTimers = [];
  function demo() {
    ctx.audio.context();
    demoTimers.forEach(clearTimeout); demoTimers = [];
    const p = bank.instruments[st.sel];
    const b = isDrum ? (p.flag || 48) : st.octave * 12 + 12;
    const seq = isDrum ? [[0, 0], [250, 0], [500, 0], [625, 0], [875, 0]] : [[0, 0], [180, 4], [360, 7], [540, 12], [900, 7], [1080, 4], [1260, 0]];
    const len = isDrum ? 120 : 160;
    for (const [t, d] of seq) {
      demoTimers.push(setTimeout(() => { synth.noteOn(b + d, st.velocity); kb.flash(b + d, true); }, t));
      demoTimers.push(setTimeout(() => { synth.noteOff(b + d); kb.flash(b + d, false); }, t + (d === 0 && t === seq[seq.length - 1][0] ? 700 : len)));
    }
  }

  // scope
  let scopeRaf = 0;
  function drawScope() {
    scopeRaf = 0;
    const an = synth.analyser;
    const w = scope.clientWidth, hh = scope.clientHeight;
    if (!w || !hh) return;
    const dpr = window.devicePixelRatio || 1;
    if (scope.width !== Math.round(w * dpr)) { scope.width = Math.round(w * dpr); scope.height = Math.round(hh * dpr); }
    const g = scope.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    g.fillStyle = cssColor('var(--line)', scope); g.fillRect(0, hh / 2, w, 1);
    if (an) {
      const buf = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(buf);
      // trigger on a rising zero crossing for a stable picture
      let s0 = 0; for (let i = 1; i < buf.length / 2; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { s0 = i; break; }
      const n = Math.min(buf.length - s0, 1024);
      g.beginPath();
      for (let i = 0; i < n; i++) { const x = (i / n) * w, y = hh / 2 - buf[s0 + i] * hh * 0.9; i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.strokeStyle = cssColor('var(--accent)', scope); g.lineWidth = 1.5; g.stroke();
    }
    if (synth.running) scopeRaf = requestAnimationFrame(drawScope);
  }
  synth.onstart = () => { if (!scopeRaf) scopeRaf = requestAnimationFrame(drawScope); };

  const offResize = onResize(panel, () => envDraws.forEach((f) => f()));

  renderList();
  select(st.sel);
  requestAnimationFrame(drawScope);
  ctx.setInspector([{ title: 'Bank', rows: [
    { label: 'Format', value: `${bank.format} v${bank.version}` },
    { label: 'Instruments', value: `${bank.numInstruments} (${bank.numUsed} used flag)`, mono: true },
    { label: 'Real patches', value: nonBlank.length, mono: true },
    { label: 'Record', value: '2 × 13 operator bytes + waveforms (30 B)' },
    { label: 'Loaded by', value: isDrum ? 'SOS MIDI driver: percussion (ch 10) by key' : 'SOS MIDI driver: programs 0–127' },
    { label: 'Test song', value: h('a.link', { href: ctx.routes.asset('TEST.HMI') }, 'TEST.HMI') },
  ] }]);
  ctx.keys({
    j: { fn: () => step(1), desc: 'Next patch' },
    k: { fn: () => step(-1), desc: 'Previous patch' },
  });
  function step(d) {
    const rows = [...list.querySelectorAll('.bnk-row')];
    const i = rows.findIndex((r) => Number(r.dataset.index) === st.sel);
    const j = clamp(i + d, 0, rows.length - 1);
    select(Number(rows[j].dataset.index));
  }

  return () => {
    demoTimers.forEach(clearTimeout);
    cancelAnimationFrame(scopeRaf);
    offResize();
    synth.dispose();
  };
}

/**
 * Streaming audition synth: one FmRenderer with a fake endless song; note events are injected live and
 * 1024-sample chunks are scheduled ~60 ms ahead as AudioBufferSourceNodes through an AnalyserNode.
 */
function createAuditionSynth(ctx, FmRenderer, OPL_RATE) {
  const CH = 1024;
  const fakeSong = { tracks: [], ticksPerSecond: 120, duration: 24 * 3600 };
  let r = null, timer = 0, next = 0, release = null, idle = 0, analyser = null, gainNode = null;
  const api = {
    running: false, analyser: null, onstart: null,
    setPatch(p) {
      allOff();
      r = new FmRenderer(fakeSong, { melodic: { instruments: [p] }, drum: null }, { tail: 0, gain: 0.35 });
      r.ch[0].program = 0;
      r.ch[0].volume = 127;
    },
    noteOn(note, vel = 112) {
      if (!r) return;
      ensure();
      r._event({ type: 'noteOn', channel: 0, note, velocity: vel });
      idle = 0;
    },
    noteOff(note) { if (r) r._event({ type: 'noteOff', channel: 0, note, velocity: 0 }); },
    dispose() { stop(); if (release) { const x = release; release = null; x(); } try { analyser?.disconnect(); gainNode?.disconnect(); } catch { /* */ } },
  };
  function allOff() { if (r) for (const v of r.voices) if (v.active) { v.released = true; v.mod.keyOff(); v.car.keyOff(); } }
  function ensure() {
    const ac = ctx.audio.context();
    if (!analyser) {
      analyser = ac.createAnalyser(); analyser.fftSize = 2048;
      gainNode = ac.createGain(); gainNode.connect(ctx.audio.output);
      analyser.connect(gainNode);
      api.analyser = analyser;
    }
    if (!release) release = ctx.audio.claim({ id: 'sound.bank', stop: () => { release = null; allOff(); stop(); } });
    if (!api.running) {
      api.running = true;
      next = ac.currentTime + 0.02;
      timer = setInterval(pump, 15);
      pump();
      api.onstart?.();
    }
  }
  function pump() {
    const ac = ctx.audio.context();
    if (next < ac.currentTime) next = ac.currentTime + 0.01;
    while (next < ac.currentTime + 0.06) {
      const s = r.render(CH);
      const buf = new AudioBuffer({ length: CH, numberOfChannels: 1, sampleRate: OPL_RATE });
      buf.copyToChannel(s, 0);
      const src = ac.createBufferSource();
      src.buffer = buf; src.connect(analyser); src.start(next);
      src.onended = () => src.disconnect();
      next += CH / OPL_RATE;
    }
    if (!r.voices.some((v) => v.active)) { if (++idle > 30) stop(); } else idle = 0;
  }
  function stop() {
    clearInterval(timer); timer = 0; api.running = false;
    if (release) { const x = release; release = null; x(); }
  }
  return api;
}
