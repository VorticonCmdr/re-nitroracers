// Fallback viewer for binaries with no dedicated viewer yet: a format summary + the hex view.
// Large uncompressed files are paged in lazily via Range reads instead of being read whole.
import { defineViewer } from '../registry.js';

export default defineViewer({
  id: 'hex',
  title: 'Hex',
  match: (a) => (a.source === 'iso' ? 1 : 0),
  async render(container, asset, ctx) {
    const { h, createHexView, formatBytes } = ctx.ui;
    const big = !asset.compressed && asset.size > 1 << 20;
    const source = await ctx.data.sourceFor(asset, { decoded: asset.compressed });
    let label = asset.label;
    if (!big) { try { label = (await ctx.data.detect(asset)).label; } catch { /* */ } }
    else {
      const head = await source.read(0, Math.min(64, source.size));
      if (head[0] === 0x4d && head[1] === 0x5a) label = 'MZ executable (DOS/Windows)';
    }
    const banner = h('div.hex-banner',
      h('div.hex-banner-main', h('b', label), h('span.dim', ` · ${formatBytes(source.size)}${asset.compressed ? ` decompressed from ${formatBytes(asset.size)}` : ''}`)),
      h('span.dim', 'No dedicated viewer for this format yet — showing bytes'));
    const host = h('div.hex-host');
    container.append(h('div.hex-fallback', banner, host));
    const hv = createHexView(host, { source, title: asset.compressed ? 'Decompressed' : null });
    return () => hv.dispose();
  },
});
