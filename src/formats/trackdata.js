/**
 * DATA/TRACKnn.DA_ decoder (after LZSS decompression): the per-track logic grid.
 *
 * Layout (verified against NITRO.EXE track loader @0x28de1 and every file):
 *   96000 bytes = 5 layers x (160 x 120) bytes, row-major, one byte per 4x4-pixel cell of the
 *   640x480 track. The game samples a layer at pixel (x, y) as  layer[(y >> 2) * 160 + (x >> 2)].
 *
 * Meaning of each layer comes from the game code that reads it (see docs/findings/tracks.md);
 * `describeValue()` returns a legend entry for any (layer, value).
 *
 *   decodeTrackData(bytes) -> {
 *     width: 160, height: 120, cellSize: 4,
 *     layers: [{ index, key, name, description, cells: Uint8Array(19200),
 *                histogram: { [value]: count }, values: number[] (sorted distinct) }] x5
 *   }
 *   sampleLayer(trackData | layer, layerIndex, px, py) -> value at pixel coords (0 when outside)
 *   describeValue(layerIndex, value) -> { label, kind, detail?, confidence }
 *   legendFor(trackData, layerIndex) -> [{ value, count, label, kind, confidence }]
 *   LAYERS, SURFACES, TRACKDATA_SIZE, GRID_W, GRID_H, CELL
 *
 * Dependency-free; Node + browser.
 */

export const GRID_W = 160;
export const GRID_H = 120;
export const CELL = 4;
export const LAYER_SIZE = GRID_W * GRID_H; // 19200
export const TRACKDATA_SIZE = LAYER_SIZE * 5; // 96000

/** The five layers, in file order. `key` is a short machine id. */
export const LAYERS = [
  {
    index: 0, key: 'sprite', name: 'Car look / motion zone',
    description: 'Selects the car sprite bank and steering table: 0 = normal (CARDD + MOTION/DEFAULT.GRD); '
      + '1..4 = bank v-1 of the per-track SPRITES/CARnn.SP_ and motion slot v (e.g. ramps of a bridge); '
      + '0x10 / 0x11 = special CARDD frame ranges (0x8D.. / 0xCD..).',
  },
  {
    index: 1, key: 'surface', name: 'Surface & triggers',
    description: '1..15 = surface type (physics parameters from a table in NITRO.EXE); 0x80..0x83 = pit stall 1..4; '
      + '0x84 = pit lane (leaving a stall); 0xF6..0xFE = checkpoints 1..9 (must be crossed in order); 0xFF = start/finish line (lap). '
      + 'Any other value has no effect.',
  },
  {
    index: 2, key: 'level', name: 'Height level (bridges)',
    description: '0 = ground level; 3 = keep the current level (crossing zone under/over a bridge); any other value = upper level (on a bridge/ramp). '
      + 'Decides which walls apply and whether the car is drawn behind mask 254.',
  },
  {
    index: 3, key: 'collision', name: 'Walls & lap sectors',
    description: '1/2/3 = wall on ground / upper / both levels (3 = everything off-track); 4..7 = same but only for computer cars; '
      + '8..0x0F = pit stall gates; 0 and 0x10 = start sector; 0x11.. = lap sectors in race order '
      + '(path waypoint field b = value - 0x11). Computer cars treat a jump of more than one sector as a wall.',
  },
  {
    index: 4, key: 'drawlevel', name: 'Draw level override (unused?)',
    description: '1 = draw car behind level overlays, 2 = in front. The game writes it each frame but layer 2 overwrites the same flag '
      + 'right after, so it has no visible effect. Only tracks 1 and 4 contain value 1.',
  },
];

/**
 * Surface table copied from NITRO.EXE (data @0x51024, 5 bytes per type, index = value-1).
 * p3 = top-speed percentage (verified: speed cap = p3/100 * car max speed), offroad = p2 (gates a steering update; inferred).
 * Names are guesses from where each value is painted (see tracks.md); confidence marked.
 */
export const SURFACES = {
  1: { p: [12, 6, 1, 65, 0], name: 'grass / verge', confidence: 'guess' },
  2: { p: [12, 6, 1, 50, 5], name: 'rough infield', confidence: 'guess' },
  3: { p: [12, 6, 1, 20, 20], name: 'sand / gravel trap', confidence: 'inferred' },
  4: { p: [16, 4, 1, 50, 0], name: 'dirt (track 24)', confidence: 'guess' },
  5: { p: [12, 5, 1, 70, 0], name: 'snow / soft ground', confidence: 'guess' },
  6: { p: [10, 4, 0, 80, 0], name: 'road variant', confidence: 'guess' },
  7: { p: [6, 4, 0, 90, 0], name: 'fast road (Ultra tracks)', confidence: 'guess' },
  8: { p: [8, 4, 0, 80, 0], name: 'tarmac (standard road)', confidence: 'inferred' },
  9: { p: [6, 4, 0, 80, 0], name: 'road variant (tubes, bridges)', confidence: 'guess' },
  10: { p: [2, 3, 0, 80, 0], name: 'low-grip road', confidence: 'guess' },
  11: { p: [4, 4, 0, 75, 0], name: 'road (track 29)', confidence: 'guess' },
  12: { p: [64, 5, 0, 54, 27], name: 'toxic waste (track 9)', confidence: 'inferred' },
  13: { p: [6, 6, 1, 40, 0], name: 'deep snow', confidence: 'inferred' },
  14: { p: [1, 4, 0, 60, 0], name: 'rare (1 cell on track 26)', confidence: 'guess' },
  15: { p: [32, 4, 1, 80, 0], name: 'ice', confidence: 'inferred' },
};

