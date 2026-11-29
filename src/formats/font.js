/**
 * Nitro Racers bitmap fonts (FONTS/*.FN_ after LZSS decompression). Dependency-free, Node + browser.
 *
 * Layout (verified, all 5 fonts):
 *   u8  spaceWidth     advance used for characters without a glyph (space); INFO 10, INGAME 10, MENU 21, SHOP 9, STANDARD 6
 *   u8  lineHeight     >= tallest glyph; INFO 14, INGAME 14, MENU 23, SHOP 14, STANDARD 8
 *   u32 offset[256]    relative to byte 1026 (= end of this table), offset[0] = 0
 *   256 sprite frames  u16 w,h,hotX,hotY + w*h bytes; undefined characters are 0x0 frames
 *
 * Character codes are DOS code page 850 (accented capitals at 181..237 only make sense in CP850;
 * LANGUAGE/SHOP*.TXT use the same codes). Pixel values are small colour numbers (0 = transparent):
 *   MENU 1 = face, 2 = outline; INFO 1 = face, 2..4 = shading; SHOP 1 = face, 2..4 coloured gauge pixels,
 *   STANDARD 1 = face; INGAME uses absolute palette indices 112..120 (a track-palette range the game sets at
 *   run time). Glyphs carry their own 1-px side bearings, so advance = glyph width. See docs/findings/fonts.md.
 */
import { tryTable } from './sprite.js';

/** CP850 code -> Unicode for 128..255. */
export const CP850 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';

export function codeToChar(code) { return code < 128 ? String.fromCharCode(code) : CP850[code - 128]; }
export function charToCode(ch) {
  const u = ch.codePointAt(0);
  if (u < 128) return u;
  const i = CP850.indexOf(ch);
  return i >= 0 ? 128 + i : -1;
}

/** Non-text pictograms found in the fonts (verified visually). */
export const SPECIAL_GLYPHS = {
  INGAME: { 33: '"NITRO" label', 64: '"MONEY" label', '93-124': 'bar gauge, 32 fill levels (full → empty)', 125: 'spanner icon' },
  SHOP: { 0: 'tick icon', 31: 'arrow', 91: 'red ring icon', 92: 'red grille icon', '93-96': 'RGB bar gauge levels', '97-109': 'alternate set: 97 symbol, 98-107 digits 0-9, 108 D-like, 109 comma', '110-122': 'bar gauge levels (shrinking)' },
  STANDARD: { 255: '173x35 near-empty frame (junk)' },
};

/** parseFont(decompressed) -> { spaceWidth, lineHeight, headerA, headerB, glyphs: [{ code, char, width, height, hotX, hotY, pixels }], byCode } */
export function parseFont(b) {
  if (!(b instanceof Uint8Array)) b = new Uint8Array(b);
  const frames = tryTable(b, 2, 256);
  if (!frames) throw new Error('not a Nitro Racers font (offset table does not tile the data)');
  const glyphs = [];
  const byCode = new Array(256).fill(null);
  for (const f of frames) {
    if (!f.width || !f.height) continue;
    const g = { code: f.index, char: codeToChar(f.index), width: f.width, height: f.height, hotX: f.hotX, hotY: f.hotY, pixels: f.pixels };
    glyphs.push(g); byCode[f.index] = g;
  }
  const colours = new Set(); for (const g of glyphs) for (const p of g.pixels) colours.add(p);
  colours.delete(0);
  return { spaceWidth: b[0], lineHeight: b[1], headerA: b[0], headerB: b[1], glyphs, byCode, colourValues: [...colours].sort((a, c) => a - c) };
}

/**
 * layoutText(font, text, { letterSpacing = 0, lineHeight = font.lineHeight, upperCase = auto })
 *   -> { width, height, placements: [{ glyph, x, y, code }], missing: [chars] }
 * x,y = top-left of each glyph bitmap. Glyphs are aligned vertically on their hot spot (hotY), which
 * centres them on the line exactly as the hot-spot blitter does; '\n' starts a new line.
 * Characters without a glyph advance by font.spaceWidth. Text is upper-cased unless upperCase: false (use that to reach the pictogram codes).
 */
export function layoutText(font, text, opts = {}) {
  const letterSpacing = opts.letterSpacing ?? 0;
  const lh = opts.lineHeight ?? font.lineHeight;
  // No font has real lower-case letters (INGAME/SHOP reuse 97..124 for gauges / alternate digits), so upper-case by default.
  const upper = opts.upperCase ?? true;
  const s = upper ? String(text).toUpperCase() : String(text);
  const mid = Math.floor(lh / 2);
  const placements = []; const missing = [];
  let x = 0, y = 0, maxW = 0;
  for (const ch of s) {
    if (ch === '\n') { maxW = Math.max(maxW, x); x = 0; y += lh; continue; }
    const code = charToCode(ch);
    const g = code >= 0 ? font.byCode[code] : null;
    if (!g) { if (ch !== ' ') missing.push(ch); x += font.spaceWidth + letterSpacing; continue; }
    placements.push({ glyph: g, code, x, y: y + mid - g.hotY });
    x += g.width + letterSpacing;
  }
  maxW = Math.max(maxW, x);
  return { width: maxW, height: y + lh, placements, missing };
}

/**
 * Render a layout to RGBA. colours: map colour value -> [r,g,b] (e.g. {1:[255,255,255],2:[200,0,0]}),
 * or a 768-byte palette (used for INGAME's absolute indices). Returns { width, height, rgba }.
 */
export function renderText(font, text, colours, opts = {}) {
  const lay = layoutText(font, text, opts);
  const W = Math.max(1, lay.width), H = Math.max(1, lay.height);
  const rgba = new Uint8ClampedArray(W * H * 4);
  const pal = colours && colours.length === 768 ? colours : null;
  for (const { glyph: g, x, y } of lay.placements) {
    for (let j = 0; j < g.height; j++) for (let i = 0; i < g.width; i++) {
      const v = g.pixels[j * g.width + i]; if (!v) continue;
      const px = x + i, py = y + j; if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const c = pal ? [pal[v * 3], pal[v * 3 + 1], pal[v * 3 + 2]] : (colours?.[v] ?? [255, 255, 255]);
      const o = (py * W + px) * 4; rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
    }
  }
  return { width: W, height: H, rgba, layout: lay };
}
