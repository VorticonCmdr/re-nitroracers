// Font viewer: live text tester (shop texts / menu labels in 5 languages as presets, missing-glyph report,
// word wrap, PNG export), metrics, colour-number mapping editor with presets, and the 256-code CP850 glyph grid.
import { loadFont, backdropSwatches, backdropCss, exportCanvas, scaled } from './shared.js';
import { presetsFor, ROLE, toHex, fromHex } from './font-colours.js';

const LANGS = [{ id: 'en', label: 'EN', file: 'SHOPENG' }, { id: 'fr', label: 'FR', file: 'SHOPFRE' }, { id: 'de', label: 'DE', file: 'SHOPGER' }, { id: 'it', label: 'IT', file: 'SHOPITA' }, { id: 'es', label: 'ES', file: 'SHOPSPA' }];
const USED_BY = { MENU: 'Main / options / network menus', SHOP: 'Shop, race placings, overall placings', INGAME: 'Race HUD', STANDARD: 'Controls and names screens', INFO: 'Not referenced by NITRO.EXE (unused?)' };

export async function renderFont(container, asset, ctx) {
  const { h, createSegmented, button, icon, formatInt } = ctx.ui;
  const fmod = await import('../../formats/font.js');
  const { layoutText, renderText, codeToChar, SPECIAL_GLYPHS } = fmod;
  const font = await loadFont(ctx, asset);
  const gd = await ctx.gamedata();
  if (ctx.disposed) return;
  const name = asset.base;
  const K = (k) => `sprite.font.${name}.${k}`;
  const presets = presetsFor(name, font);
  let presetId = ctx.settings.get(K('preset'), presets[0].id);
  let colours = await (presets.find((p) => p.id === presetId) || presets[0]).build(ctx);
  const savedCustom = ctx.settings.get(K('custom'), null);
  if (presetId === 'custom' && savedCustom) colours = { ...colours, ...savedCustom };
  let zoom = ctx.settings.get('sprite.font.zoom', 3), bg = ctx.settings.get('sprite.font.bg', '#000000');
  let lang = ctx.settings.get('sprite.font.lang', 'en'), caseMode = ctx.settings.get(K('case'), 'ascii');
  let wrap = ctx.settings.get(K('wrap'), name === 'SHOP' ? 300 : 0), spacing = ctx.settings.get(K('spacing'), 0);
  const special = specialMap(SPECIAL_GLYPHS[name] || {});

  // ---------------------------------------------------------------- toolbar
  const zoomSeg = createSegmented({ items: [1, 2, 3, 4, 6].map((z) => ({ value: z, label: `${z}×` })), value: zoom, ariaLabel: 'Zoom', onChange: (v) => { zoom = v; ctx.settings.set('sprite.font.zoom', v); renderTester(); renderGrid(); } });
  const bd = backdropSwatches(bg, (id) => { bg = id; ctx.settings.set('sprite.font.bg', id); out.style.background = backdropCss(bg); grid.style.setProperty('--fnt-bg', backdropCss(bg)); });
  const presetSel = h('select.select.spr-select', { 'aria-label': 'Colour preset', on: { change: async () => { presetId = presetSel.value; ctx.settings.set(K('preset'), presetId); if (presetId !== 'custom') { colours = await presets.find((p) => p.id === presetId).build(ctx); } else if (savedCustom) colours = { ...colours, ...ctx.settings.get(K('custom'), {}) }; paintColours(); renderTester(); renderGrid(); } } },
    presets.map((p) => h('option', { value: p.id, selected: p.id === presetId }, p.label)), h('option', { value: 'custom', selected: presetId === 'custom' }, 'Custom'));
  const colourChips = h('div.fnt-colours');
  ctx.tabsExtra?.append(zoomSeg.el);
  const toolbar = h('div.fnt-bar', h('span.fnt-bar-l', 'Colours'), presetSel, colourChips, h('span.spacer'), h('span.fnt-bd', h('span.fnt-bar-l', 'Backdrop'), bd), ctx.tabsExtra ? null : zoomSeg.el);

  function paintColours() {
    colourChips.replaceChildren(...font.colourValues.map((v) => {
      const inp = h('input.fnt-cin', { type: 'color', value: toHex(colours[v] || [255, 255, 255]), 'aria-label': `Colour for value ${v}` });
      inp.addEventListener('input', () => {
        colours = { ...colours, [v]: fromHex(inp.value) };
        presetId = 'custom'; presetSel.value = 'custom';
        ctx.settings.set(K('preset'), 'custom'); ctx.settings.set(K('custom'), colours);
        renderTester(); renderGridSoon();
      });
      const role = ROLE[name]?.[v] || (name === 'INGAME' ? 'palette index' : '');
      return h('label.fnt-chip', { attrs: { 'data-tip': `Pixel value ${v}${role ? ` — ${role}` : ''}. Click to pick a colour.` } }, inp, h('span.mono', String(v)), role && name !== 'INGAME' ? h('span.dim', role) : null);
    }));
  }

  // ---------------------------------------------------------------- tester
  const presetsP = buildTextPresets();
  const textSel = h('select.select.spr-select.fnt-presets', { 'aria-label': 'Text preset' });
  const langSeg = createSegmented({ items: LANGS.map((l) => ({ value: l.id, label: l.label, title: `Language for presets: ${l.label}` })), value: lang, ariaLabel: 'Preset language', onChange: async (v) => { lang = v; ctx.settings.set('sprite.font.lang', v); await fillTextPresets(); if (textSel.value) { input.value = (await presetsP).get(textSel.value)?.text ?? input.value; renderTester(); } } });
  const input = h('textarea.input.fnt-input', { rows: 3, spellcheck: false, 'aria-label': 'Text to render' });
  input.value = ctx.settings.get(K('text'), defaultText());
  const caseSeg = createSegmented({ items: [{ value: 'ascii', label: 'Game case', title: 'Upper-case a–z only, keep accented bytes as typed (the SHOP font has lower-case accent glyphs that the shop texts use)' }, { value: 'upper', label: 'All caps' }, { value: 'none', label: 'As typed', title: 'No case mapping — reaches pictogram codes 97–126' }], value: caseMode, ariaLabel: 'Case mapping', onChange: (v) => { caseMode = v; ctx.settings.set(K('case'), v); renderTester(); } });
  const wrapIn = h('input.input.input-sm.mono.fnt-num', { type: 'number', min: '0', max: '640', step: '10', value: String(wrap), 'aria-label': 'Wrap width in pixels (0 = off)' });
  wrapIn.addEventListener('input', () => { wrap = Math.max(0, Number(wrapIn.value) || 0); ctx.settings.set(K('wrap'), wrap); renderTester(); });
  const spIn = h('input.input.input-sm.mono.fnt-num', { type: 'number', min: '-4', max: '16', step: '1', value: String(spacing), 'aria-label': 'Extra letter spacing in pixels' });
  spIn.addEventListener('input', () => { spacing = Number(spIn.value) || 0; ctx.settings.set(K('spacing'), spacing); renderTester(); });
  const outCanvas = h('canvas.pixelated.fnt-out-c');
  const out = h('div.fnt-out', { style: { background: backdropCss(bg) } }, outCanvas);
  const outInfo = h('div.fnt-out-info');
  const expBtn = button({ icon: 'download', label: 'PNG', size: 'sm', variant: 'subtle', title: 'Export the rendered text (⇧-click: at the current zoom)', onClick: (e) => { const c = lastRender(); if (c) exportCanvas(e.shiftKey ? scaled(c, zoom) : c, `${name}_${input.value.slice(0, 24) || 'text'}`); } });
  const tester = h('section.fnt-card',
    h('div.fnt-card-h', h('h2', 'Text tester'), h('span.spacer'), textSel, langSeg.el),
    input,
    h('div.fnt-opts', caseSeg.el, h('label.fnt-opt', 'Wrap', wrapIn, h('span.dim', 'px')), h('label.fnt-opt', 'Spacing', spIn, h('span.dim', 'px')), h('span.spacer'), expBtn),
    out, outInfo);
  input.addEventListener('input', () => { ctx.settings.set(K('text'), input.value); textSel.value = ''; renderTester(); });
  textSel.addEventListener('change', async () => { const p = (await presetsP).get(textSel.value); if (p) { input.value = p.text; if (p.caseMode) { caseMode = p.caseMode; caseSeg.set(p.caseMode); } ctx.settings.set(K('text'), input.value); renderTester(); } });

  function transform(s) {
    if (caseMode === 'upper') return s.toUpperCase();
    if (caseMode === 'ascii') return s.replace(/[a-z]/g, (c) => c.toUpperCase());
    return s;
  }
  function wrapText(s) {
    if (!wrap) return s;
    const wOf = (t) => layoutText(font, t, { upperCase: false, letterSpacing: spacing }).width;
    const sp = wOf(' ') || font.spaceWidth;
    return s.split('\n').map((para) => {
      const words = para.split(/ +/); const lines = []; let line = '', lw = 0;
      for (const w of words) {
        const ww = wOf(w);
        if (line && lw + sp + ww > wrap) { lines.push(line); line = w; lw = ww; } else { line = line ? `${line} ${w}` : w; lw = line === w ? ww : lw + sp + ww; }
      }
      lines.push(line);
      return lines.join('\n');
    }).join('\n');
  }
  let last = null;
  const lastRender = () => last;
  function renderTester() {
    const text = wrapText(transform(input.value));
    const r = renderText(font, text, colours, { upperCase: false, letterSpacing: spacing });
    const c = outCanvas;
    c.width = r.width; c.height = r.height;
    c.getContext('2d').putImageData(new ImageData(r.rgba, r.width, r.height), 0, 0);
    const avail = Math.max(60, (out.clientWidth || 800) - 34);
    const z = r.width * zoom > avail ? Math.max(1, Math.floor(avail / r.width)) : zoom;
    c.style.width = `${r.width * z}px`; c.style.height = `${r.height * z}px`;
    last = c;
    const miss = [...new Set(r.layout.missing)];
    const lines = text.split('\n').length;
    outInfo.replaceChildren(
      h('span.mono.dim', `${r.width} × ${r.height} px · ${lines} line${lines > 1 ? 's' : ''} · ${r.layout.placements.length} glyphs${z !== zoom ? ` · shown at ${z}× to fit` : ''}`),
      miss.length ? h('span.fnt-miss', icon('alert', 12), `${miss.length} missing:`, miss.slice(0, 40).map((ch) => h('code.fnt-miss-c', { attrs: { 'data-tip': `${JSON.stringify(ch)} — ${cpCode(ch)} — no glyph, advances by space width ${font.spaceWidth}` } }, ch === '\t' ? '⇥' : ch))) : h('span.fnt-ok', icon('info', 12), 'every character has a glyph'));
  }
  const cpCode = (ch) => { const c = fmod.charToCode(ch); return c < 0 ? 'not in CP850' : `code ${c} (0x${c.toString(16).toUpperCase()})`; };
  function defaultText() {
    return { MENU: 'ARCADE TRACK\nMANAGEMENT', SHOP: 'SHOP FONT 0123456789', INGAME: 'LAP 3   ! 120   @ 2000', STANDARD: 'PLAYER 1  CONFIG', INFO: 'INFO 0123456789' }[name] || name;
  }

  async function buildTextPresets() {
    const m = new Map();
    for (const l of LANGS) {
      const a = ctx.data.get(`LANGUAGE/${l.file}.TXT`);
      if (!a) continue;
      try {
        const { bytes } = await ctx.data.readAsset(a);
        let s = ''; for (const b of bytes) s += b === 13 ? '' : b === 10 ? '\n' : codeToChar(b);
        s.split('\n').map((x) => x.trim()).filter(Boolean).forEach((line, i) => m.set(`shop:${l.id}:${i}`, { group: 'shop', lang: l.id, label: `Shop ${i + 1}: ${line.slice(0, 48)}${line.length > 48 ? '…' : ''}`, text: line }));
      } catch (e) { console.warn('shop text', e); }
    }
    (gd?.menus || []).forEach((menu, k) => {
      for (const l of LANGS) {
        const labels = (menu.items || []).map((it) => it.label?.[l.id]).filter(Boolean);
        if (labels.length) m.set(`menu:${l.id}:${k}`, { group: 'menu', lang: l.id, label: `${menu.picture?.split('/').pop().replace('.LB_', '') || `Menu ${k + 1}`}: ${labels.slice(0, 3).join(' · ')}${labels.length > 3 ? ' …' : ''}`, text: labels.join('\n') });
        const vals = (menu.items || []).flatMap((it) => it.values?.[l.id] || []).filter((v) => /[A-Z]/i.test(v));
        if (vals.length) m.set(`menuv:${l.id}:${k}`, { group: 'menu', lang: l.id, label: `${menu.picture?.split('/').pop().replace('.LB_', '') || `Menu ${k + 1}`} values: ${vals.slice(0, 3).join(' · ')}…`, text: [...new Set(vals)].join('\n') });
      }
    });
    const eng = Object.values(gd?.strings?.english || {});
    if (eng.length) m.set('msg:all', { group: 'msg', label: 'Game messages (English, from NITRO.EXE)', text: eng.map((s) => s.trim()).join('\n') });
    if (gd?.strings?.positions) m.set('msg:pos', { group: 'msg', label: 'Finishing positions', text: gd.strings.positions.join(' ') });
    m.set('font:charset', { group: 'font', label: 'Every glyph in this font', text: chunk(font.glyphs.map((g) => g.char).join(''), 32), caseMode: 'none' });
    m.set('font:pangram', { group: 'font', label: 'Pangram', text: 'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789' });
    if (special.size) m.set('font:special', { group: 'font', label: 'Pictogram glyphs', text: chunk([...special.keys()].map((c) => codeToChar(c)).join(''), 16), caseMode: 'none' });
    return m;
  }
  const chunk = (s, n) => (s.match(new RegExp(`[\\s\\S]{1,${n}}`, 'g')) || []).join('\n');
  async function fillTextPresets() {
    const m = await presetsP;
    const groups = { shop: `Shop texts (LANGUAGE/SHOP*.TXT) · ${lang.toUpperCase()}`, menu: `Menu labels (NITRO.EXE) · ${lang.toUpperCase()}`, msg: 'Game strings', font: 'This font' };
    textSel.replaceChildren(h('option', { value: '' }, 'Presets…'), ...Object.entries(groups).map(([gk, gl]) => h('optgroup', { label: gl },
      [...m].filter(([, p]) => p.group === gk && (!p.lang || p.lang === lang)).map(([k, p]) => h('option', { value: k }, p.label)))));
  }

  // ---------------------------------------------------------------- metrics
  const hs = font.glyphs.map((g) => g.height), ws = font.glyphs.map((g) => g.width);
  const metric = (k, v, hint) => h('div.fnt-metric', { attrs: hint ? { 'data-tip': hint } : {} }, h('div.fnt-metric-k', k), h('div.fnt-metric-v.mono', v));
  const metrics = h('section.fnt-card',
    h('div.fnt-card-h', h('h2', 'Metrics')),
    h('div.fnt-metrics',
      metric('Space width', `${font.spaceWidth} px`, 'Header byte A: advance for characters without a glyph (space)'),
      metric('Line height', `${font.lineHeight} px`, 'Header byte B: ≥ tallest letter glyph'),
      metric('Glyphs', `${font.glyphs.length} / 256`),
      metric('Glyph height', Math.min(...hs) === Math.max(...hs) ? `${hs[0]} px` : `${Math.min(...hs)}–${Math.max(...hs)} px`),
      metric('Glyph width', `${Math.min(...ws)}–${Math.max(...ws)} px`),
      metric('Colour values', font.colourValues.join(' '), name === 'INGAME' ? 'Absolute palette indices (a track-palette range set at run time)' : 'Small colour numbers, mapped to colours at draw time'),
    ),
    h('p.fnt-rule', h('b', 'Advance rule: '), 'advance = glyph width (glyphs carry their own 1-px side bearings); missing characters advance by the space width. Glyphs are centred vertically on their hot spot: top = line top + ⌊line height / 2⌋ − hotY.'));

  // ---------------------------------------------------------------- glyph grid
  const grid = h('div.fnt-grid', { role: 'grid', 'aria-label': 'Glyphs by character code', style: { '--fnt-bg': backdropCss(bg) } });
  const glyphs = h('section.fnt-card', h('div.fnt-card-h', h('h2', 'Glyphs'), h('span.dim', `CP850 · ${font.glyphs.length} defined · pictograms marked`), h('span.spacer'), h('span.fnt-legend', h('i.sp'), 'pictogram', h('i.em'), 'empty')), grid);
  let selCode = null, gridT = 0;
  const renderGridSoon = () => { clearTimeout(gridT); gridT = setTimeout(renderGrid, 60); };
  function glyphCanvas(g) {
    const c = h('canvas.pixelated'); c.width = g.width; c.height = g.height;
    const d = new ImageData(g.width, g.height);
    for (let i = 0; i < g.pixels.length; i++) { const v = g.pixels[i]; if (!v) continue; const col = colours[v] || [255, 255, 255]; d.data[i * 4] = col[0]; d.data[i * 4 + 1] = col[1]; d.data[i * 4 + 2] = col[2]; d.data[i * 4 + 3] = 255; }
    c.getContext('2d').putImageData(d, 0, 0);
    return c;
  }
  function renderGrid() {
    const maxGH = Math.max(...hs), gz = Math.max(1, Math.min(zoom, Math.floor(56 / Math.max(maxGH, 1)) || 1));
    grid.style.setProperty('--cell-h', `${Math.min(Math.max(maxGH * gz, 24), 80) + 22}px`);
    grid.replaceChildren(...Array.from({ length: 256 }, (_, code) => {
      const g = font.byCode[code], sp = special.get(code);
      const ch = codeToChar(code);
      const label = code < 32 || code === 127 ? '·' : code === 32 ? '␠' : ch;
      const c = g ? glyphCanvas(g) : null;
      if (c) { const z = g.width * gz > 92 ? Math.max(1, Math.floor(92 / g.width)) : gz; c.style.width = `${g.width * z}px`; c.style.height = `${g.height * z}px`; }
      return h('button.fnt-cell', { type: 'button', role: 'gridcell', class: `${g ? '' : 'empty'} ${sp ? 'special' : ''}`, 'aria-pressed': String(code === selCode), dataset: { code },
        attrs: { 'data-tip': `${code} · 0x${code.toString(16).toUpperCase().padStart(2, '0')} · ${label}${g ? ` · ${g.width}×${g.height}` : ' · no glyph'}${sp ? ` — ${sp}` : ''}` } },
      h('span.fnt-cell-art', c), h('span.fnt-cell-l', h('span.mono', String(code)), h('span.fnt-cell-ch', label)));
    }));
  }
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('.fnt-cell'); if (!b) return;
    const code = Number(b.dataset.code); selCode = code;
    grid.querySelectorAll('.fnt-cell[aria-pressed="true"]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
    b.setAttribute('aria-pressed', 'true');
    showGlyph(code);
    if (font.byCode[code]) {
      const ch = codeToChar(code);
      if (/[a-z]/.test(ch) || special.has(code)) { caseMode = 'none'; caseSeg.set('none'); }
      input.value += ch; ctx.settings.set(K('text'), input.value); renderTester();
    }
  });

  // ---------------------------------------------------------------- inspector
  function showGlyph(code) {
    const g = font.byCode[code], ch = codeToChar(code), sp = special.get(code);
    fontInspector(g ? [{ title: `Glyph ${code}`, body: h('div.fnt-insp-g', { style: { background: backdropCss(bg) } }, (() => { const c = glyphCanvas(g); const z = Math.max(1, Math.floor(200 / Math.max(g.width, g.height * 1.3))); c.style.width = `${g.width * z}px`; c.style.height = `${g.height * z}px`; return c; })()), rows: [
      { label: 'Code', value: `${code} · 0x${code.toString(16).toUpperCase().padStart(2, '0')}`, mono: true },
      { label: 'CP850', value: `${ch} (U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`, mono: true },
      { label: 'Size', value: `${g.width} × ${g.height}`, mono: true },
      { label: 'Hot spot', value: `${g.hotX}, ${g.hotY}`, mono: true },
      sp ? { label: 'Pictogram', value: sp, tone: 'accent' } : null,
    ].filter(Boolean) }] : [{ title: `Code ${code}`, rows: [{ label: 'CP850', value: ch, mono: true }, { label: 'Glyph', value: 'none — advances by the space width', tone: 'muted' }] }]);
  }
  function fontInspector(extra = []) {
    ctx.setInspector([{ title: 'Font', rows: [
      { label: 'Space width', value: `${font.spaceWidth} px`, mono: true },
      { label: 'Line height', value: `${font.lineHeight} px`, mono: true },
      { label: 'Glyphs', value: formatInt(font.glyphs.length), mono: true },
      { label: 'Charset', value: 'DOS code page 850' },
      { label: 'Colour values', value: font.colourValues.join(', '), mono: true },
      { label: 'Used by', value: USED_BY[name] || '—', tone: name === 'INFO' ? 'warn' : undefined },
      { label: 'Findings', value: h('a.link', { href: ctx.docs.route('findings/fonts.md') }, 'docs/findings/fonts.md') },
    ] }, ...extra]);
  }

  // ---------------------------------------------------------------- mount
  const root = h('div.fnt', toolbar, h('div.fnt-main', tester, h('div.fnt-row', metrics), glyphs));
  container.append(root);
  paintColours();
  const offRs = ctx.ui.onResize(out, () => renderTester());
  ctx.onDispose(offRs);
  await fillTextPresets();
  if (ctx.disposed) return;
  renderTester(); renderGrid(); fontInspector();
  ctx.setActions([expBtn.cloneNode(true)].map((b) => { b.addEventListener('click', (e) => { const c = lastRender(); if (c) exportCanvas(e.shiftKey ? scaled(c, zoom) : c, `${name}_text`); }); return b; }));
  ctx.keys({ 'mod+e': { fn: () => { const c = lastRender(); if (c) exportCanvas(c, `${name}_text`); }, desc: 'Export rendered text PNG' } });
  return () => { clearTimeout(gridT); zoomSeg.el.remove(); };
}

/** SPECIAL_GLYPHS entries ({ code | 'a-b': text }) -> Map(code -> text) */
function specialMap(obj) {
  const m = new Map();
  for (const [k, v] of Object.entries(obj)) {
    const r = /^(\d+)-(\d+)$/.exec(k);
    if (r) for (let c = +r[1]; c <= +r[2]; c++) m.set(c, v); else m.set(Number(k), v);
  }
  return m;
}
