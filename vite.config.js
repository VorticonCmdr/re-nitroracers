import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import serveGame from './tools/vite-serve-game.mjs';

const root = import.meta.dirname;

// `npm run dev` / `npm run preview` open a browser tab for a human; automated runs (smoke test,
// agents, CI) set NO_OPEN=1 (or CI=1) to suppress it.
const open = process.env.NO_OPEN || process.env.CI ? false : '/';

/** The app lives in viewer.html (there is no index.html): serve it for `/` in dev and preview. */
const rootToViewer = () => {
  const rewrite = (req, _res, next) => {
    if (req.url === '/' || req.url === '/index.html' || req.url?.startsWith('/?')) req.url = `/viewer.html${req.url.slice(req.url.indexOf('?') >= 0 ? req.url.indexOf('?') : req.url.length)}`;
    next();
  };
  return {
    name: 'nitro-root-to-viewer',
    configureServer(server) { server.middlewares.use(rewrite); },
    configurePreviewServer(server) { server.middlewares.use(rewrite); },
  };
};

export default defineConfig({
  // Relative asset URLs: the built site works at any path (e.g. https://<user>.github.io/<repo>/).
  base: './',
  plugins: [rootToViewer(), serveGame({ dir: resolve(root, 'game') })],
  server: { open },
  preview: { open },
  build: {
    target: 'es2022',
    rollupOptions: { input: { viewer: resolve(root, 'viewer.html') } },
  },
});
