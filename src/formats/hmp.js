/**
 * HMI Sound Operating System music: .HMP ("HMIMIDIP013195") and .HMI ("HMI-MIDISONG061595").
 * Full layout in docs/findings/audio.md. Dependency-free; Node + browser.
 *
 * HMP (verified on TEST.HMP):
 *   0x00 char[14] "HMIMIDIP013195" (old variant "HMIMIDIP" + zeros has a 0x308-byte header)
 *   0x20 u32 file length (excl. 13 trailing zero bytes)    0x30 u32 track count
 *   0x34 u32 192 (ticks per quarter at 120 bpm)              0x38 u32 tempo: ticks per second (120)
 *   0x3C u32 song length in seconds                           0x40 u32 priority[16]
 *   0x80 u32 device[32][5] per track (0xA002 = OPL FM, 0xA000 = General MIDI, 0 = end of list)
 *   0x388 tracks: { u32 index, u32 chunkLen (incl. this 12-byte header), u32 channel, data }
 *   data: (delta, event)*; delta = HMP VLQ: 7-bit groups LEAST significant first, the LAST byte
 *   has bit 7 SET. Events are normal MIDI with running status; FF meta; FF 2F ends the track.
 *
 * HMI (verified on TEST.HMI):
 *   0x00 char[18] "HMI-MIDISONG061595"   0xD4 u16 tempo (120 = ticks per second)
 *   0xE4 u16 track count                 0xE8 u32 offset of track-offset table (0x172)
 *   track: "HMI-MIDITRACK", +0x57 u32 header length (data start), +0x79 u16 channel,
 *          +0x99 u16 device[≤8] (0 = end), +0xB0.. FF 01 len name (e.g. "[FGU]SYN BASS 1")
 *   data: delta VLQ (standard MIDI: big-endian groups, continuation bit), then events; the first
 *   delta precedes the first event. Note-on (0x9n) is followed by a VLQ note DURATION; there are
 *   no note-off events. 0xFE xx are HMI private events (FE 10: skip byte[4]+9, FE 15: skip 8,
 *   others: skip 4). Running status applies.
 */

export const DEVICE_NAMES = {
  0xa000: 'General MIDI', 0xa001: 'MPU-401', 0xa002: 'OPL2 FM', 0xa004: 'MT-32',
  0xa008: 'AWE32', 0xa009: 'OPL3 FM', 0xa00a: 'Gravis UltraSound',
};
export const DEVICE_FM = 0xa002;

const td = (bytes, o, n) => {
  let s = '';
  for (let i = 0; i < n && o + i < bytes.length; i++) s += String.fromCharCode(bytes[o + i]);
  return s;
};

/** Identify an HMI song buffer: 'HMP' | 'HMI' | null. */
export function detectHmiSong(bytes) {
  if (td(bytes, 0, 8) === 'HMIMIDIP') return 'HMP';
  if (td(bytes, 0, 12) === 'HMI-MIDISONG') return 'HMI';
  return null;
}

/** Parse either format. */
export function parseHmiSong(bytes) {
  const f = detectHmiSong(bytes);
  if (f === 'HMP') return parseHmp(bytes);
  if (f === 'HMI') return parseHmi(bytes);
  throw new Error('not an HMI song (HMP/HMI)');
}

function dataLen(st) {
  const hi = st & 0xf0;
  return hi === 0xc0 || hi === 0xd0 ? 1 : 2;
}

function makeEvent(st, d1, d2) {
  const channel = st & 15;
  switch (st & 0xf0) {
    case 0x80: return { type: 'noteOff', channel, note: d1, velocity: d2 };
    case 0x90: return d2 ? { type: 'noteOn', channel, note: d1, velocity: d2 } : { type: 'noteOff', channel, note: d1, velocity: 0 };
    case 0xa0: return { type: 'keyPressure', channel, note: d1, value: d2 };
    case 0xb0: return { type: 'controller', channel, controller: d1, value: d2 };
    case 0xc0: return { type: 'program', channel, program: d1 };
    case 0xd0: return { type: 'channelPressure', channel, value: d1 };
    case 0xe0: return { type: 'pitchBend', channel, value: ((d2 << 7) | d1) - 8192 };
  }
  return null;
}

