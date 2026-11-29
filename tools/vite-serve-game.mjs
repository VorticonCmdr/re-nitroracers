// Vite plugin: serve the original game data under /game/... straight from the
// project's game/ directory (no copying), in both `vite` (dev) and `vite preview`.
//
//  - GET/HEAD /game/<path>        -> file bytes, with full HTTP Range support
//                                    (Accept-Ranges, 206 + Content-Range, 416),
//                                    so the 547 MB game/CD/NITRO.bin can be read
//                                    piecewise by the browser.
//  - GET /game/<dir>/             -> JSON listing of that directory:
//                                    [{ name, type: 'file'|'dir', size }]
//  - GET /game/<dir>/?recursive=1 -> flat recursive JSON listing:
//                                    [{ path, size, mtime }]  (path relative to <dir>); the viewer
//                                    uses it to read the game from a folder (/game/NITRO/)
//
// Path traversal outside game/ is rejected. Nothing is ever written to dist/.
import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.txt': 'text/plain; charset=latin1',
  '.cue': 'text/plain; charset=latin1',
  '.bmp': 'image/bmp',
};

function listRecursive(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listRecursive(p, base, out);
    else if (e.isFile()) { const st = fs.statSync(p); out.push({ path: path.relative(base, p).split(path.sep).join('/'), size: st.size, mtime: Math.floor(st.mtimeMs) }); }
  }
  return out;
}

/** Parse a single "bytes=" range. Returns {start,end} (inclusive), null (ignore header) or 'invalid'. */
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // multi-range or garbage: serve the full body (allowed by RFC 9110)
  let start, end;
  if (m[1] === '' && m[2] === '') return 'invalid';
  if (m[1] === '') { // suffix range: last N bytes
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n); end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

export function gameMiddleware(gameDir) {
  const root = path.resolve(gameDir);
  return function serveGame(req, res, next) {
    if (!req.url || !(req.url === '/game' || req.url.startsWith('/game/'))) return next();
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const url = new URL(req.url, 'http://x');
    let rel;
    try { rel = decodeURIComponent(url.pathname.slice('/game'.length)); } catch { res.statusCode = 400; return res.end('bad path'); }
    const file = path.resolve(root, '.' + rel);
    if (file !== root && !file.startsWith(root + path.sep)) { res.statusCode = 403; return res.end('forbidden'); }
    let st;
    try { st = fs.statSync(file); } catch { res.statusCode = 404; return res.end('not found'); }

    if (st.isDirectory()) {
      const body = url.searchParams.get('recursive')
        ? listRecursive(file)
        : fs.readdirSync(file, { withFileTypes: true })
            .filter((e) => !e.name.startsWith('.'))
            .map((e) => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file', size: e.isDirectory() ? 0 : fs.statSync(path.join(file, e.name)).size }));
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-cache');
      return res.end(JSON.stringify(body));
    }

    const size = st.size;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Last-Modified', st.mtime.toUTCString());
    res.setHeader('ETag', `"${size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`);
    res.setHeader('Cache-Control', 'no-cache');

    let start = 0, end = size - 1;
    const range = req.headers.range ? parseRange(req.headers.range, size) : null;
    if (range === 'invalid') {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${size}`);
      return res.end();
    }
    if (range) {
      ({ start, end } = range);
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    } else {
      res.statusCode = 200;
    }
    const len = size === 0 ? 0 : end - start + 1;
    res.setHeader('Content-Length', String(len));
    if (req.method === 'HEAD' || len === 0) return res.end();
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  };
}

export default function serveGame({ dir = 'game' } = {}) {
  return {
    name: 'nitro-serve-game',
    configureServer(server) { server.middlewares.use(gameMiddleware(dir)); },
    configurePreviewServer(server) { server.middlewares.use(gameMiddleware(dir)); },
  };
}
