// Assemble the static site in dist/ after `vite build` (which put viewer.html + its assets there):
// add the playable port (game.html is committed with its wasm embedded) and the landing page.
// The result holds no game data: visitors choose their own folder or CD image in the browser.
// Run: npm run build:site   (the GitHub Pages workflow does exactly this)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
if (!fs.existsSync(path.join(dist, 'viewer.html'))) throw new Error('dist/viewer.html is missing: run `vite build` first');
fs.copyFileSync(path.join(root, 'game.html'), path.join(dist, 'game.html'));
fs.copyFileSync(path.join(root, 'pages/index.html'), path.join(dist, 'index.html'));
console.log('site ready in dist/:', fs.readdirSync(dist).join(', '));
