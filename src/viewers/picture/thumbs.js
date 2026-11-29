// Grid thumbnails for IFF pictures.
//
// Measured: a full 640×480 decode + canvas costs ≈2.3 ms per picture in Chrome (≈1.3 ms decode alone),
// the 80×60 TINY chunk ≈0.03 ms; but both need the same disc read + LZSS pass, which dominates. So grid cards use the full
// decode (crisp after the registry's high-quality downscale) and the 80×60 TINY is used where it is
// the right size anyway (sequence strips, IFF tab).
import { decodeIFF } from '../../formats/iff.js';
import { indexedCanvas, maskLut } from './decode.js';
import { maskClass } from './meta.js';

let maskThumbLut = null;

export async function thumbnailFor(asset, ctx) {
  const { bytes } = await ctx.data.readAsset(asset);
  const img = decodeIFF(bytes, { thumbnail: false });
  if (asset.dir === 'MASKS') {
    maskThumbLut ||= maskLut((v) => [...maskClass(v).rgb, 255]);
    return indexedCanvas(img.pixels, img.width, img.height, null, maskThumbLut);
  }
  return indexedCanvas(img.pixels, img.width, img.height, img.palette);
}