const hex = (v) => '0x' + v.toString(16).toUpperCase().padStart(2, '0');

export function describeValue(layer, v) {
  switch (layer) {
    case 0:
      if (v === 0) return { label: 'normal', kind: 'normal', confidence: 'verified' };
      if (v >= 1 && v <= 4) return { label: `CARnn bank ${v - 1} + motion slot ${v}`, kind: 'bank', confidence: 'verified' };
      if (v === 0x10) return { label: 'special car frames A (CARDD 0x8D..)', kind: 'special', confidence: 'verified' };
      if (v === 0x11) return { label: 'special car frames B (CARDD 0xCD..)', kind: 'special', confidence: 'verified' };
      if (v < 0x10) return { label: `bank ${v - 1} (unused value)`, kind: 'bank', confidence: 'inferred' };
      return { label: `${hex(v)} (stored, unknown)`, kind: 'unknown', confidence: 'unknown' };
    case 1:
      if (v === 0) return { label: 'no effect', kind: 'none', confidence: 'verified' };
      if (v >= 1 && v <= 15) {
        const s = SURFACES[v];
        return { label: `surface ${v}: ${s.name}`, kind: 'surface', detail: `params ${s.p.join(',')}; top speed ${s.p[3]}%`, confidence: s.confidence };
      }
      if (v >= 0x80 && v <= 0x83) return { label: `pit stall ${v - 0x7f}`, kind: 'pit', confidence: 'verified' };
      if (v === 0x84) return { label: 'pit lane (leave stall)', kind: 'pit', confidence: 'verified' };
      if (v >= 0xf6 && v <= 0xfe) return { label: `checkpoint ${v - 0xf5}`, kind: 'checkpoint', confidence: 'verified' };
      if (v === 0xff) return { label: 'start/finish line (lap counter)', kind: 'finish', confidence: 'verified' };
      return { label: `${hex(v)} (no handler)`, kind: 'none', confidence: 'verified' };
    case 2:
      if (v === 0) return { label: 'ground level', kind: 'ground', confidence: 'verified' };
      if (v === 3) return { label: 'keep current level (crossing)', kind: 'keep', confidence: 'verified' };
      return { label: `upper level (${hex(v)})`, kind: 'upper', confidence: 'verified' };
    case 3:
      if (v === 0) return { label: 'start sector', kind: 'sector', confidence: 'verified' };
      if (v === 1) return { label: 'wall (ground level)', kind: 'wall', confidence: 'verified' };
      if (v === 2) return { label: 'wall (upper level)', kind: 'wall', confidence: 'verified' };
      if (v === 3) return { label: 'wall (all levels) / off-track', kind: 'wall', confidence: 'verified' };
      if (v >= 4 && v <= 7) return { label: `wall for computer cars only (${['', 'ground', 'upper', 'all levels'][v & 3] || 'none'})`, kind: 'aiwall', confidence: 'verified' };
      if (v >= 8 && v <= 0x0b) return { label: `pit stall ${v - 7} gate (computer cars; open when stall flag set)`, kind: 'pitgate', confidence: 'verified' };
      if (v >= 0x0c && v <= 0x0f) return { label: `pit stall ${v - 0x0b} gate (closed while stall flag set)`, kind: 'pitgate', confidence: 'verified' };
      if (v === 0x10) return { label: 'start-line sector (sector reset)', kind: 'sector', confidence: 'verified' };
      if (v >= 0x11 && v <= 0x3b) return { label: `lap sector ${v - 0x11} (path b=${v - 0x11})`, kind: 'sector', confidence: 'verified' };
      if (v === 0x3c) return { label: 'conditional wall (car flag 0x94 bit7 set)', kind: 'condwall', confidence: 'verified' };
      if (v === 0x3d) return { label: 'conditional wall (car flag 0x94 bit7 clear)', kind: 'condwall', confidence: 'verified' };
      return { label: `${hex(v)} (no effect)`, kind: 'none', confidence: 'verified' };
    case 4:
      if (v === 1) return { label: 'draw behind overlays (overridden)', kind: 'low', confidence: 'verified' };
      if (v === 2) return { label: 'draw in front (overridden)', kind: 'high', confidence: 'verified' };
      return { label: `${hex(v)} (no effect)`, kind: 'none', confidence: 'verified' };
    default:
      return { label: String(v), kind: 'unknown', confidence: 'unknown' };
  }
}

export function decodeTrackData(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length !== TRACKDATA_SIZE) throw new Error(`trackdata: expected ${TRACKDATA_SIZE} bytes, got ${b.length}`);
  const layers = LAYERS.map((L) => {
    const cells = b.slice(L.index * LAYER_SIZE, (L.index + 1) * LAYER_SIZE);
    const histogram = {};
    for (let i = 0; i < cells.length; i++) histogram[cells[i]] = (histogram[cells[i]] || 0) + 1;
    const values = Object.keys(histogram).map(Number).sort((x, y) => x - y);
    return { ...L, cells, histogram, values };
  });
  return { width: GRID_W, height: GRID_H, cellSize: CELL, layers };
}

/** Sample a layer at pixel coordinates exactly like the game does. */
export function sampleLayer(td, layerIndex, px, py) {
  const cells = td.cells || td.layers[layerIndex].cells;
  if (px < 0 || py < 0 || px >= GRID_W * CELL || py >= GRID_H * CELL) return 0;
  return cells[(py >> 2) * GRID_W + (px >> 2)];
}

export function legendFor(td, layerIndex) {
  const L = td.layers[layerIndex];
  return L.values.map((value) => ({ value, count: L.histogram[value], ...describeValue(layerIndex, value) }));
}

export default decodeTrackData;
