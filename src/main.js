// Entry point: boot screen -> open the CD image -> load viewer plug-ins -> mount the shell.
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/shell.css';
import './styles/viewers.css';
import { h } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { openDisc, BIN_URL, CUE_URL } from './app/data.js';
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
  const msg = h('div.boot-msg', 'Opening CD image…');
  const el = h('div.boot', h('div.boot-mark', h('span', 'NITRO'), h('span', 'RACERS')), h('div.boot-bar', h('span')), msg);
  root.replaceChildren(el);
  return (text) => { msg.textContent = text; };
}

function missingScreen(err) {
  const isMissing = err.code === 'missing';
  root.replaceChildren(h('div.boot.boot-error',
    h('div.boot-mark', h('span', 'NITRO'), h('span', 'RACERS')),
    h('div.boot-card', { role: 'alert' },
      h('div.boot-card-head', icon('disc', 20), h('h1', isMissing ? 'CD image not found' : 'Could not open the CD image')),
      isMissing
        ? h('div',
          h('p', 'This workbench reads everything at runtime from your own copy of the Nitro Racers CD. Put the two files of your disc image here:'),
          h('pre.boot-tree', 'NitroRacers/\n└─ game/\n   └─ CD/\n      ├─ NITRO.bin   ← raw 2352-byte sectors (≈ 547 MB)\n      └─ NITRO.cue'),
          h('p', 'Then restart ', h('code', 'npm run dev'), ' (or ', h('code', 'npm run preview'), '). The dev server serves them at ', h('code', err.url?.endsWith('.bin') ? err.url : BIN_URL), ' and ', h('code', err.url?.endsWith('.cue') ? err.url : CUE_URL), ' with HTTP Range support, so only the bytes you look at are read.'),
          h('p.dim', 'Static hosting works too: place game/CD/ next to viewer.html on any server that honours Range requests.'))
        : h('p', err.message),
      h('details', h('summary', 'Technical details'), h('pre', `${err.message}\n${err.url ? `URL: ${err.url}\n` : ''}${err.stack || ''}`)),
      h('div.boot-actions', h('button.btn.btn-accent.btn-md', { type: 'button', on: { click: () => location.reload() } }, 'Try again')))));
}

let app_itemScheduler = null;
async function boot() {
  const progress = bootScreen();
  let disc;
  try {
    // ?bin=/game/CD/X.bin&cue=/game/CD/X.cue lets you point the workbench at another image of the same CD.
    const q = new URLSearchParams(location.search);
    disc = await openDisc({ onProgress: progress, binUrl: q.get('bin') || undefined, cueUrl: q.get('cue') || undefined });
  } catch (e) {
    console.error(e);
    missingScreen(e);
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
