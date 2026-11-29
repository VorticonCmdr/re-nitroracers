/**
 * Runtime type detection for Nitro Racers files (browser + Node, no deps).
 *
 *   guessFromName(path)          -> { ext, compressed, kind, label }   (no bytes needed)
 *   sniff(bytes, path?)          -> { kind, label, magic, info }       (bytes = DEcompressed data)
 *   describe(rawBytes, path)     -> name guess + decompress (if needed) + sniff
 *
 * `kind` is a short machine id the viewer can dispatch on; `label` is human text.
 * Sniffers marked (verified) were checked against every file of that kind in the
 * game; others are educated guesses - see docs/FINDINGS.md.
 */
import { decompress, isCompressed, uncompressedSize } from './lz.js';

/** Extension (upper-case, as on disk) -> what we believe it is. */
export const EXTENSIONS = {
  LB_: { kind: 'iff-image', label: 'IFF ILBM/PBM picture (DeluxePaint), LZSS-compressed' },
  AN_: { kind: 'lpf-anim', label: 'DeluxePaint Animation "LPF " (.ANM), LZSS-compressed' },
  SP_: { kind: 'sprites', label: 'Sprite set (8-bit frames w/h/hotspot), LZSS-compressed' },
  FN_: { kind: 'font', label: 'Bitmap font (256 sprite glyphs), LZSS-compressed' },
  BI_: { kind: 'path', label: 'AI racing line / waypoint list, LZSS-compressed' },
  DA_: { kind: 'data', label: 'Binary data (track grid map / collision masks), LZSS-compressed' },
  EX_: { kind: 'installshield', label: 'InstallShield-compressed installer file (not LZSS)' },
  GRD: { kind: 'grid-text', label: 'ASCII table of direction vectors (cos,sin pairs)' },
  RAW: { kind: 'pcm', label: 'Headerless 8-bit unsigned mono PCM sample' },
  TXT: { kind: 'text', label: 'Text' },
  CFG: { kind: 'text', label: 'Config text' },
  BKP: { kind: 'text', label: 'Config backup text' },
  INI: { kind: 'text', label: 'INI text' },
  BAT: { kind: 'text', label: 'DOS batch file' },
  HMP: { kind: 'hmp', label: 'HMI MIDI (HMP) music' },
  HMI: { kind: 'hmi', label: 'HMI MIDI song' },
  BNK: { kind: 'adlib-bank', label: 'AdLib/OPL instrument bank' },
  EXE: { kind: 'exe', label: 'DOS/Windows executable' },
  DLL: { kind: 'exe', label: 'Windows DLL' },
  '386': { kind: 'driver', label: 'HMI sound driver' },
  DRV: { kind: 'driver', label: 'Driver' },
  BMP: { kind: 'bmp', label: 'Windows bitmap' },
  ICO: { kind: 'ico', label: 'Windows icon' },
  PIF: { kind: 'binary', label: 'Windows program information file' },
  LIB: { kind: 'binary', label: 'InstallShield library' },
  INS: { kind: 'binary', label: 'InstallShield script' },
  BIN: { kind: 'cd-image', label: 'Raw CD image (2352-byte sectors)' },
  CUE: { kind: 'text', label: 'CUE sheet' },
};

export function splitName(p) {
  const name = String(p).split(/[\\/]/).pop();
  const dot = name.lastIndexOf('.');
  return { name, ext: dot >= 0 ? name.slice(dot + 1).toUpperCase() : '' };
}

export function guessFromName(p) {
  const { name, ext } = splitName(p);
  let e = EXTENSIONS[ext] || { kind: 'unknown', label: 'Unknown' };
  // Specific files whose extension alone says little (labels match docs/findings/tracks.md, sprites.md)
  const N = name.toUpperCase();
  if (N === 'CAR2CAR.DA_') e = { kind: 'collision', label: 'Car-vs-car collision zone masks (32 headings), LZSS-compressed' };
  else if (/^TRACK\d\d\.DA_$/.test(N)) e = { kind: 'data', label: 'Track logic layers (5 planes of 160×120 cells), LZSS-compressed' };
  else if (/^P_\d\d_0\d\.BI_$/.test(N)) e = { kind: 'path', label: 'AI racing line (waypoints), LZSS-compressed' };
  else if (ext === 'GRD') e = { kind: 'grid-text', label: 'Motion table (32 heading vectors, ASCII)' };
  return { name, ext, compressed: ext.endsWith('_') && ext !== 'EX_', ...e };
}

