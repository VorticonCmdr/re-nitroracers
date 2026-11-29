// Overview: disc summary, data breakdown, entry points, README facts, soundtrack, findings.
import { h, svg, formatBytes, formatInt, formatTime } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { CATEGORIES } from '../categories.js';
import { DOCS } from '../docs.js';
import { routes } from '../router.js';
import { thumbCanvas } from '../cards.js';

/** Split README.TXT into numbered sections { n, title, body }. */
export function readmeSections(text) {
  if (!text) return [];
  const t = text.replace(/\r/g, '');
  const re = /^-{20,}\n(\d+)\.\s*(.+?)\s*\n-{20,}\n/gm;
  const marks = [...t.matchAll(re)];
  return marks.map((m, i) => ({ n: +m[1], title: m[2].trim(), body: t.slice(m.index + m[0].length, marks[i + 1]?.index ?? t.length).trim() }));
}

function discMap(disc, app) {
  // Concentric rings in true CD geometry: a sector's radius grows with sqrt(LBA) (constant linear velocity).
  const size = 260, c = size / 2, r0 = 46, r1 = 124;
  const total = disc.size / 2352;
  const rad = (lba) => Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * (lba / total));
  const tip = h('div.discmap-tip');
  const rings = disc.tracks.map((t) => {
    const a = rad(t.startLba), b = rad(t.startLba + t.lengthSectors);
    const audio = t.isAudio;
    const ring = svg('circle', {
      cx: c, cy: c, r: ((a + b) / 2).toFixed(2), fill: 'none', 'stroke-width': Math.max(0.6, b - a - 0.9).toFixed(2),
      class: `ring ${audio ? 'ring-audio' : 'ring-data'}`, 'data-n': t.number, tabindex: audio ? '0' : null, role: audio ? 'button' : null,
      'aria-label': audio ? `Play track ${t.number}` : 'Data track',
    });
    return ring;
  });
  const el = h('div.discmap',
    svg('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': 'Disc layout: data track inside, 16 audio tracks outside' },
      svg('circle', { cx: c, cy: c, r: r1 + 4, class: 'disc-edge' }),
      ...rings,
      svg('circle', { cx: c, cy: c, r: r0 - 2, class: 'disc-hub' }),
      svg('circle', { cx: c, cy: c, r: 12, class: 'disc-hole' })),
    tip);
  const show = (n, ev) => {
    const t = disc.tracks.find((x) => x.number === n);
    const at = disc.audioTracks.find((x) => x.number === n);
    tip.replaceChildren(h('b', t.isAudio ? `${String(n).padStart(2, '0')} · ${at?.title || 'Audio'}` : 'Track 01 · ISO 9660 data'),
      h('span', `${t.startMSF} · ${t.lengthMSF} · LBA ${t.startLba}`));
    tip.classList.add('show');
    const r = el.getBoundingClientRect();
    tip.style.transform = `translate(${Math.min(r.width - 180, ev.clientX - r.left + 12)}px, ${ev.clientY - r.top + 12}px)`;
  };
  el.addEventListener('pointermove', (e) => { const n = Number(e.target.getAttribute?.('data-n')); if (n) show(n, e); else tip.classList.remove('show'); });
  el.addEventListener('pointerleave', () => tip.classList.remove('show'));
  const activate = (e) => { const n = Number(e.target.getAttribute?.('data-n')); if (n && n > 1) app.audio.music.play(n); };
  el.addEventListener('click', activate);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(e); } });
  return el;
}

