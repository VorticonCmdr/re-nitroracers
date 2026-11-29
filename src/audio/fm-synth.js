/**
 * Compact 2-operator FM (OPL2-style) renderer for HMI songs + AdLib BNK patches.
 * Pure JS, no WebAudio: works in Node (offline verification) and in the browser.
 *
 * Model (approximation of the YM3812, not a cycle-exact emulation):
 *  - 9 voices (OPL2 melodic mode), oldest/quietest voice stolen when full.
 *  - per operator: 1024-entry sine table, the 4 OPL2 waveforms, MULT table, phase modulation of
 *    ±4 cycles at full modulator level (OPL: 13-bit output added to a 10-bit phase), feedback
 *    (prev+cur)·2^(fb-7) cycles, FM (mod->car) or additive connection.
 *  - envelope in dB: exponential attack, linear-in-dB decay/release, 3 dB SL steps, EG-type
 *    (sustaining vs. percussive), KSR rate scaling, KSL, TL 0.75 dB steps, AM (tremolo 3.7 Hz)
 *    and VIB (vibrato 6.1 Hz) per operator. Rates follow the OPL2 data-sheet time tables.
 *  - MIDI: note on/off, program change, CC7 volume, CC11 expression, CC64 sustain, CC121/123,
 *    pitch bend (RPN 0 range, default ±2 semitones), velocity. Volume curve: carrier attenuation
 *    += 40·log10(velocity/127 · volume/127 · expression/127) (GM-style).
 *  - channel 10 (index 9): DRUM.BNK patch indexed by key; it is sounded at the pitch stored in the
 *    bank's name-record flag byte (e.g. Kick -> note 35).
 */

export const OPL_RATE = 49716;
const MULT = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];
const KSL_TAB = [0, 9, 12, 13.875, 15, 16.125, 16.875, 17.625, 18, 18.75, 19.125, 19.5, 19.875, 20.25, 20.625, 21];
const KSL_DIV = [0, 2, 4, 1]; // KSL 1 = 3 dB/oct (half), 2 = 1.5 dB/oct (quarter), 3 = 6 dB/oct
const SIN = new Float32Array(1024);
for (let i = 0; i < 1024; i++) SIN[i] = Math.sin(((i + 0.5) / 1024) * 2 * Math.PI);

function wave(idx, wf) {
  idx &= 1023;
  const s = SIN[idx];
  switch (wf) {
    case 0: return s;
    case 1: return idx < 512 ? s : 0;
    case 2: return s < 0 ? -s : s;
    default: return (idx & 256) ? 0 : (s < 0 ? -s : s);
  }
}

// OPL2 data sheet: attack 0->100 % for AR=1 = 2826 ms, decay/release 0->96 dB for DR=1 = 39280 ms;
// every rate step halves the time, the 2 KSR sub-steps add 1/4.
function rateIndex(R, keyCode, ksr) {
  return R === 0 ? 0 : Math.min(63, R * 4 + (ksr ? keyCode : keyCode >> 2));
}
const rateScale = (ri) => ((4 + (ri & 3)) / 4) * Math.pow(2, (ri >> 2) - 1); // 1 at ri = 4

function blockFnum(freq) {
  let block = 0;
  let fnum = (freq * (1 << 20)) / OPL_RATE;
  while (fnum >= 1024 && block < 7) { block++; fnum /= 2; }
  return { block, fnum: Math.min(1023, Math.round(fnum)) };
}

const ENV_OFF = 0, ENV_ATT = 1, ENV_DEC = 2, ENV_SUS = 3, ENV_REL = 4;

class Operator {
  constructor() { this.phase = 0; this.env = 96; this.state = ENV_OFF; this.out1 = 0; this.out2 = 0; }
  setup(p, freq, sr) {
    this.p = p;
    const { block, fnum } = blockFnum(freq);
    const keyCode = (block << 1) | (fnum >> 9);
    this.inc = (freq * MULT[p.mult]) / sr; // cycles per sample
    const ra = rateIndex(p.attack, keyCode, p.ksr), rd = rateIndex(p.decay, keyCode, p.ksr), rr = rateIndex(p.release, keyCode, p.ksr);
    this.att = ra >= 60 ? Infinity : ra === 0 ? 0 : 6.87 / (2.826 / rateScale(ra)) / sr; // exp. attack coefficient
    this.dec = rd === 0 ? 0 : 96 / (39.28 / rateScale(rd)) / sr;                         // dB per sample
    this.rel = rr === 0 ? 0 : 96 / (39.28 / rateScale(rr)) / sr;
    this.sl = p.sustainLevel === 15 ? 93 : p.sustainLevel * 3;
    const kslBase = Math.max(0, KSL_TAB[fnum >> 6] - 6 * (7 - block));
    this.fixedDb = p.totalLevel * 0.75 + (p.ksl ? kslBase / KSL_DIV[p.ksl] : 0);
  }
  keyOn() {
    this.state = ENV_ATT; this.phase = 0;
    if (this.att === Infinity) { this.env = 0; this.state = ENV_DEC; }
    if (this.p.attack === 0) { this.state = ENV_OFF; this.env = 96; }
  }
  keyOff() { if (this.state !== ENV_OFF) this.state = ENV_REL; }
  stepEnv() {
    switch (this.state) {
      case ENV_ATT:
        this.env -= this.env * this.att + 1e-4;
        if (this.env <= 0.05) { this.env = 0; this.state = ENV_DEC; }
        break;
      case ENV_DEC:
        this.env += this.dec;
        if (this.env >= this.sl) { this.env = this.sl; this.state = this.p.sustain ? ENV_SUS : ENV_REL; }
        break;
      case ENV_SUS: break;
      case ENV_REL:
        this.env += this.rel;
        if (this.env >= 96) { this.env = 96; this.state = ENV_OFF; }
        break;
      default: break;
    }
  }
}

