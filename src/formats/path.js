/**
 * PATHS/P_tt_nn.BI_ decoder (after LZSS decompression): computer-car racing lines.
 *
 * Format (verified: all 240 files; semantics verified in NITRO.EXE AI routine @0x199bb):
 *   records of 4 x s16 LE:  x, y, speed, sector
 *   terminated by one record (-1, -1, -1, -1). 107 files are just the terminator (unused line slot).
 *
 *   x, y    waypoint in 640x480 track pixels. A car aims at the current waypoint and advances
 *           when it is within 64 px of it ...
 *   sector  ... AND its current lap sector (DATA layer 3) equals sector + 0x11
 *           (sector = 0x7F would mean "no sector check"; never used).
 *   speed   target speed in percent of the car's top speed (12..108; 100 = flat out).
 *   After the terminator the car wraps to waypoint 0 and picks its next line: each track has
 *   an 8x8 schedule in NITRO.EXE (car slot x lap mod 8 -> line 0..7), see track.js.
 *
 *   decodePath(bytes) -> { points: [{ x, y, speed, sector }], terminated: boolean, empty: boolean,
 *                          sectors: number[] (distinct, sorted), length: number (polyline px, closed) }
 */
export function decodePath(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const points = [];
  let terminated = false;
  for (let o = 0; o + 8 <= b.length; o += 8) {
    const x = dv.getInt16(o, true), y = dv.getInt16(o + 2, true);
    const speed = dv.getInt16(o + 4, true), sector = dv.getInt16(o + 6, true);
    if (x === -1) { terminated = true; break; }
    points.push({ x, y, speed, sector });
  }
  let length = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    length += Math.hypot(q.x - p.x, q.y - p.y);
  }
  const sectors = [...new Set(points.map((p) => p.sector))].sort((a, c) => a - c);
  return { points, terminated, empty: points.length === 0, sectors, length: Math.round(length) };
}

/** Distance (px) at which a waypoint counts as reached (NITRO.EXE constant). */
export const WAYPOINT_RADIUS = 64;

export default decodePath;