const le16 = (b, o) => b[o] | (b[o + 1] << 8);
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const ascii = (b, o, n) => { let s = ''; for (let i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; };
const hex = (b, n = 16) => Array.from(b.subarray(0, n), (x) => x.toString(16).padStart(2, '0')).join(' ');

/** Sprite container: either u16 count + u32 offsets[count] + frames, or bare frames. (verified, all 87 SP_ + 5 FN_ + CAR2CAR.DA_) */
export function parseFrameTable(b, headerBytes = 2, countOverride) {
  const n = countOverride ?? le16(b, 0);
  const base = headerBytes + 4 * n;
  if (n === 0 || base > b.length || le32(b, headerBytes) !== 0) return null;
  const frames = [];
  for (let i = 0; i < n; i++) {
    const o = base + le32(b, headerBytes + 4 * i);
    if (o + 8 > b.length) return null;
    const w = le16(b, o), h = le16(b, o + 2);
    const next = i + 1 < n ? base + le32(b, headerBytes + 4 * (i + 1)) : b.length;
    if (o + 8 + w * h !== next) return null;
    frames.push({ offset: o, w, h, x: le16(b, o + 4), y: le16(b, o + 6) });
  }
  return frames;
}

/** Bare concatenation of frames {u16 w,h,x,y; w*h bytes}. bytesPerRow(w) lets 2bpp masks reuse it. */
export function parseFrameSequence(b, bytesPerRow = (w) => w) {
  const frames = [];
  let o = 0;
  while (o + 8 <= b.length) {
    const w = le16(b, o), h = le16(b, o + 2);
    if (w === 0 && h === 0) return null;
    frames.push({ offset: o, w, h, x: le16(b, o + 4), y: le16(b, o + 6) });
    o += 8 + bytesPerRow(w) * h;
    if (frames.length > 100000) return null;
  }
  return o === b.length && frames.length ? frames : null;
}

/**
 * Identify decompressed content. `p` (path/name) refines ambiguous binary formats.
 */
export function sniff(b, p = '') {
  const { ext } = splitName(p);
  const magic = hex(b);
  const out = (kind, label, info = {}) => ({ kind, label, magic, info });
  if (b.length >= 12 && ascii(b, 0, 4) === 'FORM') {
    const type = ascii(b, 8, 4);
    const info = { formType: type, formLength: be32(b, 4) };
    if (ascii(b, 12, 4) === 'BMHD') Object.assign(info, { width: (b[20] << 8) | b[21], height: (b[22] << 8) | b[23], planes: b[28], compression: b[30] });
    return out('iff-image', `IFF ${type.trim()}${info.width ? ` ${info.width}x${info.height}x${info.planes}` : ''}`, info);
  }
  if (b.length >= 0x80 && ascii(b, 0, 4) === 'LPF ' && ascii(b, 16, 4) === 'ANIM') {
    return out('lpf-anim', `DPaint LPF anim ${le16(b, 20)}x${le16(b, 22)}, ${le32(b, 64)} frames @${le16(b, 68)} fps`, {
      width: le16(b, 20), height: le16(b, 22), lps: le16(b, 6), records: le32(b, 8), frames: le32(b, 64), fps: le16(b, 68),
    });
  }
  if (ascii(b, 0, 8) === 'HMIMIDIP') return out('hmp', 'HMI HMP MIDI');
  if (ascii(b, 0, 12) === 'HMI-MIDISONG') return out('hmi', 'HMI MIDI song');
  if (ascii(b, 2, 6) === 'ADLIB-') return out('adlib-bank', 'AdLib instrument bank');
  if (ascii(b, 0, 2) === 'MZ') return out('exe', 'MZ executable');
  if (ascii(b, 0, 2) === 'BM') return out('bmp', 'Windows BMP');

  if (ext === 'FN_' || ext === 'FN') {
    const frames = parseFrameTable(b, 2, 256);
    if (frames) return out('font', `Font: 256 glyphs, header ${b[0]}/${b[1]}`, { headerA: b[0], headerB: b[1], glyphs: frames.filter((f) => f.w * f.h).length });
  }
  if (ext === 'BI_' || ext === 'BI') {
    if (b.length % 8 === 0) return out('path', `Path: ${b.length / 8} points (x,y,a,b u16)`, { points: b.length / 8 });
  }
  if ((ext === 'DA_' || ext === 'DA') && b.length === 96000) {
    return out('track-grid', 'Track grid: 5 layers of 160x120 bytes (4x4-pixel cells of a 640x480 track)', { layers: 5, width: 160, height: 120 });
  }
  if (ext === 'DA_' || ext === 'DA') {
    const masks = parseFrameSequence(b, (w) => w); // w is already bytes/row (2bpp, 4 px/byte)
    if (masks) return out('mask-2bpp', `${masks.length} 2bpp masks (w = bytes per row)`, { frames: masks.length });
  }
  const table = parseFrameTable(b);
  if (table) return out('sprites', `Sprite set: ${table.length} frames (table)`, { frames: table.length, first: table[0] });
  const seq = parseFrameSequence(b);
  if (seq && (ext === 'SP_' || ext === 'SP')) return out('sprites', `Sprite set: ${seq.length} frames (sequential)`, { frames: seq.length, first: seq[0] });

  // text?
  let printable = 0;
  const n = Math.min(b.length, 512);
  for (let i = 0; i < n; i++) { const c = b[i]; if ((c >= 32 && c < 127) || c === 9 || c === 10 || c === 13 || c >= 0xa0) printable++; }
  if (n && printable / n > 0.95) return out(ext === 'GRD' ? 'grid-text' : 'text', ext === 'GRD' ? 'ASCII vector table' : 'Text');
  if (ext === 'RAW') return out('pcm', 'Raw 8-bit unsigned PCM');
  const g = EXTENSIONS[ext];
  return out(g ? g.kind : 'unknown', g ? g.label : 'Unknown binary');
}

/** Full pipeline for one raw file: name guess, decompress if needed, sniff. */
export function describe(raw, p) {
  const g = guessFromName(p);
  let data = raw, compressed = false;
  if (g.compressed && isCompressed(raw, g.name)) { data = decompress(raw); compressed = true; }
  const s = sniff(data, p);
  return { ...g, compressed, size: raw.length, uncompressedSize: compressed ? uncompressedSize(raw) : undefined, ...s, data };
}
