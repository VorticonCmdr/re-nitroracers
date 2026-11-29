/**
 * Semantic metadata for Nitro Racers sprite files (SPRITES/*.SP_): what they depict, which IFF CMAP to
 * render them with, and how their frames are grouped. Dependency-free, Node + browser.
 *
 *   spriteMeta(path, frames?) -> {
 *     name, category, description,
 *     defaultPalettePath,        // NITRO-relative IFF whose CMAP to use, e.g. 'TRACKS/TRACK05.LB_'
 *     alternatePalettePaths,     // other IFFs that give the same/acceptable colours
 *     transparentIndex,          // always 0
 *     runtimePaletteRange,       // [lo, hi] palette entries the game overwrites at run time (or null)
 *     frameGrouping: { kind, groups: [{ name, start, count, type: 'turntable'|'animation'|'static'|'set', ... }] , notes }
 *     confidence: { palette, grouping }  // 'verified' | 'inferred' | 'guess'
 *   }
 * `frames` (from parseSprites) is optional; when given, size-run based groupings (crowds, pit men) and
 * frame-count dependent ones (CARnn variants) are computed exactly. See docs/findings/sprites.md.
 */

/** The 8 car liveries, in file order (verified visually on CARnn/CARDD/RACEP; names are descriptive). */
export const LIVERIES = [
  'white/blue', 'red (flames)', 'white/red ("Mobil")', 'yellow/blue', 'yellow/white', 'blue', 'black', 'white/silver',
];

/**
 * Heading convention for 32-step turntables (verified: MOTION/DEFAULT.GRD vectors, EXE start grids, bonnet art,
 * CAR2CAR.DA_ masks): frame k faces DOWN the screen (south) for k = 0 and turns clockwise on screen by 11.25 deg
 * per step — 0 = S, 8 = W, 16 = N, 24 = E (compass bearing = 180 + k * 11.25). See docs/findings/sprites.md.
 */
export const HEADINGS = { steps: 32, degreesPerStep: 11.25, origin: 'south (down)', direction: 'clockwise' };
/** Compass bearing (0 = up/north, clockwise) of turntable heading k. */
export const headingBearing = (k, steps = 32) => (180 + (k * 360) / steps) % 360;

const T = (n) => `TRACKS/TRACK${String(n).padStart(2, '0')}.LB_`;
const ALL_TRACKS = Array.from({ length: 30 }, (_, i) => T(i + 1));
const SHOP_PANELS = { PITCREW: 'pit crew', MECHANIC: 'mechanic', ENGINE: 'engine', BRAKES: 'brakes', TYRE: 'tyres', DONE: 'done' };

/** Group consecutive frames of identical width x height (crowd / pit-man animation cycles). */
export function sizeRuns(frames, label = 'object') {
  const groups = [];
  frames.forEach((f, i) => {
    const g = groups[groups.length - 1];
    if (g && g.width === f.width && g.height === f.height) g.count++;
    else groups.push({ name: '', start: i, count: 1, width: f.width, height: f.height });
  });
  groups.forEach((g, k) => { g.name = `${label} ${k} (${g.width}x${g.height})`; g.type = g.count > 1 ? 'animation' : 'static'; });
  return groups;
}

function carTurntables(liveryBase, perLivery, segments) {
  const groups = [];
  LIVERIES.forEach((lv, L) => {
    for (const s of segments) groups.push({ ...s, name: `${lv} — ${s.name}`, livery: L, start: liveryBase + L * perLivery + s.start });
  });
  return groups;
}

/** CARDD.SP_ per-livery layout: 269 frames (verified period; segment boundaries verified by frame sizes in all 8 liveries). */
// HEADINGS is spread FIRST so a segment's own numeric `start` always wins.
const HALF = { ...HEADINGS, steps: 17, mirrored: true }; // headings 0–16 stored (S→W→N); 17–31 drawn mirrored
export const CARDD_SEGMENTS = [
  { ...HALF, name: 'half turn A (S→W→N, 17 frames)', start: 0, count: 17, type: 'turntable' },
  { ...HEADINGS, name: 'turntable 1', start: 17, count: 32, type: 'turntable' },
  { name: 'crash / roll-over tumble', start: 49, count: 75, type: 'animation' },
  { ...HALF, name: 'half turn B (S→W→N, 17 frames)', start: 124, count: 17, type: 'turntable' },
  { ...HEADINGS, name: 'turntable 2', start: 141, count: 32, type: 'turntable' },
  { ...HEADINGS, name: 'turntable 3', start: 173, count: 32, type: 'turntable' },
  { ...HEADINGS, name: 'turntable 4', start: 205, count: 32, type: 'turntable' },
  { ...HEADINGS, name: 'turntable 5', start: 237, count: 32, type: 'turntable' },
];

