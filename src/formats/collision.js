/**
 * CAR2CAR.DA_ (root dir, LZSS) — car-vs-car collision zone masks. Dependency-free, Node + browser.
 *
 * 32 frames back to back (verified): u16 widthBytes, u16 height, u16 hotX (pixels), u16 hotY,
 * then widthBytes*height bytes, 2 bits per pixel, 4 pixels per byte, leftmost pixel in the top bits.
 * Frame k = car heading k (0 = facing down the screen / south, clockwise on screen by 11.25 deg per step;
 * see HEADINGS in sprite-meta.js). Values (inferred from the shapes over CARDD 0x7C + k):
 * 0 = outside, 1 = body sides/middle, 2 = front (bonnet), 3 = rear (boot).
 */
import { trySequence } from './sprite.js';

export const ZONES = ['outside', 'side', 'front', 'rear'];

/** parseCollisionMasks(decompressed) -> { frames: [{ index, heading, width, height, widthBytes, hotX, hotY, zones: Uint8Array(width*height) }] } */
export function parseCollisionMasks(b) {
  if (!(b instanceof Uint8Array)) b = new Uint8Array(b);
  const raw = trySequence(b);
  if (!raw) throw new Error('not a CAR2CAR mask file');
  const frames = raw.map((f) => {
    const wb = f.width, w = wb * 4, h = f.height;
    const zones = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let xb = 0; xb < wb; xb++) {
      const v = f.pixels[y * wb + xb];
      for (let k = 0; k < 4; k++) zones[y * w + xb * 4 + k] = (v >> (6 - 2 * k)) & 3;
    }
    return { index: f.index, heading: f.index * 11.25, width: w, height: h, widthBytes: wb, hotX: f.hotX, hotY: f.hotY, zones };
  });
  return { frames };
}
