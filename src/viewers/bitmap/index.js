// BMP / ICO / PCX viewer: pixel stage + palette (for indexed images) with index highlight.
import { defineViewer } from '../registry.js';
import { decodeBitmap, histogram } from './decode.js';
import { indexedToImageData } from '../../ui/stage.js';

const EXT = new Set(['BMP', 'ICO', 'PCX']);
const decodeFor = (asset, ctx) => ctx.cache(`bitmap:${asset.id}`, async () => decodeBitmap((await ctx.data.readAsset(asset)).bytes, asset.ext));

function toCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const data = img.rgba ? new ImageData(new Uint8ClampedArray(img.rgba), img.width, img.height) : indexedToImageData(img.indices, img.width, img.height, img.palette);
  c.getContext('2d').putImageData(data, 0, 0);
  return c;
}

export default defineViewer({
  id: 'bitmap',
  title: 'Image',
  match: (a) => (a.source === 'iso' && EXT.has(a.ext) ? 80 : 0),
  async thumbnail(asset, ctx) { return toCanvas(await decodeFor(asset, ctx)); },
  async render(container, asset, ctx) {
    const { h, createStage, createPaletteGrid, createSplit } = ctx.ui;
    const img = await decodeFor(asset, ctx);
    const indexed = !!img.indices && !img.rgba;
    const layout = h('div.bm-layout');
    container.append(layout);
    let stage, pal;
    if (indexed) {
      const split = createSplit(layout, { side: 'end', size: 264, min: 200, max: 400, storageKey: 'bitmap.palette', autoCollapseBelow: 560 });
      stage = createStage(split.main, { settings: ctx.settings, exportName: asset.base, onHover: (i) => pal?.select(i?.index ?? null) });
      const side = h('div.bm-side', h('div.side-title', 'Palette'));
      split.side.append(side);
      pal = createPaletteGrid(side, { palette: img.palette, used: histogram(img.indices), onSelect: (i) => stage.highlightIndex(i) });
      side.append(h('p.side-hint', 'Click a swatch to isolate its pixels. Hover the image to find a pixel’s index.'));
    } else {
      stage = createStage(layout, { settings: ctx.settings, exportName: asset.base });
    }
    stage.setImage(img.rgba ? { width: img.width, height: img.height, rgba: img.rgba } : img);
    stage.el.focus({ preventScroll: true });
    return () => { stage.dispose(); pal?.dispose(); };
  },
  async inspector(asset, ctx) {
    const img = await decodeFor(asset, ctx);
    const i = img.info;
    return [
      { label: 'Dimensions', value: `${img.width} × ${img.height}`, mono: true },
      { label: 'Format', value: i.format },
      { label: 'Depth', value: `${i.bpp * (i.planes || 1)}-bit${i.planes > 1 ? ` (${i.planes} planes × ${i.bpp})` : ''}` },
      { label: 'Compression', value: i.compression || i.encoding },
      { label: 'Palette', value: i.palette || (i.colors ? `${i.colors} colours` : null) },
      { label: 'Colours used', value: img.indices ? String(histogram(img.indices).filter(Boolean).length) : null },
      { label: 'Entries', value: i.entries },
    ];
  },
});