export function renderOverview(page, app) {
  const { disc, ctx } = app;
  app.setCrumbs([{ label: 'Overview' }]);
  const isCd = disc.kind === 'cd';
  const iso = disc.assets.filter((a) => a.source === 'iso');
  const dataBytes = iso.reduce((s, a) => s + a.size, 0);
  const audioSec = disc.audioTracks.reduce((s, t) => s + (t.durationSec || 0), 0);
  const sections = readmeSections(disc.readme);
  const sec = (n) => sections.find((s) => s.n === n);
  const created = /^(\d{4})(\d\d)(\d\d)/.exec(disc.volume.created || '');

  // breakdown by category (bytes on disc)
  const byCat = new Map();
  for (const a of iso) { const k = a.category === 'other' ? 'system' : a.category; const e = byCat.get(k) || { bytes: 0, n: 0 }; e.bytes += a.size; e.n++; byCat.set(k, e); }
  const catTitle = (id) => (id === 'system' ? 'Program & drivers' : CATEGORIES.find((c) => c.id === id)?.title || id);
  const rows = [...byCat.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
  const maxBytes = rows[0]?.[1].bytes || 1;

  const controls = sec(2)?.body.match(/Default Game Controls:\s*\n([\s\S]*?)\n\s*\n/)?.[1]
    .split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = /^<\s*(.+?)\s*>\s*(?:key\s*)?(.*)$/.exec(l); return m ? [m[1], m[2].replace(/^(turns|uses|is|pauses|will)\s/, (x) => x).replace(/\.$/, '')] : null; }).filter(Boolean) || [];
  const reqs = sec(1)?.body.match(/requirements:\s*\n([\s\S]*?)\n\s*\n/)?.[1].split('\n').map((l) => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean) || [];
  const credits = sec(5)?.body.split('\n').map((l) => l.trimEnd()) || [];
  const creditPairs = [];
  for (let i = 0; i < credits.length; i++) {
    const line = credits[i].trim();
    if (line && line === line.toUpperCase() && /[A-Z]/.test(line) && credits[i + 1]?.trim()) {
      const names = [];
      let j = i + 1;
      while (j < credits.length && credits[j].trim() && credits[j].trim() !== credits[j].trim().toUpperCase()) names.push(credits[j++].trim());
      if (names.length) { creditPairs.push([line, names.join(', ')]); i = j - 1; }
    }
  }

  function heroVisual() {
    const wrap = h('div.hero-visual', disc.tracks.length ? discMap(disc, app) : null); // no disc layout for a folder
    // If a plug-in can render the title screen, it becomes the hero art (the disc peeks out behind it).
    const title = disc.get('PICTURES/TITLE.LB_');
    const t = title && app.registry.thumbnail(title, ctx, { priority: -1 });
    t?.then((bmp) => {
      if (!bmp || !wrap.isConnected) return;
      const c = thumbCanvas(bmp, { pixelated: false });
      wrap.classList.add('with-art');
      wrap.prepend(h('a.hero-art', { href: routes.asset(title), attrs: { 'data-tip': `PICTURES/TITLE.LB_ — decoded from the ${disc.kind === 'cd' ? 'CD' : 'folder'}` } }, c));
    });
    return wrap;
  }

  const statTile = (label, value, sub) => h('div.stat', h('div.stat-label', label), h('div.stat-value', value), sub ? h('div.stat-sub', sub) : null);

  const hero = h('section.hero',
    h('div.hero-text',
      h('div.eyebrow', 'CD-ROM · 1997 · MS-DOS / Windows 95'),
      h('h1.hero-title', h('span', 'Nitro'), h('span', 'Racers')),
      h('p.hero-lede', 'A top-down arcade racer by Torc Interactive: 30 tracks drawn as 640×480 DeluxePaint screens, rotated car sprites, a pit-crew shop, and a 45-minute CD-audio soundtrack. Everything here is decoded live from your ' + (isCd ? 'CD image.' : 'game folder.')),
      h('div.hero-actions',
        h('a.btn.btn-accent.btn-md', { href: routes.category('tracks') }, icon('track', 16), h('span', 'Browse tracks')),
        disc.audioTracks.length ? h('button.btn.btn-subtle.btn-md', { type: 'button', on: { click: () => app.audio.music.play(disc.audioTracks[0]?.number) } }, icon('play', 14), h('span', 'Play soundtrack')) : null,
        h('a.btn.btn-ghost.btn-md', { href: routes.asset('README.TXT') }, icon('text', 16), h('span', 'README')))),
    heroVisual());

  const stats = isCd ? h('section.stats',
    statTile('Volume', disc.volume.id || '—', `${disc.volume.system}${disc.volume.xa ? ' · XA' : ''}`),
    statTile('Image', formatBytes(disc.size), `${formatInt(disc.size / (disc.dataTrack?.sectorSize || 2352))} ${disc.dataTrack?.sectorSize === 2048 ? '' : 'raw '}sectors`),
    statTile('Data track', formatBytes(dataBytes), `${formatInt(iso.length)} files · ${disc.dirs.length} folders`),
    statTile('Soundtrack', formatTime(audioSec), `${disc.audioTracks.length} CD-DA tracks`),
    statTile('Mastered', created ? `${created[1]}-${created[2]}-${created[3]}` : '—', disc.volume.publisher || disc.volume.application || 'ISO 9660'))
    : h('section.stats',
      statTile('Source', disc.label, disc.local ? 'folder chosen in the browser' : `folder at ${disc.dirUrl}`),
      statTile('Game files', formatBytes(dataBytes), `${formatInt(iso.length)} files · ${disc.dirs.length} folders`),
      statTile('Soundtrack', '—', 'CD audio: needs the CD image'));

  const breakdown = h('section.panel',
    h('div.panel-head', h('h2', isCd ? 'What’s on the data track' : 'What’s in the folder'), h('span.dim', isCd ? 'bytes on disc, by category' : 'bytes, by category')),
    h('div.bars', { role: 'table', 'aria-label': 'Size by category' }, rows.map(([id, e]) => {
      const href = id === 'system' ? routes.files('') : routes.category(id);
      return h('a.bar-row', { href, role: 'row', attrs: { 'data-tip': `${catTitle(id)}: ${formatBytes(e.bytes)} in ${e.n} files (${((e.bytes / dataBytes) * 100).toFixed(1)}%)` } },
        h('span.bar-label', { role: 'cell' }, catTitle(id)),
        h('span.bar-track', { role: 'cell' }, h('span.bar-fill', { style: `width:${Math.max(0.6, (e.bytes / maxBytes) * 100)}%` })),
        h('span.bar-val.mono', { role: 'cell' }, formatBytes(e.bytes)),
        h('span.bar-n.mono.dim', { role: 'cell' }, `${e.n}`));
    })));

  const catCards = h('section.catgrid', CATEGORIES.filter((c) => !['overview'].includes(c.id)).map((c) => {
    const items = c.id === 'files' ? iso : disc.byCategory(c.id);
    const thumbs = h('div.catcard-thumbs');
    const card = h('a.catcard', { href: c.id === 'files' ? routes.files('') : routes.category(c.id) },
      h('div.catcard-top', h('span.catcard-icon', icon(c.icon, 18)), items.length ? h('span.catcard-count.mono', formatInt(items.length)) : null),
      h('div.catcard-title', c.title, c.badge ? h('span.rail-badge', c.badge) : null),
      h('div.catcard-blurb', c.id === 'files' ? 'The disc as a directory tree' : c.blurb || ''),
      thumbs);
    // sample thumbnails, if a plug-in can render them
    const sample = items.filter((a) => a.source === 'iso' && app.registry.hasThumbnail(a)).slice(0, 6);
    sample.forEach((a, i) => {
      app.registry.thumbnail(a, ctx, { priority: 50 + i })?.then((bmp) => { if (bmp && thumbs.children.length < 4) thumbs.append(h('span.catcard-thumb', thumbCanvas(bmp))); });
    });
    return card;
  }));

  const soundtrack = !disc.audioTracks.length ? h('section.panel',
    h('div.panel-head', h('h2', 'Soundtrack'), h('span.dim', 'CD audio')),
    h('p.dim', isCd ? 'This image was opened without a cue sheet, so its audio tracks are not known. Choose the .bin together with its .cue to get the soundtrack.'
      : 'The soundtrack is CD audio, which a folder does not have. Open the CD image (.bin + .cue) to hear it.'))
    : h('section.panel',
    h('div.panel-head', h('h2', 'Soundtrack'), h('span.dim', disc.listing?.credits?.all ? `written by ${disc.listing.credits.all}` : 'CD audio')),
    h('ol.tracklist', disc.audioTracks.map((t) => h('li',
      h('button.tl-play', { type: 'button', 'aria-label': `Play ${t.title}`, on: { click: () => app.audio.music.play(t.number) } }, icon('play', 12)),
      h('span.tl-n.mono', String(t.number).padStart(2, '0')),
      h('a.tl-title', { href: routes.asset(`@audio/${String(t.number).padStart(2, '0')}`) }, t.title || `Track ${t.number}`),
      h('span.tl-dur.mono.dim', formatTime(t.durationSec))))));

  const about = h('section.panel.about',
    h('div.panel-head', h('h2', 'From the README'), h('a.link', { href: routes.asset('README.TXT') }, 'Open README.TXT')),
    h('div.about-grid',
      controls.length ? h('div', h('h3', 'Controls'), h('dl.keys', controls.map(([k, v]) => [h('dt', h('kbd', k)), h('dd', v)]))) : null,
      reqs.length ? h('div', h('h3', 'Minimum system'), h('ul.plain', reqs.map((r) => h('li', r)))) : null,
      creditPairs.length ? h('div', h('h3', 'Credits'), h('dl.credits', creditPairs.slice(0, 12).flatMap(([k, v]) => [h('dt', k.toLowerCase()), h('dd', v)]))) : null));

  const findings = h('section.panel',
    h('div.panel-head', h('h2', 'Findings'), h('span.dim', 'reverse-engineering notes from docs/')),
    h('ul.doclist', DOCS.map((d) => h('li', h('a', { href: routes.asset(`@docs/${d.path}`) }, icon('book', 14), h('span', d.title), h('span.dim.mono', d.path))))));

  page.classList.add('overview');
  page.append(hero, stats, h('div.ov-cols', h('div.ov-main', breakdown, h('h2.section-title', 'Explore'), catCards, about), h('div.ov-side', soundtrack, findings)));
  return null;
}