const dbToAmp = new Float32Array(1025); // 0..128 dB in 1/8 dB steps
for (let i = 0; i <= 1024; i++) dbToAmp[i] = Math.pow(10, -(i / 8) / 20);
const amp = (db) => (db >= 128 ? 0 : dbToAmp[(db * 8) | 0]);

class Voice {
  constructor() { this.mod = new Operator(); this.car = new Operator(); this.active = false; this.start = 0; }
}

/**
 * Incremental renderer. `render(n)` returns the next n mono samples (Float32Array).
 * @param song   parsed song from hmp.js
 * @param banks  { melodic, drum } parsed with bnk.js
 * @param opts   { sampleRate=49716, device=0xA002 (track filter, null = all tracks), maxVoices=9,
 *                 gain=0.3, tail=1.5 (s), vibratoCents=7, tremoloDb=1, bendRange=2 }
 */
export class FmRenderer {
  constructor(song, banks, opts = {}) {
    this.sr = opts.sampleRate || OPL_RATE;
    this.gain = opts.gain ?? 0.3;
    this.vibCents = opts.vibratoCents ?? 7;
    this.tremDb = opts.tremoloDb ?? 1;
    this.banks = banks;
    const device = opts.device === undefined ? 0xa002 : opts.device;
    const evs = [];
    song.tracks.forEach((t, ti) => {
      if (device != null && t.devices && t.devices.length && !t.devices.includes(device)) return;
      for (const e of t.events) if (e.channel !== undefined) evs.push({ ...e, track: ti });
    });
    evs.sort((a, b) => a.tick - b.tick || (a.type === 'noteOff' ? 0 : 1) - (b.type === 'noteOff' ? 0 : 1));
    this.events = evs;
    this.tps = song.ticksPerSecond;
    this.length = Math.ceil((song.duration + (opts.tail ?? 1.5)) * this.sr);
    this.pos = 0; this.ei = 0;
    this.voices = Array.from({ length: opts.maxVoices || 9 }, () => new Voice());
    this.ch = Array.from({ length: 16 }, () => ({ program: 0, volume: 100, expression: 127, bend: 0, bendRange: opts.bendRange ?? 2, sustain: false, rpn: 0x3fff }));
    this.peak = 0; this.stolen = 0; this.skipped = 0;
  }
  get done() { return this.pos >= this.length; }

