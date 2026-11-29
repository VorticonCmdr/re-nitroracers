// Track model: everything one race track is made of, decoded lazily from the CD image and memoised in
// ctx.cache (shared for the session). See docs/findings/tracks.md for the meaning of every piece.
import { trackFiles, readExeTrackTables, gridFor, TRACK_NAMES, TRACKS_WITH_CAR_BANKS } from '../../formats/track.js';
import { decodeIFF } from '../../formats/iff.js';
import { decodeTrackData, SURFACES } from '../../formats/trackdata.js';
import { decodePath } from '../../formats/path.js';
import { decodeGRD } from '../../formats/grd.js';
import { parseSprites } from '../../formats/sprite.js';

export const pad2 = (n) => String(n).padStart(2, '0');

/** Short theme descriptions (docs/findings/tracks.md §8, looked at the images). */
export const THEMES = {
  1: 'Dark indoor arena, spotlights, sand beds', 2: 'Prison yard, concrete, big cage', 3: 'Tarmac U-bends with an overpass',
  4: 'Stadium oval with a crossover bridge', 5: 'Desert, red rock arch', 6: 'Futuristic neon platforms', 7: 'Ring circuit round a building',
  8: 'Concrete and rock, long shadows', 9: 'Nuclear plant: tubes, toxic pools', 10: 'Night beach with palms', 11: 'Ochre desert with palms',
  12: 'Ruins with a giant statue', 13: 'Snow fields and frozen ponds', 14: 'Grass circuit with pit straight', 15: 'Tarmac crossings, trees',
  16: 'Tarmac with painted arrows', 17: 'City at night', 18: 'Futuristic platforms (blue)', 19: 'Farm, mud and fields', 20: 'Junkyard',
  21: 'Brown mud circuit', 22: 'Dirt and grass, grandstand', 23: 'Four-leaf-clover stadium', 24: 'Dirt and tarmac with stands', 25: 'Pine forest',
  26: 'Park with pines, log bridge', 27: 'Circus tent', 28: 'Dirt arena with numbered pens', 29: 'Wooden boardwalks, multi-level', 30: 'Ice rink',
};

export const asset = (ctx, path) => {
  const a = ctx.data.get(path);
  if (!a) throw new Error(`${path} is not on this disc`);
  return a;
};
const bytesOf = async (ctx, path) => (await ctx.data.readAsset(asset(ctx, path))).bytes;

/** NITRO.EXE tables (start grids, line schedule, surface physics, motion names), read from the CD. */
export function exeTables(ctx) {
  return ctx.cache('track:exe', async () => {
    try { return readExeTrackTables(await bytesOf(ctx, 'NITRO.EXE')); } catch (e) { console.warn('[track] NITRO.EXE tables unavailable', e); return null; }
  });
}

export async function gamedataFor(ctx, n) {
  const gd = await ctx.gamedata();
  return gd?.tracks?.find((t) => t.number === n) || null;
}

export const background = (ctx, n) => ctx.cache(`track:bg:${n}`, async () => decodeIFF(await bytesOf(ctx, `TRACKS/TRACK${pad2(n)}.LB_`), { thumbnail: false }));
export const mask = (ctx, n) => ctx.cache(`track:mask:${n}`, async () => decodeIFF(await bytesOf(ctx, `MASKS/TRACK${pad2(n)}M.LB_`), { thumbnail: false }));
export const trackData = (ctx, n) => ctx.cache(`track:data:${n}`, async () => decodeTrackData(await bytesOf(ctx, `DATA/TRACK${pad2(n)}.DA_`)));
export const paths = (ctx, n) => ctx.cache(`track:paths:${n}`, () => Promise.all(Array.from({ length: 8 }, async (_, k) => ({ index: k, path: `PATHS/P_${pad2(n)}_0${k}.BI_`, ...decodePath(await bytesOf(ctx, `PATHS/P_${pad2(n)}_0${k}.BI_`)) }))));
export const sprites = (ctx, path) => ctx.cache(`track:spr:${path}`, async () => parseSprites(await bytesOf(ctx, path)));
export const grd = (ctx, path) => ctx.cache(`track:grd:${path}`, async () => decodeGRD(await bytesOf(ctx, path)));
export const preview = (ctx, n) => ctx.cache(`track:pre:${n}`, async () => decodeIFF(await bytesOf(ctx, `PICTURES/PRE${pad2(n)}.LB_`), { thumbnail: false }));

/** Facts used by cards and badges, computed from the decoded DATA grid. */
export function dataFacts(td) {
  const L = td.layers;
  const h1 = L[1].histogram, h2 = L[2].histogram, h0 = L[0].histogram, h3 = L[3].histogram;
  const surfaces = Object.keys(h1).map(Number).filter((v) => v >= 1 && v <= 15);
  const stalls = [0, 1, 2, 3].filter((s) => h1[0x80 + s]).map((s) => s + 1);
  const bridge = Object.keys(h2).map(Number).some((v) => v !== 0 && v !== 3);
  const sectors = Object.keys(h3).map(Number).filter((v) => v >= 0x11 && v <= 0x3b).length;
  const zones = Object.keys(h0).map(Number).filter((v) => v);
  return { surfaces, stalls, pits: stalls.length > 0, bridge, sectors, zones,
    snow: surfaces.includes(13), ice: surfaces.includes(15), sand: surfaces.includes(3), toxic: surfaces.includes(12) };
}

/** Everything the track page needs, loaded in parallel. */
export async function loadTrack(ctx, n) {
  const tf = trackFiles(n);
  const [bg, mk, td, ps, exe, gd] = await Promise.all([background(ctx, n), mask(ctx, n), trackData(ctx, n), paths(ctx, n), exeTables(ctx), gamedataFor(ctx, n)]);
  const grid = gridFor(n, exe);
  const schedule = exe?.schedule?.[n] || null;
  const surfaceTable = exe?.surfaces ? Object.fromEntries(exe.surfaces.map((s) => [s.value, { ...SURFACES[s.value], p: s.p, fromExe: true }])) : SURFACES;
  const motionFiles = exe?.motion?.[n] || tf.files.filter((f) => f.role === 'motion').map((f) => f.path);
  const carBank = exe?.cars ? exe.cars[n] : (TRACKS_WITH_CAR_BANKS.includes(n) ? `SPRITES/CAR${pad2(n)}.SP_` : null);
  return { n, id: pad2(n), name: TRACK_NAMES[n], files: tf.files, bg, mask: mk, data: td, paths: ps, exe, gd, grid, schedule, surfaceTable, motionFiles, carBank, facts: dataFacts(td) };
}
