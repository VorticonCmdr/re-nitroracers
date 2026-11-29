/**
 * Track anatomy: which original files make up race track n (1..30), and the per-track
 * tables that live inside NITRO.EXE (start grid, racing-line schedule, surface physics).
 * See docs/findings/tracks.md for the evidence behind every role.
 *
 *   trackFiles(n) -> {
 *     track: n, id: 'nn', name,
 *     files: [{ role, path, kind, label, index?, slot?, shared? }]   (paths relative to the NITRO dir,
 *                                                                     upper-case as on disk)
 *   }
 *     roles: 'background' TRACKS/TRACKnn.LB_   (IFF, 640x480, its palette is the race palette)
 *            'mask'       MASKS/TRACKnnM.LB_   (IFF, per-pixel car occlusion/shadow: see MASK_VALUES)
 *            'data'       DATA/TRACKnn.DA_     (5 logic layers, trackdata.js)
 *            'path'       PATHS/P_nn_0k.BI_    x8, index k = racing line 0..7 (path.js)
 *            'motion'     MOTION/*.GRD         x8, slot 0..7 = steering table for DATA layer-0 value (grd.js)
 *            'preview'    PICTURES/PREnn.LB_   track-select screen (name, wireframe map, render)
 *            'lights'     SPRITES/TRAFnn.SP_   start-light gantry sprite (1 frame, 132x60)
 *            'crowd'      SPRITES/CROWDnn.SP_  animated spectators
 *            'cars'       SPRITES/CARnn.SP_    extra car banks (only 14 tracks; DATA layer 0 values 1..4)
 *            'carsDefault' SPRITES/CARDD.SP_   standard car sprites (shared)
 *            'pitmen' SPRITES/PITMEN.SP_, 'pickups' SPRITES/PICKUPS.SP_, 'font' FONTS/INGAME.FN_,
 *            'car2car' CAR2CAR.DA_  (shared by all tracks)
 *
 *   TRACK_NAMES[n]      names as written on PICTURES/PREnn (read off the images)
 *   MASK_VALUES         legend of mask pixel values (from the car blitter @0x12c1d)
 *   readExeTrackTables(exeBytes) -> null | {
 *     grids:  { [n]: [{ x, y, heading }] x8 }      start positions, grid slot order (heading 0..31, 0 = down)
 *     schedule: { [n]: number[8][8] }              racing line used by car slot s on lap l: schedule[n][s][l % 8]
 *     surfaces: [{ value, p: [5 bytes] }] x15       DATA layer-1 surface physics (value 1..15)
 *     motion: { [n]: string[8] }                    GRD path per slot (relative to NITRO dir)
 *     cars:   { [n]: string | null }                CARnn sprite path or null (uses CARDD only)
 *   }
 *   gridFor(n, tables?) -> start grid (from tables or the built-in copy of the EXE values)
 *
 * Dependency-free; Node + browser.
 */

export const TRACK_COUNT = 30;

/** Names as painted on the PICTURES/PREnn.LB_ preview screens. */
export const TRACK_NAMES = {
  1: 'Spooky', 2: 'Alcatraz', 3: 'U Benz', 4: 'Double Barrel', 5: 'Arizona', 6: 'Ultra 2000',
  7: 'Ring Piece', 8: 'Jagged Edge', 9: 'Chernobyl', 10: 'Palm Beach', 11: 'Kabutz', 12: 'Collossus',
  13: 'Snowdrift', 14: 'F1 Circuit', 15: 'Crossroads', 16: 'Psychodelia', 17: 'Down Town', 18: 'Ultra 5000',
  19: 'Old McDonald', 20: 'Scrap Yard', 21: 'Mud Bath', 22: 'Daisy Derby', 23: 'Lucky Clover', 24: 'Bombay Mix',
  25: 'New Forest', 26: 'Yellowstone', 27: 'Big Top', 28: 'Rodeo', 29: 'Chosugoi', 30: 'Ice Baby',
};

/** Tracks that have a SPRITES/CARnn.SP_ (= tracks whose DATA layer 0 uses values 1..4). */
export const TRACKS_WITH_CAR_BANKS = [3, 4, 8, 9, 12, 13, 15, 16, 17, 19, 20, 24, 26, 29];

/** MOTION slot -> file for the non-default entries of NITRO.EXE's 8x30 table (all others DEFAULT.GRD). */
const MOTION_OVERRIDES = {
  4: { 1: 'T04_01', 2: 'T04_01', 3: 'T04_03', 4: 'T04_03' },
  9: { 2: 'T09_03', 3: 'T09_03', 4: 'T09_04' },
  13: { 1: 'T13_01' },
  24: { 2: 'T24_25', 3: 'T24_12' },
  26: { 1: 'T26_03', 2: 'T26_03', 3: 'T26_03', 4: 'T26_03' },
  29: { 1: 'T29_01', 2: 'T29_01', 3: 'T29_03', 4: 'T29_04' },
};

