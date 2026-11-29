#!/usr/bin/env node
// Full-app smoke test: boots the workbench headless against the real CD image and opens everything.
//
//   npm run smoke                      dev server (vite) on a fixed port, full run
//   npm run smoke -- --preview         `vite build` + `vite preview` instead of the dev server
//   npm run smoke -- --only=SPRITES    only assets whose id matches the RegExp
//   npm run smoke -- --shots           also take the representative screenshots (extracted/smoke-shots/)
//   npm run smoke -- --no-assets       skip the per-asset pass (boot, pages, media, shots only)
//   npm run smoke -- --src=folder      read the game from the folder game/NITRO/ instead of the CD image
//                                      (no CD audio there: the soundtrack checks are skipped)
//
// Report: extracted/smoke-report.json (gitignored). Exit code 1 when anything failed.
// The server is started in-process with the browser-opening behaviour suppressed and stopped at the end.
import { chromium } from 'playwright-core';
import { createServer, build, preview } from 'vite';
import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = join(ROOT, 'extracted');
const SHOTS = join(OUT, 'smoke-shots');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
const PORT = Number(args.port || (args.preview ? 5198 : 5197));
const SLOW_MS = 1500;
const ONLY = args.only ? new RegExp(args.only, 'i') : null;
const FOLDER = args.src === 'folder'; // the folder must then be the only thing read: any request to the image is a problem
process.env.NO_OPEN = '1';

const log = (...a) => console.log(...a);
const t0 = Date.now();
const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

// ------------------------------------------------------------------ server
async function startServer() {
  if (args.preview) {
    log('building…');
    await build({ root: ROOT, logLevel: 'warn' });
    const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true, open: false }, logLevel: 'warn' });
    return { url: `http://localhost:${PORT}/`, close: () => new Promise((r) => srv.httpServer.close(r)) };
  }
  const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, open: false }, logLevel: 'warn' });
  await srv.listen();
  return { url: `http://localhost:${PORT}/`, close: () => srv.close() };
}

