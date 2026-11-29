/**
 * Shared image helpers (dependency-free, Node + browser).
 *
 *   indexedToRGBA(pixels, palette, { transparentIndex } = {}) -> Uint8ClampedArray(pixels.length*4)
 *     pixels: Uint8Array of palette indices; palette: Uint8Array(768) RGB888 (shorter is fine, missing = black).
 *     transparentIndex (optional number): that index gets alpha 0.
 *
 *   paletteFromRGB6(bytes) -> Uint8Array(768)   scale a 6-bit VGA palette (0..63) to 8 bits.
 */
export function indexedToRGBA(pixels, palette, opts = {}) {
  const t = opts.transparentIndex;
  const hasT = typeof t === 'number' && t >= 0;
  const n = pixels.length;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const c = pixels[i];
    const p = c * 3;
    out[j] = palette[p] || 0;
    out[j + 1] = palette[p + 1] || 0;
    out[j + 2] = palette[p + 2] || 0;
    out[j + 3] = hasT && c === t ? 0 : 255;
  }
  return out;
}

export function paletteFromRGB6(bytes) {
  const out = new Uint8Array(768);
  for (let i = 0; i < Math.min(768, bytes.length); i++) {
    const v = bytes[i] & 63;
    out[i] = (v << 2) | (v >> 4);
  }
  return out;
}