export const MASK_VALUES = {
  0: { label: 'clear: car drawn normally', confidence: 'verified' },
  32: { label: 'hides ground-level cars, shades upper-level cars', confidence: 'verified' },
  254: { label: 'bridge/upper-level scenery: hides ground-level cars only', confidence: 'verified' },
  255: { label: 'foreground scenery: always drawn over cars', confidence: 'verified' },
  other: { label: '1..127 except 32 (33 typical, also 3, 8): shadow - car pixels drawn with colour index +64', confidence: 'verified' },
};

const pad = (n) => String(n).padStart(2, '0');

export function trackFiles(n) {
  n = Number(n);
  if (!(n >= 1 && n <= TRACK_COUNT)) throw new Error(`track: number must be 1..${TRACK_COUNT}`);
  const id = pad(n);
  const files = [
    { role: 'background', path: `TRACKS/TRACK${id}.LB_`, kind: 'iff-image', label: 'Track background (race palette)' },
    { role: 'mask', path: `MASKS/TRACK${id}M.LB_`, kind: 'iff-image', label: 'Occlusion / shadow mask' },
    { role: 'data', path: `DATA/TRACK${id}.DA_`, kind: 'track-grid', label: 'Logic layers (5 x 160x120)' },
  ];
  for (let k = 0; k < 8; k++) files.push({ role: 'path', index: k, path: `PATHS/P_${id}_0${k}.BI_`, kind: 'path', label: `Racing line ${k}` });
  const mo = MOTION_OVERRIDES[n] || {};
  for (let s = 0; s < 8; s++) {
    files.push({ role: 'motion', slot: s, path: `MOTION/${mo[s] || 'DEFAULT'}.GRD`, kind: 'grid-text', label: `Steering table for layer-0 value ${s}`, shared: !mo[s] });
  }
  files.push(
    { role: 'preview', path: `PICTURES/PRE${id}.LB_`, kind: 'iff-image', label: 'Track select screen' },
    { role: 'lights', path: `SPRITES/TRAF${id}.SP_`, kind: 'sprites', label: 'Start lights' },
    { role: 'crowd', path: `SPRITES/CROWD${id}.SP_`, kind: 'sprites', label: 'Crowd animation' },
  );
  if (TRACKS_WITH_CAR_BANKS.includes(n)) files.push({ role: 'cars', path: `SPRITES/CAR${id}.SP_`, kind: 'sprites', label: 'Extra car banks (layer-0 zones)' });
  files.push(
    { role: 'carsDefault', path: 'SPRITES/CARDD.SP_', kind: 'sprites', label: 'Standard car sprites', shared: true },
    { role: 'pitmen', path: 'SPRITES/PITMEN.SP_', kind: 'sprites', label: 'Pit crew', shared: true },
    { role: 'pickups', path: 'SPRITES/PICKUPS.SP_', kind: 'sprites', label: 'Pickups', shared: true },
    { role: 'font', path: 'FONTS/INGAME.FN_', kind: 'font', label: 'In-race font', shared: true },
    { role: 'car2car', path: 'CAR2CAR.DA_', kind: 'mask-2bpp', label: 'Car collision masks', shared: true },
  );
  return { track: n, id, name: TRACK_NAMES[n], files };
}

/* ------------------------------------------------------------------ NITRO.EXE tables */

// Linear addresses (DOS/4GW LE image) of the tables in the shipped NITRO.EXE.
const ADDR = { grid: 0x889aa, heading: 0x88d6a, schedule: 0x80550, surfaces: 0x51024 };

function leReader(b) {
  const u32 = (o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  if (b.length < 0x40 || b[0] !== 0x4d || b[1] !== 0x5a) return null;
  const lo = u32(0x3c);
  if (lo + 0xc4 > b.length || b[lo] !== 0x4c || b[lo + 1] !== 0x45) return null; // 'LE'
  const pageSize = u32(lo + 0x28), objTab = lo + u32(lo + 0x40), nObj = u32(lo + 0x44);
  const pageMap = lo + u32(lo + 0x48), dataPages = u32(lo + 0x80);
  const objs = [];
  for (let i = 0; i < nObj; i++) {
    const o = objTab + i * 24;
    objs.push({ vsize: u32(o), base: u32(o + 4), pmi: u32(o + 12), pmn: u32(o + 16) });
  }
  const fileOffset = (a) => {
    for (const ob of objs) {
      if (a < ob.base || a >= ob.base + ob.vsize) continue;
      const pg = Math.floor((a - ob.base) / pageSize);
      if (pg >= ob.pmn) return -1;
      const e = pageMap + (ob.pmi - 1 + pg) * 4;
      const pn = (b[e] << 16) | (b[e + 1] << 8) | b[e + 2];
      return dataPages + (pn - 1) * pageSize + ((a - ob.base) % pageSize);
    }
    return -1;
  };
  return (addr, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      const o = fileOffset(addr + i);
      if (o < 0 || o >= b.length) return null;
      out[i] = b[o];
    }
    return out;
  };
}

