/**
 * MOTION/*.GRD decoder: per-heading movement direction tables (plain ASCII, not compressed).
 *
 * Format (verified, all 13 files): 64 decimal numbers separated by commas/tabs/spaces, 8 per line,
 * read as 32 (x, y) pairs = unit direction vectors for the car's 32 headings (11.25 deg apart).
 * NITRO.EXE parses each file into 32 x {float x, float y} and, every frame, moves the car along
 * entry[heading] of the table selected by DATA layer 0 (0 -> slot 0, 1..4 -> slot 1..4).
 * Which file fills which slot is a per-track table in the EXE (see track.js); most slots use
 * DEFAULT.GRD. The variants are DEFAULT rotated by a constant angle, used where the car sprite
 * bank is drawn at an angle (bridge ramps etc.).
 *
 * DEFAULT: heading 0 = (0, 1) = down the screen, 8 = (-1, 0) left, 16 = up, 24 = right.
 *
 * `T29_.GRD` is the same table as T26_03.GRD written with ',' as decimal separator
 * (locale-mangled, "-,191,\t,981,") and is not referenced by NITRO.EXE; we decode it anyway
 * and flag it `garbled: true`.
 *
 *   decodeGRD(textOrBytes) -> { values: number[64], vectors: [{x, y}] (32), rotationDeg, garbled,
 *                               maxNormError (|len-1| worst case) }
 */
export function decodeGRD(input) {
  const text = typeof input === 'string' ? input : bytesToAscii(input);
  const tokens = text.split(/[\s]+/).map((t) => t.replace(/,+$/, '')).filter((t) => t.length);
  let garbled = false;
  const values = tokens.map((t) => {
    let s = t;
    if (s.includes(',') && !s.includes('.')) { s = s.replace(',', '.'); garbled = true; }
    const v = Number(s);
    if (!Number.isFinite(v)) throw new Error(`grd: bad number "${t}"`);
    return v;
  });
  const vectors = [];
  for (let i = 0; i + 1 < values.length; i += 2) vectors.push({ x: values[i], y: values[i + 1] });
  let maxNormError = 0;
  for (const v of vectors) maxNormError = Math.max(maxNormError, Math.abs(Math.hypot(v.x, v.y) - 1));
  const v0 = vectors[0] || { x: 0, y: 1 };
  const rotationDeg = Math.round((Math.atan2(-v0.x, v0.y) * 180) / Math.PI * 10) / 10;
  return { values, vectors, rotationDeg, garbled, maxNormError: Math.round(maxNormError * 1000) / 1000 };
}

function bytesToAscii(b) {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return s;
}

export default decodeGRD;