function finish(song) {
  const tps = song.ticksPerSecond;
  let maxTick = 0;
  for (const t of song.tracks) {
    t.events.sort((a, b) => a.tick - b.tick || (a.type === 'noteOff' ? -1 : 0) - (b.type === 'noteOff' ? -1 : 0));
    for (const e of t.events) { e.timeSec = e.tick / tps; if (e.tick > maxTick) maxTick = e.tick; }
    if (t.endTick > maxTick) maxTick = t.endTick;
  }
  song.lengthTicks = maxTick;
  song.duration = maxTick / tps;
  return song;
}

/** Parse an .HMP file. */
export function parseHmp(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (o) => dv.getUint32(o, true);
  const isNew = td(bytes, 8, 6) === '013195';
  const ntracks = u32(0x30);
  const song = {
    format: 'HMP',
    version: isNew ? '013195' : 'old',
    fileLength: u32(0x20),
    division: u32(0x34),
    ticksPerSecond: u32(0x38) || 120,
    bpm: 120,
    songLengthSec: u32(0x3c),
    tracks: [],
  };
  song.bpm = song.ticksPerSecond; // 60 ticks per quarter -> 120 tps = 120 bpm (0x34 = 192 is not used for timing)
  let p = isNew ? 0x388 : 0x308;
  for (let t = 0; t < ntracks && p + 12 <= bytes.length; t++) {
    const index = u32(p), len = u32(p + 4), channel = u32(p + 8);
    const devices = [];
    for (let i = 0; i < 5; i++) { const d = u32(0x80 + t * 20 + i * 4); if (!d) break; devices.push(d); }
    const track = { index, channel, devices, priority: t < 16 ? u32(0x40 + t * 4) : 0, name: '', events: [], endTick: 0 };
    let q = p + 12;
    const end = Math.min(bytes.length, p + len);
    let tick = 0, rs = 0;
    while (q < end) {
      let v = 0, sh = 0, c;
      do { c = bytes[q++]; v |= (c & 0x7f) << sh; sh += 7; } while (!(c & 0x80) && q < end);
      tick += v;
      let st = bytes[q];
      if (st & 0x80) { q++; if (st < 0xf0) rs = st; } else st = rs;
      if (st === 0xff) {
        const mt = bytes[q++];
        let ml = 0, mc; do { mc = bytes[q++]; ml = (ml << 7) | (mc & 0x7f); } while (mc & 0x80);
        const data = bytes.slice(q, q + ml); q += ml;
        if (mt === 0x2f) { track.endTick = tick; break; }
        if (mt === 0x03 && !track.name) track.name = td(data, 0, data.length);
        track.events.push({ tick, type: 'meta', metaType: mt, data });
        continue;
      }
      if (st === 0xf0 || st === 0xf7) {
        let ml = 0, mc; do { mc = bytes[q++]; ml = (ml << 7) | (mc & 0x7f); } while (mc & 0x80);
        track.events.push({ tick, type: 'sysex', data: bytes.slice(q, q + ml) }); q += ml; continue;
      }
      if (!(st & 0x80)) throw new Error(`HMP: no running status at 0x${q.toString(16)}`);
      const n = dataLen(st);
      const e = makeEvent(st, bytes[q], n === 2 ? bytes[q + 1] : 0);
      q += n;
      e.tick = tick;
      track.events.push(e);
      track.endTick = tick;
    }
    song.tracks.push(track);
    p += len;
  }
  return finish(song);
}