  _patch(channel, note) {
    if (channel === 9) {
      const p = this.banks.drum && this.banks.drum.instruments[note];
      if (!p || p.blank) return null;
      return { p, note: p.flag > 0 && p.flag < 128 ? p.flag : note };
    }
    const p = this.banks.melodic && this.banks.melodic.instruments[this.ch[channel].program];
    if (!p || p.blank) return null;
    return { p, note };
  }
  _freq(v) {
    const c = this.ch[v.channel];
    return 440 * Math.pow(2, (v.pitch - 69 + (c.bend / 8192) * c.bendRange) / 12);
  }
  _volDb(v) {
    const c = this.ch[v.channel];
    const g = (v.velocity / 127) * (c.volume / 127) * (c.expression / 127);
    return g <= 0 ? 128 : Math.min(128, -40 * Math.log10(g));
  }
  _noteOn(e) {
    const pt = this._patch(e.channel, e.note);
    if (!pt) { this.skipped++; return; }
    // retrigger the same key on the same channel
    let v = this.voices.find((x) => x.active && x.channel === e.channel && x.key === e.note);
    if (!v) v = this.voices.find((x) => !x.active);
    if (!v) {
      // steal: released voices first (quietest), else oldest
      let best = null;
      for (const x of this.voices) {
        const rel = x.car.state === ENV_REL || x.released;
        const score = (rel ? 0 : 1e9) + (rel ? -x.car.env : x.start);
        if (!best || score < best.score) best = { x, score };
      }
      v = best.x; this.stolen++;
    }
    v.active = true; v.released = false; v.held = false;
    v.channel = e.channel; v.key = e.note; v.pitch = pt.note; v.velocity = e.velocity; v.track = e.track;
    v.patch = pt.p; v.start = this.pos; v.fm = pt.p.connection === 'fm'; v.fb = pt.p.feedback;
    const f = this._freq(v);
    v.mod.setup(pt.p.modulator, f, this.sr); v.car.setup(pt.p.carrier, f, this.sr);
    v.mod.out1 = v.mod.out2 = 0;
    v.mod.keyOn(); v.car.keyOn();
    v.volDb = this._volDb(v);
  }
  _noteOff(e) {
    for (const v of this.voices) {
      if (v.active && !v.released && v.channel === e.channel && v.key === e.note) {
        if (this.ch[e.channel].sustain) { v.held = true; continue; }
        v.released = true; v.mod.keyOff(); v.car.keyOff();
      }
    }
  }
  _retune(channel) {
    for (const v of this.voices) if (v.active && v.channel === channel) {
      const f = this._freq(v);
      v.mod.inc = (f * MULT[v.mod.p.mult]) / this.sr; v.car.inc = (f * MULT[v.car.p.mult]) / this.sr;
    }
  }
  _event(e) {
    const c = this.ch[e.channel];
    switch (e.type) {
      case 'noteOn': this._noteOn(e); break;
      case 'noteOff': this._noteOff(e); break;
      case 'program': c.program = e.program; break;
      case 'pitchBend': c.bend = e.value; this._retune(e.channel); break;
      case 'controller':
        switch (e.controller) {
          case 7: c.volume = e.value; this._revol(e.channel); break;
          case 11: c.expression = e.value; this._revol(e.channel); break;
          case 64:
            c.sustain = e.value >= 64;
            if (!c.sustain) for (const v of this.voices) if (v.active && v.channel === e.channel && v.held) { v.held = false; v.released = true; v.mod.keyOff(); v.car.keyOff(); }
            break;
          case 101: c.rpn = (c.rpn & 0x7f) | (e.value << 7); break;
          case 100: c.rpn = (c.rpn & 0x3f80) | e.value; break;
          case 6: if (c.rpn === 0) c.bendRange = e.value; break;
          case 121: c.volume = 100; c.expression = 127; c.bend = 0; c.sustain = false; break;
          case 120: case 123:
            for (const v of this.voices) if (v.active && v.channel === e.channel) { v.released = true; v.mod.keyOff(); v.car.keyOff(); }
            break;
          default: break;
        }
        break;
      default: break;
    }
  }
  _revol(channel) { for (const v of this.voices) if (v.active && v.channel === channel) v.volDb = this._volDb(v); }

  /** Render the next `n` samples (clamped to the song end). */
  render(n) {
    n = Math.min(n, this.length - this.pos);
    const out = new Float32Array(Math.max(0, n));
    const sr = this.sr, vibW = (6.1 / sr), tremW = (3.7 / sr);
    for (let i = 0; i < n; i++) {
      const t = this.pos;
      while (this.ei < this.events.length && this.events[this.ei].tick / this.tps * sr <= t) this._event(this.events[this.ei++]);
      // LFOs
      const vib = Math.pow(2, (this.vibCents / 1200) * Math.sin(2 * Math.PI * vibW * t));
      const trem = this.tremDb * 0.5 * (1 - Math.cos(2 * Math.PI * tremW * t));
      let acc = 0;
      for (const v of this.voices) {
        if (!v.active) continue;
        const m = v.mod, c = v.car;
        m.stepEnv(); c.stepEnv();
        if (c.state === ENV_OFF && (v.fm || m.state === ENV_OFF)) { v.active = false; continue; }
        // modulator
        const fbPhase = v.fb ? (m.out1 + m.out2) * Math.pow(2, v.fb - 7) : 0;
        const mDb = m.env + m.fixedDb + (m.p.am ? trem : 0) + (v.fm ? 0 : v.volDb);
        const mo = wave(((m.phase + fbPhase) * 1024) | 0, m.p.waveform) * amp(mDb);
        m.out2 = m.out1; m.out1 = mo;
        m.phase += m.inc * (m.p.vib ? vib : 1); if (m.phase >= 1) m.phase -= Math.floor(m.phase);
        // carrier
        const cDb = c.env + c.fixedDb + (c.p.am ? trem : 0) + v.volDb;
        const co = wave(((c.phase + (v.fm ? mo * 4 : 0)) * 1024) | 0, c.p.waveform) * amp(cDb);
        c.phase += c.inc * (c.p.vib ? vib : 1); if (c.phase >= 1) c.phase -= Math.floor(c.phase);
        acc += v.fm ? co : co + mo;
      }
      const s = acc * this.gain;
      const a = s < 0 ? -s : s; if (a > this.peak) this.peak = a;
      out[i] = s;
      this.pos++;
    }
    return out;
  }
}

/** Render a whole song synchronously. Returns { samples: Float32Array, sampleRate, peak, stolen, skipped }. */
export function renderSong(song, banks, opts = {}) {
  const r = new FmRenderer(song, banks, opts);
  const samples = r.render(r.length);
  return { samples, sampleRate: r.sr, peak: r.peak, stolen: r.stolen, skipped: r.skipped };
}
