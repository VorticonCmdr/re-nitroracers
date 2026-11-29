// Build game.html: compile the Rust/wasm engine and embed it (base64) into the page,
// producing a self-contained single file. Run: node tools/build-game.mjs
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const wasmOut = path.join(root, 'rust/target/wasm32-unknown-unknown/release/nitro.wasm');

if (!process.env.SKIP_CARGO) {
  console.log('building wasm…');
  execSync('cargo build --release --target wasm32-unknown-unknown', { cwd: path.join(root, 'rust'), stdio: 'inherit' });
}
const wasm = fs.readFileSync(wasmOut);
const b64 = wasm.toString('base64');
const tmpl = fs.readFileSync(path.join(root, 'tools/game.template.html'), 'utf8');
const html = tmpl.replace('__WASM_B64__', b64);
fs.writeFileSync(path.join(root, 'game.html'), html);
console.log(`wrote game.html (${(html.length / 1024) | 0} KB, wasm ${(wasm.length / 1024) | 0} KB)`);