function scanStrings(b, re) {
  const out = [];
  let s = '';
  for (let i = 0; i <= b.length; i++) {
    const c = i < b.length ? b[i] : 0;
    if (c >= 32 && c < 127) { s += String.fromCharCode(c); continue; }
    if (s.length >= 4 && re.test(s)) out.push(s);
    s = '';
  }
  return out;
}

/**
 * Pull the per-track tables out of the original NITRO.EXE bytes. Returns null if the file
 * is not the expected build (all values are range-checked).
 */
export function readExeTrackTables(exe) {
  const b = exe instanceof Uint8Array ? exe : new Uint8Array(exe);
  const read = leReader(b);
  if (!read) return null;
  const g = read(ADDR.grid, 30 * 8 * 4), h = read(ADDR.heading, 30 * 8), s = read(ADDR.schedule, 30 * 64), sf = read(ADDR.surfaces, 15 * 5);
  if (!g || !h || !s || !sf) return null;
  const grids = {}, schedule = {};
  for (let t = 0; t < 30; t++) {
    const slots = [];
    for (let k = 0; k < 8; k++) {
      const o = (t * 8 + k) * 4;
      const x = g[o] | (g[o + 1] << 8), y = g[o + 2] | (g[o + 3] << 8), heading = h[t * 8 + k];
      if (x >= 640 || y >= 480 || heading >= 32) return null;
      slots.push({ x, y, heading });
    }
    grids[t + 1] = slots;
    const rows = [];
    for (let c = 0; c < 8; c++) {
      const row = Array.from(s.subarray(t * 64 + c * 8, t * 64 + c * 8 + 8));
      if (row.some((v) => v > 7)) return null;
      rows.push(row);
    }
    schedule[t + 1] = rows;
  }
  const surfaces = [];
  for (let i = 0; i < 15; i++) surfaces.push({ value: i + 1, p: Array.from(sf.subarray(i * 5, i * 5 + 5)) });

  const motion = {};
  const ms = scanStrings(b, /^motion\\[\w]+\.grd$/i);
  if (ms.length === 240) {
    for (let t = 0; t < 30; t++) motion[t + 1] = Array.from({ length: 8 }, (_, k) => 'MOTION/' + ms[k * 30 + t].slice(7).toUpperCase());
  }
  const cars = {};
  const cs = new Set(scanStrings(b, /^sprites\\car\d\d\.sp_$/i).map((x) => x.toLowerCase()));
  for (let t = 1; t <= 30; t++) cars[t] = cs.has(`sprites\\car${pad(t)}.sp_`) ? `SPRITES/CAR${pad(t)}.SP_` : null;
  return { grids, schedule, surfaces, motion, cars };
}