export function spriteMeta(path, frames = null) {
  const name = String(path).split(/[\\/]/).pop().toUpperCase().replace(/\.SP_?$/, '');
  const base = { name, transparentIndex: 0, runtimePaletteRange: null, alternatePalettePaths: [] };
  let m;

  if (name === 'CARDD') {
    m = {
      category: 'cars',
      description: 'Default car set, always loaded in a race: 8 liveries x 269 frames (rotations at several perspective tilts + a 75-frame crash/roll-over animation).',
      defaultPalettePath: T(1), alternatePalettePaths: ALL_TRACKS.slice(1),
      frameGrouping: { kind: 'cars-dd', perLivery: 269, liveries: 8, groups: carTurntables(0, 269, CARDD_SEGMENTS),
        notes: 'Meaning of the 5 full turntables and the two 17-frame half turns is not known (tilt/slope variants?).' },
      confidence: { palette: 'verified', grouping: 'inferred' },
    };
  } else if (/^CAR\d\d$/.test(name)) {
    const track = +name.slice(3);
    const n = frames ? frames.length : null;
    const variants = n ? n / 256 : null;
    const segs = variants ? Array.from({ length: variants }, (_, v) => ({ ...HEADINGS, name: `tilt variant ${v}`, start: v * 32, count: 32, type: 'turntable' })) : [];
    m = {
      category: 'cars',
      description: `Extra car set for track ${track}: 8 liveries x ${variants ?? 'V'} perspective/tilt variants x 32 headings (cars as seen on that track's slopes/banking).`,
      defaultPalettePath: T(track), alternatePalettePaths: ALL_TRACKS.filter((p) => p !== T(track)),
      frameGrouping: { kind: 'cars-track', liveries: 8, variants, perLivery: variants ? variants * 32 : null,
        groups: variants ? carTurntables(0, variants * 32, segs) : [],
        notes: 'frame = livery*(V*32) + variant*32 + heading. Variant meaning (pitch/roll on ramps, bridges) is a guess.' },
      confidence: { palette: 'verified', grouping: 'verified (layout) / guess (variant meaning)' },
    };
  } else if (/^CROWD\d\d$/.test(name)) {
    const track = +name.slice(5);
    m = {
      runtimePaletteRange: [112, 127],
      category: 'crowd', description: `Animated scenery for track ${track} (spectators, flags, machinery): each object = a run of equal-sized frames.`,
      defaultPalettePath: T(track),
      frameGrouping: { kind: 'size-runs', groups: frames ? sizeRuns(frames) : [], notes: 'Objects with identical sizes placed back to back merge into one run.' },
      confidence: { palette: 'verified', grouping: 'inferred' },
    };
  } else if (/^TRAF\d\d$/.test(name)) {
    const track = +name.slice(4);
    m = {
      category: 'traffic-lights', description: `Start-light gantry (8 lamps) for track ${track}, colour-remapped to that track's palette. Lamps use palette entries 123/125/127 which are placeholder green in every track CMAP and are set at run time (red→green start sequence).`,
      defaultPalettePath: T(track), runtimePaletteRange: [112, 127],
      frameGrouping: { kind: 'single', groups: [{ name: 'start lights', start: 0, count: 1, type: 'static' }] },
      confidence: { palette: 'verified', grouping: 'verified' },
    };
  } else if (name === 'PICKUPS') {
    m = {
      category: 'pickups', description: 'Two pickup crates (blue, red), 24 frames each: grow-in from a dot, then spinning.',
      defaultPalettePath: T(1), alternatePalettePaths: ALL_TRACKS.slice(1),
      frameGrouping: { kind: 'animations', groups: [
        { name: 'blue crate', start: 0, count: 24, type: 'animation' }, { name: 'red crate', start: 24, count: 24, type: 'animation' }] },
      confidence: { palette: 'verified', grouping: 'inferred' },
    };
  } else if (name === 'PITMEN') {
    m = {
      category: 'pitmen', description: 'In-race pit-lane crew figures (running, lifting, wheel changing animations).',
      defaultPalettePath: T(1), alternatePalettePaths: ALL_TRACKS.slice(1),
      frameGrouping: { kind: 'size-runs', groups: frames ? sizeRuns(frames, 'animation') : [] },
      confidence: { palette: 'verified', grouping: 'guess' },
    };
  } else if (SHOP_PANELS[name]) {
    const labels = ['pit crew', 'mechanic', 'engine', 'brakes', 'tyres', 'done'];
    const groups = labels.flatMap((l, i) => [
      { name: `button "${l}" normal`, start: i * 2, count: 1, type: 'static' },
      { name: `button "${l}" highlighted`, start: i * 2 + 1, count: 1, type: 'static' }]);
    groups.push({ name: `${SHOP_PANELS[name]} upgrade pictures 1-4`, start: 12, count: 4, type: 'set' });
    groups.push({ name: 'YES / YES / NO / NO buttons', start: 16, count: 4, type: 'set' });
    m = {
      category: 'shop-ui', description: `Shop screen sprites for the "${SHOP_PANELS[name]}" page: 6 menu buttons (normal + highlighted), four 201x139 upgrade pictures, YES/NO buttons.`,
      defaultPalettePath: 'PICTURES/SHOP.LB_', alternatePalettePaths: ['PICTURES/CONTROL.LB_'],
      frameGrouping: { kind: 'ui', groups },
      confidence: { palette: 'verified', grouping: 'inferred' },
    };
  } else if (name === 'CONTROL') {
    const labels = ['PLAYER 1', 'PLAYER 2', 'PLAYER 3', 'CONFIG', 'DONE'];
    m = {
      category: 'menu-ui', description: 'Controls screen buttons: PLAYER 1-3, CONFIG, DONE — normal (red) then highlighted (yellow).',
      defaultPalettePath: 'PICTURES/CONTROL.LB_',
      frameGrouping: { kind: 'ui', groups: labels.flatMap((l, i) => [
        { name: `${l} normal`, start: i, count: 1, type: 'static' }, { name: `${l} highlighted`, start: i + 5, count: 1, type: 'static' }]) },
      confidence: { palette: 'verified', grouping: 'verified' },
    };
  } else if (name === 'NAMES') {
    m = {
      category: 'menu-ui', description: 'Name-entry screen tiles PLAYER 1-3: normal (red) then selected (magenta).',
      defaultPalettePath: 'PICTURES/NAMES.LB_',
      frameGrouping: { kind: 'ui', groups: [{ name: 'normal', start: 0, count: 3, type: 'set' }, { name: 'selected', start: 3, count: 3, type: 'set' }] },
      confidence: { palette: 'verified', grouping: 'verified' },
    };
  } else if (name === 'RACEP') {
    m = {
      category: 'menu-ui', description: 'Front views of the 8 car liveries (race-position / results screens).',
      defaultPalettePath: 'PICTURES/RACE_P.LB_', alternatePalettePaths: ['PICTURES/OVER_P.LB_', 'PICTURES/NETPIC.LB_'],
      frameGrouping: { kind: 'set', groups: LIVERIES.map((l, i) => ({ name: l, start: i, count: 1, type: 'static', livery: i })) },
      confidence: { palette: 'verified', grouping: 'verified' },
    };
  } else if (name === 'HANDLING') {
    m = {
      category: 'unused', description: 'Leftover "PLAYER 1-3" labels (91x25, 2 styles) + 1 noise frame; not referenced by NITRO.EXE. Palette unknown — no picture fits well.',
      defaultPalettePath: 'PICTURES/NEARLY.LB_', alternatePalettePaths: ['PICTURES/SHOP.LB_'],
      frameGrouping: { kind: 'set', groups: [{ name: 'noise/unknown', start: 0, count: 1, type: 'static' }, { name: 'style A', start: 1, count: 3, type: 'set' }, { name: 'style B', start: 4, count: 3, type: 'set' }] },
      confidence: { palette: 'guess', grouping: 'inferred' },
    };
  } else {
    m = { category: 'unknown', description: 'Unknown sprite set', defaultPalettePath: T(1), frameGrouping: { kind: 'flat', groups: [] }, confidence: { palette: 'guess', grouping: 'guess' } };
  }
  return { ...base, ...m };
}
