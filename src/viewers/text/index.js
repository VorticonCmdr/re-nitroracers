// Text viewer: README / TXT / INI / CFG / BAT / GRD … with CP437 / Windows-1252 decoding, wrap,
// line numbers and light INI highlighting. Also draws "page" thumbnails for the grid.
import { defineViewer } from '../registry.js';
import { decodeText } from '../../app/encoding.js';

const TEXT_EXT = new Set(['TXT', 'CFG', 'INI', 'BAT', 'BKP', 'CUE', 'GRD', 'CL', 'GID']);
const ENCODINGS = [{ value: 'auto', label: 'Auto' }, { value: 'cp437', label: 'CP437' }, { value: 'windows-1252', label: '1252' }, { value: 'utf-8', label: 'UTF-8' }];

function highlightLine(line, ext, h) {
  if (ext === 'INI' || ext === 'CFG' || ext === 'BKP') {
    if (/^\s*[;#]/.test(line)) return h('span.tx-comment', line);
    let m;
    if ((m = /^(\s*)(\[[^\]]*\])(.*)$/.exec(line))) return [m[1], h('span.tx-section', m[2]), m[3]];
    if ((m = /^(\s*)([^=]+?)(\s*=\s*)(.*)$/.exec(line))) return [m[1], h('span.tx-key', m[2]), h('span.tx-punct', m[3]), h('span.tx-val', m[4])];
  }
  if (ext === 'BAT') {
    if (/^\s*(rem\b|::)/i.test(line)) return h('span.tx-comment', line);
    const m = /^(\s*@?)(\w+)(.*)$/.exec(line);
    if (m) return [m[1], h('span.tx-key', m[2]), m[3]];
  }
  if (/^\s*[-=_]{8,}\s*$/.test(line)) return h('span.tx-rule', line);
  return line;
}

export default defineViewer({
  id: 'text',
  title: 'Text',
  match(a) {
    if (a.source === 'doc') return 5;
    if (a.source !== 'iso') return 0;
    if (a.kind === 'text') return 40;
    if (TEXT_EXT.has(a.ext)) return a.ext === 'GRD' ? 20 : 30;
    if (a.dir === 'LANGUAGE') return 40;
    return 0;
  },
  async thumbnail(asset, ctx) {
    if (asset.size > 256 * 1024 || asset.source !== 'iso') return null;
    const { text } = await ctx.data.readText(asset);
    const W = 240, H = 180, c = document.createElement('canvas');
    c.width = W * 2; c.height = H * 2;
    const g = c.getContext('2d');
    g.scale(2, 2);
    const light = document.documentElement.dataset.theme === 'light';
    g.fillStyle = light ? '#ffffff' : '#14171b'; g.fillRect(0, 0, W, H);
    g.fillStyle = light ? '#3d434b' : '#9aa1ab';
    g.font = '7px ui-monospace, Menlo, monospace';
    const lines = text.replace(/\r/g, '').split('\n').slice(0, 22);
    lines.forEach((l, i) => g.fillText(l.replace(/\t/g, '    ').slice(0, 64), 14, 16 + i * 7.6));
    return c;
  },
  async render(container, asset, ctx) {
    const { h, createSegmented, button } = ctx.ui;
    const { bytes } = await ctx.data.readAsset(asset);
    let enc = ctx.settings.get('text.encoding', 'auto');
    let wrap = ctx.settings.get('text.wrap', true);
    const pre = h('div.tx-body', { tabindex: '0', role: 'document', 'aria-label': `${asset.name} text` });
    const encInfo = h('span.tx-info.mono');
    const draw = () => {
      const { text, encoding } = decodeText(bytes, enc);
      const lines = text.replace(/\r\n?/g, '\n').split('\n');
      if (lines.at(-1) === '') lines.pop();
      const frag = document.createDocumentFragment();
      lines.forEach((l, i) => frag.append(h('div.tx-line', h('span.tx-ln', String(i + 1)), h('span.tx-src', highlightLine(l.replace(/\x1a.*$/, ''), asset.ext, h) || '​'))));
      pre.replaceChildren(frag);
      pre.classList.toggle('wrap', wrap);
      encInfo.textContent = `${lines.length} lines · ${enc === 'auto' ? `auto → ${encoding}` : encoding}${/\r\n/.test(text) ? ' · CRLF' : ''}`;
    };
    const encSeg = createSegmented({ items: ENCODINGS, value: enc, ariaLabel: 'Encoding', onChange: (v) => { enc = v; ctx.settings.set('text.encoding', v); draw(); } });
    const wrapBtn = button({ icon: 'list', label: 'Wrap', size: 'sm', pressed: wrap, onClick: () => { wrap = !wrap; wrapBtn.setPressed(wrap); ctx.settings.set('text.wrap', wrap); draw(); } });
    container.append(h('div.tx', h('div.tx-toolbar', encInfo, h('div.spacer'), wrapBtn, encSeg.el), pre));
    draw();
  },
  async inspector(asset, ctx) {
    const { bytes } = await ctx.data.readAsset(asset);
    const { text, encoding } = decodeText(bytes, 'auto');
    return [
      { label: 'Encoding', value: encoding },
      { label: 'Lines', value: text.split('\n').length.toLocaleString('en-US') },
      { label: 'Line ends', value: /\r\n/.test(text) ? 'CRLF (DOS)' : 'LF' },
      { label: 'EOF mark', value: bytes.includes(0x1a) ? '^Z (0x1A) present' : null },
    ];
  },
});
