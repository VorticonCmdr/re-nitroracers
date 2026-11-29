// Entry point: boot screen -> find or choose the game data (CD image or folder) -> open it -> load viewer plug-ins -> mount the shell.
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/shell.css';
import './styles/viewers.css';
import { h } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { openDisc } from './app/data.js';
import { findSource, sourceFromFiles, droppedFiles, sourceRequest } from './app/source.js';
import { createRouter } from './app/router.js';
import { createSettings } from './app/store.js';
import { createScheduler } from './app/scheduler.js';
import { createKeys } from './app/keys.js';
import { createAudioService } from './app/audio.js';
import { createBaseContext } from './app/context.js';
import { createRegistry } from './viewers/registry.js';
import { mountShell } from './app/shell.js';

const root = document.getElementById('app');
const settings = createSettings();
document.documentElement.dataset.theme = settings.get('theme', 'dark');

function bootScreen() {
  const msg = h('div.boot-msg', 'Opening…');
  const el = h('div.boot', h('div.boot-mark', h('span', 'NITRO'), h('span', 'RACERS')), h('div.boot-bar', h('span')), msg);
  root.replaceChildren(el);
  return (text) => { msg.textContent = text; };
}

/**
 * Shown when no game data was found next to the page, when it could not be opened, or on ?src=pick:
 * choose a folder or a CD image (or drop one). The files are read locally, nothing is uploaded.
 */
function chooserScreen(err) {
  const req = err.request || sourceRequest();
  const asked = err.code === 'pick', absent = err.code === 'missing';
  const title = asked ? 'Choose the game data' : absent ? 'Game data not found' : err.code === 'selection' ? 'That is not the game' : 'Could not open the game data';
  const off = new AbortController();
  const use = async (list) => {
    if (!list.length) return;
    off.abort();
    let found;
    try { found = await sourceFromFiles(list); } catch (e) { chooserScreen(Object.assign(e, { request: req })); return; }
    boot(found);
  };
  const input = (attrs) => h('input', { type: 'file', hidden: true, attrs, on: { change: (e) => { const l = [...e.target.files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f })); e.target.value = ''; use(l); } } });
  const dirInput = input({ webkitdirectory: '', id: 'pick-dir' });
  const imgInput = input({ multiple: '', accept: '.bin,.img,.iso,.cue', id: 'pick-img' });
  const card = h('div.boot-card', { role: asked ? null : 'alert' },
    h('div.boot-card-head', icon('disc', 20), h('h1', title)),
    asked || absent ? null : h('p.boot-problem', err.message),
    h('p', 'This workbench reads everything at runtime from your own copy of Nitro Racers: an image of the CD, or a folder with the game’s files. Choose one here (it is read in your browser, nothing is uploaded) or drop it anywhere on this page:'),
    h('div.boot-pick',
      h('button.btn.btn-accent.btn-md', { type: 'button', on: { click: () => dirInput.click() } }, icon('folderOpen', 16), h('span', 'Choose game folder…')),
      h('button.btn.btn-subtle.btn-md', { type: 'button', on: { click: () => imgInput.click() } }, icon('disc', 16), h('span', 'Choose CD image…')),
      dirInput, imgInput),
    h('p.dim', h('b', 'Folder'), ': the CD’s contents or an installed copy, the folder holding NITRO.EXE, TRACKS, SPRITES… (a parent folder works too). It has no CD audio, so the soundtrack pages need the image. ',
      h('b', 'CD image'), ': the .bin together with its .cue; a .bin or .iso on its own gives the data track without the soundtrack.'),
    h('p', 'Or put the data next to the page, where it is found on its own:'),
    h('pre.boot-tree', 'NitroRacers/\n└─ game/\n   ├─ CD/\n   │  ├─ NITRO.bin   ← raw 2352-byte sectors (≈ 547 MB)\n   │  └─ NITRO.cue\n   └─ NITRO/         ← or the game’s files: NITRO.EXE, TRACKS/, SPRITES/, …'),
    h('p.dim', 'The dev server (', h('code', 'npm run dev'), ' / ', h('code', 'npm run preview'), ') serves these at ', h('code', req.binUrl), ' (with HTTP Range support, so only the bytes you look at are read) and ', h('code', req.dirUrl),
      '. On other servers the image needs HTTP Range support; a folder cannot be listed over plain HTTP, so choose it above instead.'),
    asked ? null : h('details', h('summary', 'Technical details'), h('pre', `${err.message}\n${err.cdError ? `CD image: ${err.cdError.message}\n` : ''}${err.url ? `URL: ${err.url}\n` : ''}${err.stack || ''}`)),
    h('div.boot-actions',
      req.want !== 'auto' ? h('a.btn.btn-ghost.btn-md', { href: `${location.pathname}${location.hash}` }, 'Use the data next to this page') : null,
      asked ? null : h('button.btn.btn-ghost.btn-md', { type: 'button', on: { click: () => location.reload() } }, 'Try again')));
  const el = h('div.boot.boot-error', h('div.boot-mark', h('span', 'NITRO'), h('span', 'RACERS')), card);
  root.replaceChildren(el);
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const opts = { signal: off.signal };
  addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); el.classList.add('dropping'); } }, opts);
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) el.classList.remove('dropping'); }, opts);
  addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); el.classList.remove('dropping');
    try { use(await droppedFiles(e.dataTransfer)); } catch (x) { chooserScreen(Object.assign(x, { request: req })); }
  }, opts);
}

let app_itemScheduler = null;
/** @param {object} [found] a source the user chose; without it, look next to the page. */
async function boot(found) {
  const progress = bootScreen();
  let disc;
  try {
    // ?src=cd|folder|pick, ?cd=<bin url> (or ?bin=) + ?cue=, ?folder=<url>: see src/app/source.js
    if (!found) { progress('Looking for the game data…'); found = await findSource(); }
    progress(found.kind === 'cd' ? 'Opening CD image…' : 'Opening the game folder…');
    disc = await openDisc(found, { onProgress: progress });
  } catch (e) {
    if (e.code !== 'pick') console.error(e); // being asked to choose is not a failure
    chooserScreen(e);
    return;
  }
  progress('Loading viewers…');
  const registry = createRegistry();
  await registry.load();
  const router = createRouter();
  const scheduler = createScheduler({ concurrency: 3 });
  // Collection cards get their own queue: their thumbnail() may itself await registry.thumbnail()
  // (which uses `scheduler`), so sharing one queue could deadlock.
  app_itemScheduler = createScheduler({ concurrency: 2 });
  const keys = createKeys();
  const audio = createAudioService({ disc, settings });
  const app = { disc, router, settings, scheduler, keys, audio, registry, itemScheduler: app_itemScheduler };
  app.ctx = createBaseContext({ disc, router, audio, settings, scheduler, keys, registry, shell: app });
  const shell = mountShell(root, app);
  app.refresh = () => shell.render(router.current);
  // Debug handle for the console.
  window.nitro = app;
}

boot();
