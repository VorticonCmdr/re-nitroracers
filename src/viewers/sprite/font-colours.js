// Colour-number → RGB presets for the bitmap fonts. Fonts (except INGAME) store small colour numbers, not
// palette indices; the run-time mapping is unknown (docs/findings/fonts.md), so these are clearly-labelled
// presets: plausible screen colours, a picture's CMAP taken literally, and a debug ramp.
import { loadPalette } from './shared.js';

const hsl = (hDeg, s, l) => {
  const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + hDeg / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
};
const fixed = (obj) => async () => ({ ...obj });
const fromPicture = (path) => async (ctx, font) => {
  const p = await loadPalette(ctx, path);
  return Object.fromEntries(font.colourValues.map((v) => [v, [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]]));
};
const merge = (base, over) => async (ctx, font) => ({ ...(await base(ctx, font)), ...over });
const debug = async (ctx, font) => Object.fromEntries(font.colourValues.map((v, i) => [v, hsl((i * 360) / Math.max(1, font.colourValues.length) + 10, 0.85, 0.6)]));
const ramp = (from, to) => async (ctx, font) => {
  const vs = font.colourValues, n = Math.max(1, vs.length - 1);
  return Object.fromEntries(vs.map((v, i) => [v, from.map((c, k) => Math.round(c + ((to[k] - c) * i) / n))]));
};

const PRESETS = {
  MENU: [
    { id: 'red', label: 'Menu red (guess)', build: fixed({ 1: [232, 40, 24], 2: [72, 8, 4] }) },
    { id: 'yellow', label: 'Highlighted yellow (guess)', build: fixed({ 1: [255, 214, 32], 2: [96, 48, 0] }) },
    { id: 'white', label: 'White / black outline', build: fixed({ 1: [255, 255, 255], 2: [0, 0, 0] }) },
    { id: 'main', label: 'MAIN.LB_ CMAP, literal', build: fromPicture('PICTURES/MAIN.LB_') },
  ],
  INFO: [
    { id: 'steel', label: 'Steel shading (guess)', build: fixed({ 1: [246, 246, 250], 2: [196, 198, 210], 3: [138, 142, 160], 4: [78, 82, 98] }) },
    { id: 'gold', label: 'Gold shading', build: fixed({ 1: [255, 236, 140], 2: [240, 190, 60], 3: [190, 128, 24], 4: [110, 66, 10] }) },
  ],
  SHOP: [
    { id: 'shop', label: 'Shop: white text, RGB gauges (guess)', build: merge(fromPicture('PICTURES/SHOP.LB_'), { 1: [240, 240, 236], 2: [232, 44, 40], 3: [52, 200, 72], 4: [56, 104, 240] }) },
    { id: 'yellow', label: 'Yellow text', build: merge(fromPicture('PICTURES/SHOP.LB_'), { 1: [255, 214, 32], 2: [232, 44, 40], 3: [52, 200, 72], 4: [56, 104, 240] }) },
    { id: 'pic', label: 'SHOP.LB_ CMAP, literal', build: fromPicture('PICTURES/SHOP.LB_') },
  ],
  STANDARD: [
    { id: 'white', label: 'White (guess)', build: merge(fromPicture('PICTURES/CONTROL.LB_'), { 1: [255, 255, 255] }) },
    { id: 'yellow', label: 'Yellow', build: merge(fromPicture('PICTURES/CONTROL.LB_'), { 1: [255, 214, 32] }) },
    { id: 'pic', label: 'CONTROL.LB_ CMAP, literal', build: fromPicture('PICTURES/CONTROL.LB_') },
  ],
  INGAME: [
    { id: 'hud', label: 'HUD ramp 112→120 (guess)', build: ramp([255, 250, 210], [150, 60, 0]) },
    { id: 'cool', label: 'Cool ramp 112→120', build: ramp([235, 250, 255], [20, 70, 170]) },
    { id: 'track', label: 'TRACK01.LB_ CMAP (stored placeholder)', build: fromPicture('TRACKS/TRACK01.LB_') },
  ],
};

export function presetsFor(name, font) {
  const list = PRESETS[name] || [{ id: 'white', label: 'White', build: async (ctx, f) => Object.fromEntries(f.colourValues.map((v) => [v, [255, 255, 255]])) }];
  return [...list, { id: 'debug', label: 'Debug: one hue per colour number', build: debug }].map((p) => ({ ...p, build: (ctx) => p.build(ctx, font) }));
}

export const ROLE = {
  MENU: { 1: 'face', 2: 'outline' },
  INFO: { 1: 'face', 2: 'shade 1', 3: 'shade 2', 4: 'shade 3' },
  SHOP: { 1: 'text', 2: 'gauge red', 3: 'gauge green', 4: 'gauge blue', 8: 'icon', 9: 'icon', 135: 'tick' },
  STANDARD: { 1: 'face', 178: 'junk glyph 255' },
  INGAME: { 112: 'palette idx' },
};

export const toHex = (c) => `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
export const fromHex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