/** Parse an .HMI file (note-ons carry durations; note-offs are synthesised). */
export function parseHmi(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (o) => dv.getUint32(o, true), u16 = (o) => dv.getUint16(o, true);
  const ntracks = u16(0xe4);
  const tableOff = u32(0xe8) || 0x172;
  const song = { format: 'HMI', version: td(bytes, 12, 6), division: 60, ticksPerSecond: u16(0xd4) || 120, bpm: 120, tracks: [] };
  song.bpm = song.ticksPerSecond; // 60 ticks/quarter (wildmidi convention) -> bpm = tps
  const offs = [];
  for (let i = 0; i < ntracks; i++) offs.push(u32(tableOff + i * 4));
  for (let t = 0; t < ntracks; t++) {
    const p = offs[t];
    const end = t + 1 < ntracks ? offs[t + 1] : bytes.length;
    if (td(bytes, p, 13) !== 'HMI-MIDITRACK') throw new Error(`HMI: bad track header ${t}`);
    const hl = u32(p + 0x57);
    const devices = [];
    for (let i = 0; i < 8; i++) { const d = u16(p + 0x99 + i * 2); if (!d) break; devices.push(d); }
    const track = { index: t, channel: u16(p + 0x79), devices, priority: u16(p + 0x77), name: '', events: [], endTick: 0 };
    // track name: FF 01 len text inside the header
    for (let k = p + 0x80; k < p + hl - 2; k++) {
      if (bytes[k] === 0xff && bytes[k + 1] === 0x01 && k + 3 + bytes[k + 2] <= p + hl) { track.name = td(bytes, k + 3, bytes[k + 2]).replace(/\0.*$/, ''); break; }
    }
    let q = p + hl, rs = 0;
    const vlq = () => { let v = 0, c; do { c = bytes[q++]; v = (v << 7) | (c & 0x7f); } while (c & 0x80 && q < end); return v; };
    let tick = vlq();
    while (q < end) {
      let st = bytes[q];
      if (st === 0xfe) {
        const ty = bytes[q + 1];
        track.events.push({ tick, type: 'hmi', hmiType: ty, data: bytes.slice(q, q + 4) });
        if (ty === 0x10) q += bytes[q + 4] + 5; else if (ty === 0x15) q += 4;
        q += 4;
      } else {
        if (st & 0x80) { q++; if (st < 0xf0) rs = st; } else st = rs;
        if (st === 0xff) {
          const mt = bytes[q++]; const ml = vlq(); const data = bytes.slice(q, q + ml); q += ml;
          if (mt === 0x2f) { track.endTick = Math.max(track.endTick, tick); break; }
          track.events.push({ tick, type: 'meta', metaType: mt, data });
        } else if (st === 0xf0 || st === 0xf7) {
          const ml = vlq(); track.events.push({ tick, type: 'sysex', data: bytes.slice(q, q + ml) }); q += ml;
        } else {
          const n = dataLen(st);
          const e = makeEvent(st, bytes[q], n === 2 ? bytes[q + 1] : 0);
          q += n;
          e.tick = tick;
          track.events.push(e);
          if ((st & 0xf0) === 0x90) {
            const dur = vlq();
            if (e.type === 'noteOn') {
              e.duration = dur;
              track.events.push({ tick: tick + dur, type: 'noteOff', channel: e.channel, note: e.note, velocity: 0 });
              track.endTick = Math.max(track.endTick, tick + dur);
            }
          }
          track.endTick = Math.max(track.endTick, tick);
        }
      }
      if (q >= end) break;
      tick += vlq();
    }
    song.tracks.push(track);
  }
  return finish(song);
}

/** Does this track play on the given SOS device id (e.g. DEVICE_FM)? Tracks without a list play everywhere. */
export function trackPlaysOn(track, device) {
  return !track.devices || track.devices.length === 0 ? true : track.devices.includes(device);
}

/**
 * Flatten to a note list (for piano rolls): [{ track, channel, note, velocity, start, end }] in seconds,
 * sorted by start. Optional `device` filter.
 */