/** Start grid copied from NITRO.EXE (same values readExeTrackTables returns), for when the EXE isn't loaded. */
const GRID = {
  1: [[69, 270, 0], [25, 270, 0], [69, 224, 0], [25, 226, 0], [69, 174, 0], [25, 174, 0], [69, 126, 0], [25, 125, 0]],
  2: [[69, 240, 0], [99, 240, 0], [69, 204, 0], [99, 204, 0], [69, 168, 0], [99, 168, 0], [69, 132, 0], [99, 132, 0]],
  3: [[146, 161, 16], [198, 162, 16], [146, 208, 16], [198, 207, 16], [146, 250, 16], [197, 250, 16], [155, 299, 16], [205, 300, 16]],
  4: [[231, 113, 7], [222, 91, 6], [288, 101, 7], [283, 80, 7], [349, 103, 8], [353, 79, 9], [409, 112, 10], [417, 90, 10]],
  5: [[40, 268, 0], [95, 268, 0], [40, 230, 0], [95, 230, 0], [40, 192, 0], [95, 192, 0], [40, 152, 0], [95, 154, 0]],
  6: [[352, 41, 24], [352, 71, 24], [302, 41, 24], [302, 71, 24], [252, 41, 24], [252, 71, 24], [202, 41, 24], [202, 71, 24]],
  7: [[474, 324, 20], [504, 342, 20], [434, 343, 21], [460, 362, 21], [393, 357, 21], [419, 378, 21], [351, 368, 22], [376, 391, 22]],
  8: [[271, 27, 8], [271, 50, 8], [321, 27, 8], [321, 50, 8], [371, 27, 8], [371, 50, 8], [421, 27, 8], [421, 50, 8]],
  9: [[191, 454, 8], [191, 432, 8], [232, 454, 8], [232, 432, 8], [276, 454, 8], [276, 432, 8], [324, 454, 8], [324, 432, 8]],
  10: [[261, 33, 8], [261, 70, 8], [311, 33, 8], [311, 70, 8], [361, 33, 8], [361, 70, 8], [411, 33, 8], [411, 70, 8]],
  11: [[110, 262, 2], [148, 271, 2], [136, 226, 2], [170, 233, 2], [159, 192, 2], [192, 198, 2], [192, 158, 2], [214, 164, 2]],
  12: [[447, 277, 8], [447, 243, 8], [496, 277, 8], [496, 243, 8], [546, 277, 8], [546, 244, 8], [599, 277, 8], [599, 244, 8]],
  13: [[211, 238, 8], [211, 268, 8], [265, 238, 8], [265, 268, 8], [320, 238, 8], [320, 265, 8], [373, 265, 8], [373, 238, 8]],
  14: [[284, 88, 8], [287, 111, 8], [331, 86, 8], [335, 109, 8], [383, 84, 8], [386, 106, 8], [429, 82, 8], [432, 104, 8]],
  15: [[181, 140, 8], [181, 169, 8], [233, 140, 8], [233, 169, 8], [285, 139, 8], [285, 168, 8], [338, 138, 8], [339, 167, 8]],
  16: [[393, 56, 9], [393, 85, 9], [440, 61, 9], [440, 88, 9], [488, 64, 9], [489, 91, 9], [538, 69, 10], [538, 95, 10]],
  17: [[50, 172, 16], [119, 172, 16], [50, 212, 16], [119, 212, 16], [50, 252, 16], [119, 252, 16], [50, 292, 16], [119, 292, 16]],
  18: [[34, 318, 16], [88, 318, 16], [61, 318, 16], [34, 349, 16], [61, 349, 16], [88, 349, 16], [47, 379, 16], [75, 380, 16]],
  19: [[33, 292, 0], [70, 292, 0], [33, 252, 0], [70, 252, 0], [33, 212, 0], [70, 212, 0], [33, 172, 0], [70, 172, 0]],
  20: [[160, 247, 17], [204, 247, 17], [158, 284, 17], [204, 284, 17], [158, 324, 17], [199, 324, 17], [151, 361, 17], [198, 361, 17]],
  21: [[195, 136, 18], [224, 143, 18], [173, 166, 18], [205, 173, 18], [151, 197, 18], [183, 204, 18], [129, 228, 18], [165, 236, 18]],
  22: [[555, 258, 0], [590, 258, 0], [555, 222, 0], [588, 222, 0], [555, 185, 0], [588, 184, 0], [555, 145, 0], [585, 145, 0]],
  23: [[371, 432, 23], [380, 458, 23], [324, 435, 24], [333, 461, 24], [275, 432, 25], [280, 458, 25], [228, 428, 26], [229, 447, 26]],
  24: [[583, 260, 0], [622, 260, 0], [583, 227, 0], [622, 227, 0], [583, 192, 0], [622, 192, 0], [583, 157, 0], [622, 157, 0]],
  25: [[230, 82, 8], [230, 111, 8], [283, 82, 8], [283, 111, 8], [336, 82, 8], [336, 111, 8], [389, 82, 8], [389, 111, 8]],
  26: [[453, 228, 1], [501, 221, 1], [462, 202, 1], [509, 195, 1], [471, 176, 1], [518, 169, 1], [479, 150, 1], [526, 143, 1]],
  27: [[129, 269, 30], [101, 276, 30], [112, 240, 30], [86, 249, 30], [94, 210, 30], [67, 218, 30], [76, 180, 30], [50, 189, 30]],
  28: [[243, 82, 2], [273, 82, 2], [303, 82, 2], [333, 82, 2], [363, 82, 2], [393, 82, 2], [423, 82, 2], [453, 82, 2]],
  29: [[363, 413, 24], [363, 449, 24], [323, 413, 24], [323, 449, 24], [283, 413, 24], [283, 449, 24], [243, 413, 24], [243, 449, 24]],
  30: [[245, 67, 8], [245, 96, 8], [295, 67, 8], [295, 96, 8], [345, 67, 8], [345, 96, 8], [395, 67, 8], [395, 96, 8]],
};

export function gridFor(n, tables) {
  if (tables && tables.grids && tables.grids[n]) return tables.grids[n];
  const g = GRID[n];
  return g ? g.map(([x, y, heading]) => ({ x, y, heading })) : null;
}

/** Unit vector for a heading 0..31 (DEFAULT.GRD convention: 0 = down, 8 = left, 16 = up, 24 = right). */
export function headingVector(h) {
  const a = ((h & 31) * Math.PI) / 16;
  return { x: -Math.sin(a), y: Math.cos(a) };
}

export default trackFiles;