function findChromium() {
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const cands = [];
  if (existsSync(cache)) {
    for (const d of readdirSync(cache).sort().reverse()) {
      if (d.startsWith('chromium_headless_shell-')) cands.push(join(cache, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell'), join(cache, d, 'chrome-mac/headless_shell'));
      if (d.startsWith('chromium-')) cands.push(join(cache, d, 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium'), join(cache, d, 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'));
    }
  }
  cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  return cands.find((p) => existsSync(p));
}

// ------------------------------------------------------------------ main
const report = {
  startedAt: new Date().toISOString(), mode: args.preview ? 'preview' : 'dev',
  boot: {}, pages: [], assets: [], tabs: [], items: [], media: {}, network: {}, memory: {}, shots: [], problems: [],
};
const problem = (kind, where, detail) => { report.problems.push({ kind, where, detail }); };

const server = await startServer();
let browser;
try {
  const executablePath = findChromium();
  browser = await chromium.launch({ headless: true, executablePath, args: ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  // ---------------- instrumentation
  let where = 'boot';
  const net = { bin: [], binNon206: [], nitroDir: [], failed: [], http4xx: [], requests: 0, jsBytes: 0, jsFiles: 0 };
  page.on('console', (m) => {
    const type = m.type();
    if (type !== 'error' && type !== 'warning') return;
    const text = m.text();
    if (/Download the React DevTools|\[vite\]/.test(text)) return;
    problem(type === 'error' ? 'console-error' : 'console-warning', where, text.slice(0, 400));
  });
  let loads = 0;
  page.on('load', () => { if (++loads > 1) problem('page-reload', where, 'the page reloaded (lost app state)'); });
  page.on('pageerror', (e) => problem('uncaught', where, `${e.message}\n${(e.stack || '').split('\n').slice(0, 4).join('\n')}`));
  page.on('request', (r) => {
    net.requests++;
    const u = new URL(r.url());
    if (!FOLDER && u.pathname.startsWith('/game/NITRO/')) { net.nitroDir.push(u.pathname); problem('forbidden-request', where, u.pathname); }
    if (FOLDER && u.pathname.startsWith('/game/CD/')) { net.nitroDir.push(u.pathname); problem('forbidden-request', where, u.pathname); }
  });
  page.on('response', async (r) => {
    const u = new URL(r.url());
    if (u.pathname === '/game/CD/NITRO.bin') {
      const range = r.request().headers().range || '';
      const m = /bytes=(\d+)-(\d+)/.exec(range);
      net.bin.push({ status: r.status(), method: r.request().method(), bytes: m ? Number(m[2]) - Number(m[1]) + 1 : null, where, t: Date.now() });
      if (r.status() !== 206) { net.binNon206.push({ status: r.status(), method: r.request().method(), range, where }); problem('bin-non-206', where, `${r.request().method()} ${r.status()} ${range}`); }
    } else if (r.status() >= 400) { net.http4xx.push({ url: u.pathname, status: r.status(), where }); problem('http-error', where, `${r.status()} ${u.pathname}`); }
    if (/\.(m?js|css)(\?|$)/.test(u.pathname) || r.request().resourceType() === 'script') {
      net.jsFiles++;
      try { const len = Number(r.headers()['content-length']) || (await r.body()).length; net.jsBytes += len; } catch { /* */ }
    }
  });
  page.on('requestfailed', (r) => {
    const f = r.failure()?.errorText || '';
    if (/ERR_ABORTED/.test(f)) return; // cancelled reads (navigation away, AbortSignal) are expected
    net.failed.push({ url: r.url(), f, where }); problem('request-failed', where, `${f} ${r.url()}`);
  });

  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const u = await cdp.send('Runtime.getHeapUsage');
    const caches = await page.evaluate(() => window.nitro?.disc.cacheStats?.() || {}).catch(() => ({}));
    const mb = (x) => Math.round((x || 0) / 1048576);
    return { jsHeapMB: mb(u.usedSize), arrayBuffersMB: mb(u.backingStorageSize), embedderMB: mb(u.embedderHeapUsedSize), fileCacheMB: mb(caches.fileBytes), assetCacheMB: mb(caches.assetBytes) };
  };

  // ---------------- boot
  const bootT = Date.now();
  await page.goto(server.url + (FOLDER ? '?src=folder' : ''), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app .rail', { timeout: 30000 });
  const shellMs = Date.now() - bootT;
  await page.waitForSelector('.overview .catgrid', { timeout: 30000 });
  const interactiveMs = Date.now() - bootT;
  const binAtInteractive = net.bin.length, bytesAtInteractive = net.bin.reduce((s, x) => s + (x.bytes || 0), 0);
  await page.waitForTimeout(2500); // let overview thumbnails settle
  report.boot = {
    shellMs, interactiveMs, binRequestsBeforeInteractive: binAtInteractive, binBytesBeforeInteractive: bytesAtInteractive,
    jsFilesAtBoot: net.jsFiles, jsBytesAtBoot: net.jsBytes,
    binRequestsAfterOverviewThumbs: net.bin.length, binBytesAfterOverviewThumbs: net.bin.reduce((s, x) => s + (x.bytes || 0), 0),
  };
  report.memory.afterBootMB = await heap();
  log(`[${elapsed()}] booted: shell ${shellMs} ms, interactive ${interactiveMs} ms, ${binAtInteractive} range reads (${(bytesAtInteractive / 1024).toFixed(0)} KiB) before interactive`);

  const catalogue = await page.evaluate(() => {
    const n = window.nitro;
    return {
      assets: n.disc.assets.map((a) => ({ id: a.id, source: a.source, ext: a.ext, category: a.category, tabs: n.registry.viewersFor(a).map((x) => x.viewer.id) })),
      categories: n.ctx.categories.map((c) => ({ id: c.id, special: !!c.special, collection: !!n.registry.collectionFor(c.id), files: n.disc.byCategory(c.id).length })),
    };
  });
  report.catalogue = { assets: catalogue.assets.length, iso: catalogue.assets.filter((a) => a.source === 'iso').length, cdda: catalogue.assets.filter((a) => a.source === 'cdda').length, docs: catalogue.assets.filter((a) => a.source === 'doc').length };

  // navigate synchronously through the app router and wait for the view to settle
  async function go(hash) { await page.evaluate((h) => window.nitro.router.navigate(h, { replace: true }), hash); }
  async function waitViewer(timeout = 20000) {
    const t = Date.now();
    try {
      await page.waitForFunction(() => {
        const host = document.querySelector('.viewer-host');
        return !!host && (!host.querySelector('.viewer-loading') || !!host.querySelector('.state-error'));
      }, null, { timeout, polling: 30 });
    } catch { return { ms: Date.now() - t, timeout: true }; }
    const ms = Date.now() - t;
    const err = await page.evaluate(() => document.querySelector('.viewer-host .state-error .state-body')?.textContent || null);
    return { ms, error: err };
  }
  async function pageErrorState() { return page.evaluate(() => document.querySelector('.page .state-error .state-body')?.textContent || null); }

  // ---------------- category pages
  const hashes = ['#/', '#/tree/', '#/tree/SPRITES'];
  for (const c of catalogue.categories) {
    if (c.id === 'overview' || c.id === 'files') continue;
    hashes.push(`#/c/${c.id}`);
    if (c.collection && c.files) hashes.push(`#/c/${c.id}?view=files`);
  }
  for (const hsh of hashes) {
    where = `page ${hsh}`;
    const t = Date.now();
    await go(hsh);
    await page.waitForTimeout(1200);
    const err = await pageErrorState();
    const info = await page.evaluate(() => ({ cards: document.querySelectorAll('.page a[href], .vgrid-item').length, segFiles: [...document.querySelectorAll('.page-head .seg button, .page-head [role=radio]')].map((b) => b.textContent) }));
    report.pages.push({ hash: hsh, ms: Date.now() - t, error: err, ...info });
    if (err) problem('page-error', where, err);
    if (info.cards === 0 && !(FOLDER && hsh === '#/c/extras')) problem('page-empty', where, 'no cards / links rendered'); // the extras are CD-only
  }
  log(`[${elapsed()}] ${report.pages.length} pages visited`);

  // ---------------- every asset in its default viewer
  const assets = catalogue.assets.filter((a) => !ONLY || ONLY.test(a.id));
  let n = 0;
  if (!args['no-assets']) {
    for (const a of assets) {
      where = `asset ${a.id}`;
      await go(`#/f/${a.id.split('/').map(encodeURIComponent).join('/')}`);
      const r = await waitViewer();
      await page.waitForTimeout(60);
      const rec = { id: a.id, tab: a.tabs.find((x) => x !== 'hex') || a.tabs[0] || 'raw', ms: r.ms };
      if (r.timeout) { rec.timeout = true; problem('timeout', where, `default viewer did not finish in 20 s`); }
      if (r.error) { rec.error = r.error; problem('viewer-error', where, r.error); }
      if (r.ms > SLOW_MS && !r.timeout) { rec.slow = true; problem('slow-render', where, `${r.ms} ms`); }
      report.assets.push(rec);
      if (++n === 200) report.memory.after200AssetsMB = await heap();
      if (n % 100 === 0) log(`[${elapsed()}] ${n}/${assets.length} assets`);
    }
    log(`[${elapsed()}] ${n} assets opened`);

    // ---------------- every tab (incl. Raw) for a sample of each viewer combination
    const bySig = new Map();
    for (const a of assets) { const sig = `${a.source}:${a.ext}:${a.tabs.join(',')}`; if (!bySig.has(sig)) bySig.set(sig, []); bySig.get(sig).push(a); }
    for (const [sig, list] of bySig) {
      for (const a of [list[0], list.length > 2 ? list[list.length - 1] : null].filter(Boolean)) {
        await go(`#/f/${a.id.split('/').map(encodeURIComponent).join('/')}`);
        await waitViewer();
        const tabs = await page.evaluate(() => [...document.querySelectorAll('.detail-tabs .tab')].map((t) => ({ id: t.dataset.id, label: t.textContent.trim() })));
        for (const t of tabs) {
          where = `tab ${a.id} ?tab=${t.id}`;
          await go(`#/f/${a.id.split('/').map(encodeURIComponent).join('/')}?tab=${t.id}`);
          const r = await waitViewer();
          await page.waitForTimeout(80);
          const rec = { id: a.id, sig, tab: t.id, label: t.label, ms: r.ms };
          if (r.timeout) { rec.timeout = true; problem('timeout', where, 'tab did not finish in 20 s'); }
          if (r.error) { rec.error = r.error; problem('viewer-error', where, r.error); }
          if (r.ms > SLOW_MS && !r.timeout) { rec.slow = true; problem('slow-render', where, `${r.ms} ms`); }
          report.tabs.push(rec);
        }
      }
    }
    // Raw deep link with an offset (A9)
    where = 'raw offset deep link';
    await go('#/f/PICTURES/TITLE.LB_?tab=raw&offset=48&length=768');
    await waitViewer();
    await page.waitForTimeout(300);
    const rawSel = await page.evaluate(() => document.querySelector('.hex-status')?.textContent || '');
    report.rawDeepLink = rawSel;
    if (!/0x30|48/.test(rawSel)) problem('raw-offset', where, `status bar: ${rawSel}`);
    log(`[${elapsed()}] ${report.tabs.length} tabs checked`);

    // ---------------- collection items
    const items = await page.evaluate(async () => {
      const n = window.nitro, out = [];
      for (const c of n.registry.collections) {
        if (!c.renderItem) continue;
        try { for (const it of await c.items(n.ctx)) out.push({ cat: c.category, key: it.key, tabs: (c.itemTabs || [{ id: 'view' }]).map((t) => t.id) }); } catch (e) { out.push({ cat: c.category, error: String(e) }); }
      }
      return out;
    });
    for (const it of items) {
      if (it.error) { problem('items-error', it.cat, it.error); continue; }
      if (it.cat === 'pictures') continue; // item pages redirect to the asset page (covered above)
      for (const tab of it.tabs) {
        where = `item ${it.cat}/${it.key}?tab=${tab}`;
        await go(`#/c/${it.cat}/${encodeURIComponent(it.key)}${tab !== it.tabs[0] ? `?tab=${tab}` : ''}`);
        const r = await waitViewer();
        await page.waitForTimeout(80);
        const rec = { cat: it.cat, key: it.key, tab, ms: r.ms };
        if (r.timeout) { rec.timeout = true; problem('timeout', where, 'item did not finish in 20 s'); }
        if (r.error) { rec.error = r.error; problem('viewer-error', where, r.error); }
        if (r.ms > SLOW_MS && !r.timeout) { rec.slow = true; problem('slow-render', where, `${r.ms} ms`); }
        report.items.push(rec);
      }
    }
    log(`[${elapsed()}] ${report.items.length} collection item views`);
  }

  // ---------------- back navigation returns to the originating card (A3)
  {
    where = 'back-navigation';
    await go('#/c/pictures');
    await page.waitForTimeout(800);
    await go('#/f/PICTURES/SHOP.LB_?in=pictures');
    await waitViewer();
    const back = await page.evaluate(() => document.querySelector('.detail-head a.back')?.getAttribute('href'));
    report.backHref = back;
    if (!back || !/^#\/c\/pictures\?focus=PICTURES/.test(back) || /view=files/.test(back)) problem('back-link', where, `pictures back link = ${back}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(900);
    const after = await page.evaluate(() => ({ hash: location.hash, active: document.activeElement?.getAttribute?.('href') || document.activeElement?.dataset?.id || null }));
    report.escapeBack = after;
    if (!/^#\/c\/pictures/.test(after.hash)) problem('escape-back', where, `Escape went to ${after.hash}`);
    if (!/SHOP/.test(after.active || '')) problem('escape-focus', where, `focused element after back: ${after.active}`);
  }

  // ---------------- ⌘K search
  {
    where = 'search';
    await go('#/');
    await page.waitForTimeout(300);
    await page.keyboard.press('Meta+k');
    await page.waitForSelector('.cmdk .pal-input', { timeout: 3000 }).catch(() => problem('search', where, 'palette did not open'));
    await page.keyboard.type('track05', { delay: 20 });
    await page.waitForTimeout(250);
    const results = await page.evaluate(() => [...document.querySelectorAll('.cmdk .pal-row')].slice(0, 5).map((e) => e.textContent.trim().slice(0, 60)));
    await page.keyboard.press('Enter');
    await page.waitForTimeout(600);
    const hash = await page.evaluate(() => location.hash);
    report.media.search = { results, landedOn: hash };
    if (!/TRACK05|tracks\/05/i.test(hash)) problem('search', where, `Enter on "track05" went to ${hash}`);
  }

  // ---------------- CD music: play, seek, next
  if (FOLDER) {
    // no CD audio in a folder: the player must be hidden and the music keys harmless
    where = 'music';
    await go('#/');
    await page.keyboard.press('m'); await page.keyboard.press('.');
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => ({ hidden: document.querySelector('.player')?.hidden, tracks: window.nitro.audio.music.tracks.length, playing: window.nitro.audio.music.state.get().playing }));
    report.media.music = m;
    if (!m.hidden || m.tracks || m.playing) problem('music', where, `folder mode should have no CD player: ${JSON.stringify(m)}`);
  } else {
    where = 'music';
    const before = net.bin.length;
    await go('#/');
    await page.click('.pl-play');
    await page.waitForTimeout(2500);
    const s1 = await page.evaluate(() => ({ ctx: window.nitro.audio.context().currentTime, state: window.nitro.audio.context().state, ...window.nitro.audio.music.state.get(), track: window.nitro.audio.music.state.get().track?.number }));
    await page.waitForTimeout(1500);
    const s2 = await page.evaluate(() => ({ ctx: window.nitro.audio.context().currentTime, position: window.nitro.audio.music.position(), playing: window.nitro.audio.music.state.get().playing }));
    await page.evaluate(() => window.nitro.audio.music.seek(95));
    await page.waitForTimeout(1500);
    const s3 = await page.evaluate(() => ({ position: window.nitro.audio.music.position(), playing: window.nitro.audio.music.state.get().playing }));
    await page.click('.player-host button[aria-label="Next track"]').catch(() => page.evaluate(() => window.nitro.audio.music.step(1)));
    await page.waitForTimeout(1500);
    const s4 = await page.evaluate(() => ({ position: window.nitro.audio.music.position(), track: window.nitro.audio.music.state.get().track?.number, playing: window.nitro.audio.music.state.get().playing, error: window.nitro.audio.music.state.get().error }));
    await page.evaluate(() => window.nitro.audio.music.pause());
    const reqs = net.bin.slice(before);
    report.media.music = { s1: { ctx: s1.ctx, state: s1.state, track: s1.track, position: s1.position, playing: s1.playing }, s2, s3, s4, binRequests: reqs.length, non206: reqs.filter((x) => x.status !== 206).length, bytes: reqs.reduce((s, x) => s + (x.bytes || 0), 0) };
    if (!(s2.ctx > s1.ctx + 1)) problem('music', where, `AudioContext time did not advance (${s1.ctx} → ${s2.ctx})`);
    if (!(s2.position > 0.5) || !s2.playing) problem('music', where, `not playing: position ${s2.position}`);
    if (!(s3.position >= 95 && s3.position < 99)) problem('music', where, `seek to 95 s → ${s3.position}`);
    if (s4.track !== s1.track + 1 || !s4.playing) problem('music', where, `next: track ${s1.track} → ${s4.track}, playing ${s4.playing}`);
  }

  // ---------------- SFX, animation, MIDI
  {
    where = 'sfx';
    await go('#/f/SFX/ENGINE1.RAW');
    await waitViewer();
    await page.keyboard.press('Space');
    await page.waitForTimeout(700);
    const sfx = await page.evaluate(() => ({ state: window.nitro.audio.context().state, t: window.nitro.audio.context().currentTime }));
    report.media.sfx = sfx;
    if (sfx.state !== 'running') problem('sfx', where, `AudioContext ${sfx.state}`);

    where = 'soundboard';
    await go('#/c/sounds');
    await page.waitForTimeout(1200);
    const sb = await page.evaluate(() => { const c = document.querySelector('.sb-card, [class*="sb-"][tabindex]'); if (c) c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return !!c; });
    await page.waitForTimeout(500);
    report.media.soundboard = { clicked: sb };

    where = 'animation';
    await go('#/f/ANIMS/PITCREW4.AN_');
    await waitViewer();
    await page.waitForTimeout(300);
    const perfOf = () => page.evaluate(() => { const el = [...document.querySelectorAll('.viewer-host *')].find((e) => e.animPerf); return el ? { blits: el.animPerf.blits, late: el.animPerf.late, maxBlitMs: el.animPerf.maxBlitMs } : null; });
    const a1 = await perfOf();            // autoplays on open
    await page.waitForTimeout(1200);
    const a2 = await perfOf();
    await page.keyboard.press('Space');  // pause
    await page.waitForTimeout(150);
    const a3 = await perfOf();
    await page.waitForTimeout(600);
    const a4 = await perfOf();
    report.media.animation = { a1, a2, a3, a4 };
    if (!a1 || !a2 || a2.blits - a1.blits < 5) problem('animation', where, `animation did not play: ${JSON.stringify({ a1, a2 })}`);
    if (a3 && a4 && a4.blits !== a3.blits) problem('animation', where, `Space did not pause: ${JSON.stringify({ a3, a4 })}`);

    where = 'midi';
    await go('#/f/TEST.HMP');
    const mr = await waitViewer(30000);
    const m1 = await page.evaluate(() => window.nitro.audio.context().currentTime);
    await page.keyboard.press('Space');
    await page.waitForTimeout(1500);
    const m2 = await page.evaluate(() => ({ t: window.nitro.audio.context().currentTime, text: document.querySelector('.viewer-host')?.innerText.slice(0, 200) }));
    report.media.midi = { renderMs: mr.ms, ctxBefore: m1, ctxAfter: m2.t };
    if (mr.error || mr.timeout) problem('midi', where, mr.error || 'timeout');
    await page.keyboard.press('Space');
  }

  report.memory.endMB = await heap();
  const bin = net.bin;
  report.network = {
    binRequests: bin.length, binNon206: net.binNon206.length, binBytes: bin.reduce((s, x) => s + (x.bytes || 0), 0),
    nitroDirRequests: net.nitroDir.length, failed: net.failed.length, httpErrors: net.http4xx.length, totalRequests: net.requests,
  };
  if (net.nitroDir.length) problem('forbidden-request', 'summary', `${net.nitroDir.length} requests to ${FOLDER ? '/game/CD/' : '/game/NITRO/'}`);

  // ---------------- screenshots
  if (args.shots) {
    mkdirSync(SHOTS, { recursive: true });
    const shot = async (name, hash, { theme = 'dark', width = 1440, height = 900, wait = 1800, before } = {}) => {
      where = `shot ${name}`;
      await page.setViewportSize({ width, height });
      await page.evaluate((t) => { localStorage.setItem('nitro-viewer:theme', JSON.stringify(t)); document.documentElement.dataset.theme = t; }, theme);
      await go(hash);
      if (hash.startsWith('#/f/') || /#\/c\/[^/?]+\//.test(hash)) await waitViewer();
      if (before) await before();
      await page.waitForTimeout(wait);
      const file = join(SHOTS, `${name}.png`);
      await page.screenshot({ path: file });
      report.shots.push(file);
    };
    await shot('01-overview', '#/', { wait: 3000 });
    for (const c of catalogue.categories) if (!['overview', 'files'].includes(c.id)) await shot(`02-cat-${c.id}`, `#/c/${c.id}`, { wait: 2500 });
    await shot('03-files-tree', '#/tree/SPRITES');
    await shot('03-tracks-files', '#/c/tracks?view=files', { wait: 2500 });
    await shot('10-track-item', '#/c/tracks/05', { wait: 2500 });
    await shot('11-picture', '#/f/PICTURES/TITLE.LB_');
    await shot('12-picture-iff', '#/f/PICTURES/SHOP.LB_?tab=picture-iff');
    await shot('13-sprite-turntable', '#/f/SPRITES/CARDD.SP_?m=turntable', { wait: 2500 });
    await shot('14-sprite-sheet', '#/f/SPRITES/CROWD05.SP_');
    await shot('15-font', '#/f/FONTS/SHOP.FN_');
    await shot('16-collision', '#/f/CAR2CAR.DA_');
    await shot('17-animation', '#/f/ANIMS/PITCREW4.AN_');
    await shot('18-sfx', '#/f/SFX/ENGINE1.RAW');
    await shot('19-song', '#/f/TEST.HMP', { wait: 2500 });
    await shot('20-bank', '#/f/MELODIC.BNK');
    if (!FOLDER) await shot('21-cdtrack', '#/f/@audio/05', { wait: 3500 });
    await shot('22-path', '#/f/PATHS/P_05_00.BI_');
    await shot('23-trackdata', '#/f/DATA/TRACK05.DA_');
    await shot('24-grd', '#/f/MOTION/DEFAULT.GRD');
    await shot('25-text', '#/f/README.TXT');
    await shot('26-findings', '#/f/@docs/findings/sprites.md');
    await shot('27-raw', '#/f/PICTURES/TITLE.LB_?tab=raw&offset=48&length=768');
    await shot('28-game-flow', '#/c/game/flow', { wait: 2500 });
    await shot('29-game-shop', '#/c/game/shop', { wait: 2500 });
    await shot('30-game-cars', '#/c/game/cars', { wait: 2500 });
    await shot('31-exe-hex', '#/f/NITRO.EXE');
    await shot('32-pdf', '#/f/' + (catalogue.assets.find((a) => a.ext === 'PDF')?.id || 'README.TXT'), { wait: 2500 });
    await shot('40-light-overview', '#/', { theme: 'light', wait: 3000 });
    await shot('41-light-sprites', '#/c/sprites', { theme: 'light', wait: 2500 });
    await shot('42-light-picture', '#/f/PICTURES/MAIN.LB_', { theme: 'light' });
    await shot('43-light-game', '#/c/game', { theme: 'light' });
    await shot('44-light-sfx', '#/f/SFX/PASSBY.RAW', { theme: 'light' });
    await shot('45-shortcuts', '#/f/SPRITES/CARDD.SP_', { before: async () => { await page.mouse.click(5, 5); await page.keyboard.press('?'); } });
    await page.keyboard.press('Escape');
    await shot('50-narrow-overview', '#/', { width: 420, height: 880, wait: 2500 });
    await shot('51-narrow-tracks', '#/c/tracks', { width: 420, height: 880, wait: 2500 });
    await shot('52-narrow-sprite', '#/f/SPRITES/CARDD.SP_', { width: 420, height: 880 });
    await shot('53-narrow-sounds', '#/c/sounds', { width: 420, height: 880 });
    await page.evaluate(() => { localStorage.setItem('nitro-viewer:theme', JSON.stringify('dark')); });
    log(`[${elapsed()}] ${report.shots.length} screenshots in ${SHOTS}`);
  }
} catch (e) {
  problem('harness', 'smoke', String(e?.stack || e));
  console.error(e);
} finally {
  await browser?.close().catch(() => {});
  await server.close().catch(() => {});
}

// ------------------------------------------------------------------ report
const count = (k) => report.problems.filter((p) => p.kind === k).length;
const kinds = [...new Set(report.problems.map((p) => p.kind))];
report.summary = {
  durationSec: Math.round((Date.now() - t0) / 1000),
  assetsOpened: report.assets.length, tabsChecked: report.tabs.length, itemViews: report.items.length, pages: report.pages.length,
  problems: Object.fromEntries(kinds.map((k) => [k, count(k)])),
  slowest: [...report.assets, ...report.tabs, ...report.items].sort((a, b) => b.ms - a.ms).slice(0, 10).map((x) => `${x.id || `${x.cat}/${x.key}`}${x.tab ? `?tab=${x.tab}` : ''} ${x.ms} ms`),
};
report.finishedAt = new Date().toISOString();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'smoke-report.json'), JSON.stringify(report, null, 2));
log(JSON.stringify(report.summary, null, 2));
log(`boot: ${JSON.stringify(report.boot)}`);
log(`network: ${JSON.stringify(report.network)}  memory: ${JSON.stringify(report.memory)}`);
const hard = report.problems.filter((p) => !['slow-render', 'console-warning'].includes(p.kind));
for (const p of hard.slice(0, 40)) log(`  ✗ ${p.kind} @ ${p.where}: ${String(p.detail).split('\n')[0]}`);
log(`report: ${join(OUT, 'smoke-report.json')}`);
process.exit(hard.length ? 1 : 0);