export function songNotes(song, { device } = {}) {
  const out = [];
  song.tracks.forEach((t, ti) => {
    if (device != null && !trackPlaysOn(t, device)) return;
    const open = new Map();
    for (const e of t.events) {
      const k = e.channel * 128 + e.note;
      if (e.type === 'noteOn') {
        if (open.has(k)) { const n = open.get(k); n.end = e.timeSec; out.push(n); }
        open.set(k, { track: ti, channel: e.channel, note: e.note, velocity: e.velocity, start: e.timeSec, end: e.timeSec });
      } else if (e.type === 'noteOff' && open.has(k)) {
        const n = open.get(k); n.end = e.timeSec; out.push(n); open.delete(k);
      }
    }
    for (const n of open.values()) { n.end = song.duration; out.push(n); }
  });
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Convert to a Standard MIDI File (type 1). Track 0 = tempo map (FF 51), then one MTrk per song
 * track. Timing: division = ticksPerSecond/2 at 120 bpm (exactly the HMI tick rate).
 * opts.device: only include tracks that play on this device (e.g. DEVICE_FM).
 * @returns {Uint8Array}
 */
export function toStandardMidi(song, opts = {}) {
  const tps = song.ticksPerSecond;
  let division = tps / 2, tempo = 500000;
  if (!Number.isInteger(division)) { division = tps; tempo = 1000000; }
  const chunks = [];
  const vlq = (arr, v) => {
    const s = [v & 0x7f];
    while ((v >>>= 7)) s.unshift((v & 0x7f) | 0x80);
    arr.push(...s);
  };
  const mtrk = (body) => {
    const h = [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255];
    chunks.push(Uint8Array.from(h), Uint8Array.from(body));
  };
  const tracks = song.tracks.filter((t) => opts.device == null || trackPlaysOn(t, opts.device));
  const hdr = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, ((tracks.length + 1) >> 8) & 255, (tracks.length + 1) & 255, (division >> 8) & 255, division & 255];
  chunks.push(Uint8Array.from(hdr));
  {
    const b = [];
    vlq(b, 0); b.push(0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255);
    const text = `${song.format} ${song.version || ''}`.trim();
    vlq(b, 0); b.push(0xff, 0x01, text.length, ...[...text].map((c) => c.charCodeAt(0)));
    vlq(b, 0); b.push(0xff, 0x2f, 0);
    mtrk(b);
  }
  for (const t of tracks) {
    const b = [];
    let last = 0;
    if (t.name) {
      const nm = [...t.name].map((c) => c.charCodeAt(0) & 0x7f);
      vlq(b, 0); b.push(0xff, 0x03); vlq(b, nm.length); b.push(...nm);
    }
    for (const e of t.events) {
      let bytes = null;
      const ch = e.channel & 15;
      switch (e.type) {
        case 'noteOn': bytes = [0x90 | ch, e.note, e.velocity]; break;
        case 'noteOff': bytes = [0x80 | ch, e.note, e.velocity & 0x7f]; break;
        case 'keyPressure': bytes = [0xa0 | ch, e.note, e.value]; break;
        case 'controller': bytes = [0xb0 | ch, e.controller, e.value]; break;
        case 'program': bytes = [0xc0 | ch, e.program]; break;
        case 'channelPressure': bytes = [0xd0 | ch, e.value]; break;
        case 'pitchBend': { const v = e.value + 8192; bytes = [0xe0 | ch, v & 0x7f, (v >> 7) & 0x7f]; break; }
        case 'meta': if (e.metaType !== 0x2f && e.metaType !== 0x51) { bytes = [0xff, e.metaType]; const l = []; vlq(l, e.data.length); bytes.push(...l, ...e.data); } break;
        case 'sysex': { bytes = [0xf0]; const l = []; vlq(l, e.data.length); bytes.push(...l, ...e.data); break; }
        default: break; // HMI private events are dropped
      }
      if (!bytes) continue;
      vlq(b, e.tick - last); last = e.tick;
      b.push(...bytes);
    }
    vlq(b, Math.max(0, (t.endTick || last) - last)); b.push(0xff, 0x2f, 0);
    mtrk(b);
  }
  let total = 0; for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
