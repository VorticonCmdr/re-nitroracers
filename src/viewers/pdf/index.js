// PDF viewer: the browser's native PDF renderer in an iframe, fed from a Blob of the CD file.
import { defineViewer } from '../registry.js';

export default defineViewer({
  id: 'pdf',
  title: 'PDF',
  match: (a) => (a.source === 'iso' && a.ext === 'PDF' ? 90 : 0),
  async render(container, asset, ctx) {
    const { h, button, formatBytes } = ctx.ui;
    const status = h('div.pdf-loading', ctx.ui.spinner(18), h('span', `Reading ${formatBytes(asset.size)} from the CD…`));
    container.append(status);
    const bytes = await ctx.data.readFile(asset);
    if (ctx.disposed) return null;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 8));
    ctx.setActions([button({ icon: 'external', label: 'Open in new tab', size: 'sm', onClick: () => window.open(url, '_blank', 'noopener') })]);
    status.remove();
    container.append(h('div.pdf-wrap', h('iframe.pdf-frame', { src: `${url}#view=FitH`, title: asset.name })));
    ctx.setInspector([{ title: 'PDF', rows: [{ label: 'Header', value: head.trim(), mono: true }, { label: 'Pages', value: (new TextDecoder('latin1').decode(bytes).match(/\/Type\s*\/Page[^s]/g) || []).length || null }] }]);
    return () => setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
});
