/**
 * AdLib instrument bank (.BNK, "ADLIB-"), as shipped with HMI SOS: MELODIC.BNK and DRUM.BNK.
 * Layout (verified on both files, 5404 bytes each = 28 + 128*12 + 128*30):
 *
 *   header (28 bytes):
 *     u8 verMajor, u8 verMinor (0,0)  char[6] "ADLIB-"  u16 numUsed (127)  u16 numInstruments (127)
 *     u32 nameOffset (0x1C)  u32 dataOffset (0x61C)  u8 pad[8]
 *   name records, 12 bytes each, 128 of them:
 *     u16 dataIndex, u8 flag, char[9] name (NUL padded)
 *       MELODIC: flag = 10 for every entry (meaning unknown), names "Blank" for unused programs.
 *       DRUM:    flag = MIDI note the drum patch is sounded at (Kick 35, Snare 60, clshat97 97,
 *                Opnhat96 96, Toms 48/51/54, Crashcym 40) - record index = GM drum key.
 *   instrument data, 30 bytes each:
 *     u8 percussive, u8 voiceNumber,
 *     operator[2] (modulator, carrier), 13 bytes each, every field one byte:
 *       ksl, mult, feedback, attack, sustainLevel, egType(sustain), decay, release,
 *       totalLevel, am, vib, ksr, connection
 *     u8 modWaveform, u8 carWaveform
 *   Feedback/connection are taken from the modulator record. In these files the modulator's
 *   connection byte is 0 for every melodic patch and the carrier's is 1 (the carrier copy is
 *   always the complement, and its feedback byte is junk: 6 or 62). We read connection = mod byte
 *   with 0 = FM (modulator -> carrier), 1 = additive; this matches the modulator TLs (25..39 dB of
 *   attenuation vs. 0..9 on the carrier - typical FM patches). AdPlug's ROL/BNK reader uses the
 *   inverse convention for AdLib's own banks; see docs/findings/audio.md (inferred).
 */

const OP_FIELDS = ['ksl', 'mult', 'feedback', 'attack', 'sustainLevel', 'sustain', 'decay', 'release', 'totalLevel', 'am', 'vib', 'ksr', 'connection'];

function readOp(b, o, wave) {
  const op = {};
  OP_FIELDS.forEach((k, i) => { op[k] = b[o + i]; });
  op.waveform = wave & 3;
  op.sustain = !!op.sustain; op.am = !!op.am; op.vib = !!op.vib; op.ksr = !!op.ksr;
  op.mult &= 15; op.ksl &= 3; op.attack &= 15; op.decay &= 15; op.sustainLevel &= 15; op.release &= 15; op.totalLevel &= 63;
  return op;
}

/** OPL2 register bytes for one operator (0x20/0x40/0x60/0x80/0xE0 groups). */
export function operatorRegisters(op) {
  return {
    reg20: (op.am << 7) | (op.vib << 6) | (op.sustain << 5) | (op.ksr << 4) | op.mult,
    reg40: (op.ksl << 6) | op.totalLevel,
    reg60: (op.attack << 4) | op.decay,
    reg80: (op.sustainLevel << 4) | op.release,
    regE0: op.waveform,
  };
}

/**
 * @param {Uint8Array} bytes
 * @param {{invertConnection?: boolean}} [opts]
 * @returns {{ format:string, version:string, numUsed:number, numInstruments:number,
 *   instruments: Array<{ index:number, name:string, flag:number, dataIndex:number, percussive:boolean,
 *     voice:number, modulator:object, carrier:object, feedback:number, connection:'fm'|'additive',
 *     regC0:number, blank:boolean }> }}  instruments[i] = program / drum key i.
 */
export function parseBnk(bytes, opts = {}) {
  const sig = String.fromCharCode(...bytes.subarray(2, 8));
  if (sig !== 'ADLIB-') throw new Error('not an AdLib BNK');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numUsed = dv.getUint16(8, true), numInstruments = dv.getUint16(10, true);
  const nameOff = dv.getUint32(12, true), dataOff = dv.getUint32(16, true);
  const count = Math.floor((dataOff - nameOff) / 12);
  const instruments = [];
  for (let i = 0; i < count; i++) {
    const r = nameOff + i * 12;
    const dataIndex = dv.getUint16(r, true);
    const flag = bytes[r + 2];
    let name = '';
    for (let k = 3; k < 12 && bytes[r + k]; k++) name += String.fromCharCode(bytes[r + k]);
    const d = dataOff + dataIndex * 30;
    if (d + 30 > bytes.length) continue;
    const modulator = readOp(bytes, d + 2, bytes[d + 28]);
    const carrier = readOp(bytes, d + 15, bytes[d + 29]);
    const feedback = modulator.feedback & 7;
    let cnt = modulator.connection & 1;
    if (opts.invertConnection) cnt ^= 1;
    instruments[i] = {
      index: i, name, flag, dataIndex,
      percussive: !!bytes[d], voice: bytes[d + 1],
      modulator, carrier, feedback,
      connection: cnt ? 'additive' : 'fm',
      regC0: (feedback << 1) | cnt,
      blank: name === 'Blank' || (carrier.totalLevel >= 63 && (cnt === 0 || modulator.totalLevel >= 63)),
    };
  }
  return { format: 'AdLib BNK', version: `${bytes[0]}.${bytes[1]}`, numUsed, numInstruments, instruments };
}
