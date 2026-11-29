# Viewer architecture & plug-in contract

`viewer.html` is a vanilla-JS (ES modules, no framework) asset workbench for the Nitro Racers CD.
This document is the **complete contract** for writing a format viewer. If you only read one section,
read [Writing a viewer in 5 minutes](#writing-a-viewer-in-5-minutes).

## Hard rules

* **The user's own game data is the only data source**, and it is read at runtime through `ctx.data`:
  either the CD image (`/game/CD/NITRO.bin` + `.cue`, HTTP Range requests, or a local `.bin` the user chose)
  or a folder with the CD's files (`/game/NITRO/`, or a folder the user chose). A viewer never knows which:
  never `fetch('/game/…')` yourself, never ship pre-extracted / pre-converted assets or manifests.
  In-memory caching is fine (`ctx.cache`). CD-only facts (`lba`, audio tracks, `iso`, `rawSource`) are
  `null` / empty for a folder, so check before using them.
* **No new runtime dependencies.** Use `ctx.ui` components and the decoders in `src/formats/`.
* **Never break the shell.** A viewer folder that throws while loading is skipped and reported with a toast;
  a `render()` that throws/rejects shows an error state with "Retry" and "Show raw bytes". Still: clean up
  everything you start (timers, rAF, audio, listeners) in the dispose function.

## File map

```
viewer.html                 entry (loads src/main.js)
src/main.js                 boot: open disc → load plug-ins → mount shell; "CD image not found" screen
src/app/
  data.js                   openDisc(source): catalogue from the ISO tree or the folder listing, readFile/readAsset (LRU + in-flight dedupe)
  source.js                 byte sources (HTTP Range, local file) + request accounting (top-bar meter);
                            findSource() / sourceFromFiles(): CD image or folder, next to the page or chosen in the browser
  categories.js             left-rail categories and asset → category rules
  docs.js                   docs/**/*.md as raw text (own chunk docs-content.js, fetched in parallel with the disc), docsMentioning(asset)
  audio.js                  global audio service: AudioContext, master volume, CD soundtrack streaming, claims
  context.js                builds `ctx` for plug-ins
  router.js                 hash routes (deep links for every state)
  keys.js                   keyboard manager (global bindings + per-view layers, chords like "g 2")
  scheduler.js              idle-time job scheduler (thumbnails)
  store.js                  tiny store, emitter, persisted settings (localStorage)
  related.js                heuristic related assets (same track number / same base name)
  encoding.js               CP437 / Windows-1252 decoding + detection
  shell.js, player.js, palette.js (⌘K), shortcuts.js (?), cards.js
  pages/overview.js, browse.js, detail.js, files.js
src/ui/                     shared components (exposed as ctx.ui) — see "Shared components"
src/styles/                 tokens.css (design tokens), base, components, shell, viewers
src/formats/                dependency-free decoders + shared game knowledge (Node + browser):
                            lzss, iff, lpf, sprite(-meta), collision, track(data), pcm, hmp, sfx-meta,
                            shop-sfx (the one shop-animation SFX trigger table), detect
src/data/gamedata.json      facts extracted from NITRO.EXE by tools/exe/gen_gamedata.py (ctx.gamedata())
src/viewers/
  registry.js               plug-in discovery + defineViewer/defineCollection
  <name>/index.js           ONE FOLDER PER VIEWER — auto-discovered, no shell edits needed
tools/smoke/smoke.mjs       full-app headless smoke test (npm run smoke) — see "Verifying the whole app"
vite.config.js              dev/preview server: serves /game/** with Range support, `/` → viewer.html
```

### Plug-ins

| folder | viewers (id → files, score) | collection (category page) |
|---|---|---|
| `game/` | `game-path` PATHS/P_nn_0k.BI_ 85 · `game-trackdata` DATA/TRACKnn.DA_ 85 · `game-grd` MOTION/*.GRD 85 | `game` (hub + 5 item pages: flow, championship, shop, cars, unused) |
| `track/` | `track-file` "Track explorer" TRACKS/MASKS/DATA/PATHS track files 58 (second tab) | `tracks` (30 composite tracks; items: Explorer / Loading screen) |
| `picture/` | `picture` *.LB_ 60 (MASKS 62) · `picture-iff` "IFF chunks" 55 | `pictures` (grouped by role) |
| `sprite/` | `sprites` *.SP_ 80 · `font` *.FN_ 80 · `car2car` CAR2CAR.DA_ 85 | `sprite-kinds` (by kind) |
| `animation/` | `animation` *.AN_ 80 | `animations` (by purpose; items: compare levels 1–4) |
| `sound/` | `sfx` *.RAW 80 · `hmi-song` .HMP/.HMI 80 · `adlib-bank` .BNK 80 · `sos-driver` HMI drivers/config 45–60 | `soundboard` (sounds) |
| `cdtrack/` `findings/` `pdf/` | CD-DA 100 · docs 100 · PDF 90 | — |
| `bitmap/` `text/` `hex/` | BMP/ICO/PCX 80 · text 5–40 · hex fallback 1 | — |

Default-tab rule when several viewers match: **the file's own viewer first, the in-context view second**
(e.g. `TRACKS/TRACK05.LB_`: Picture · Track explorer · IFF chunks · Raw; `DATA/TRACK05.DA_`: Logic layers ·
Track explorer · Raw). Tab labels must be unambiguous across plug-ins.

## Writing a viewer in 5 minutes

Create `src/viewers/pictures/index.js`. That is all the registration there is: the registry discovers every
`src/viewers/*/index.js` via `import.meta.glob`.

```js
// src/viewers/pictures/index.js
import { defineViewer } from '../registry.js';

export default defineViewer({
  id: 'pictures',                       // unique, used in URLs (?tab=pictures) and setting keys
  title: 'Picture',                     // tab label
  match: (asset) => (asset.ext === 'LB_' ? 60 : 0),   // 0 = can't show it; higher wins

  async thumbnail(asset, ctx) {         // optional; grid cards. Return canvas | ImageBitmap | ImageData | null
    const { decodeIFF } = await import('../../formats/iff.js');   // lazy: keep index.js light
    const img = decodeIFF((await ctx.data.readAsset(asset)).bytes);
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(ctx.ui.indexedToImageData(img.pixels, img.width, img.height, img.palette), 0, 0);
    return c;
  },

  async render(container, asset, ctx) { // required; fill `container`, return a dispose function
    const { decodeIFF } = await import('../../formats/iff.js');
    const img = decodeIFF((await ctx.data.readAsset(asset)).bytes);
    const stage = ctx.ui.createStage(container, { settings: ctx.settings, exportName: asset.base });
    stage.setImage({ width: img.width, height: img.height, indices: img.pixels, palette: img.palette });
    ctx.setInspector([{ title: 'Picture', rows: [{ label: 'Size', value: `${img.width} × ${img.height}`, mono: true }] }]);
    return () => stage.dispose();
  },
});
```

Refresh the page: `PICTURES/*.LB_` now open in your viewer, get thumbnails in the grid, keep a **Raw** (hex)
tab, the inspector, prev/next, deep links and keyboard navigation — all provided by the shell.

## The asset object

Every catalogue entry (`ctx.data.assets`, the `asset` passed to viewers):

| field | type | notes |
|---|---|---|
| `id`, `path` | string | identical. Disc files: CD path as on disc, e.g. `PICTURES/TITLE.LB_`, `SFX/AMBER.RAW`, `README.TXT`. Virtual: `@audio/02` … `@audio/17` (CD-DA tracks), `@docs/findings/compression.md` (project docs) |
| `name` | string | `TITLE.LB_` (`Track 02` for audio) |
| `base` | string | name without extension: `TITLE`, `P_01_00`, `TRACK05M` |
| `ext` | string | upper case: `LB_`, `SP_`, `RAW`, `TXT` …; `CDDA` / `MD` for virtual assets |
| `dir` | string | `PICTURES`, `ATT/IE1630E`, `''` for root; `@audio`, `@docs…` for virtual |
| `source` | `'iso' \| 'cdda' \| 'doc'` | file in the ISO 9660 data track / CD audio track / project Markdown |
| `size` | number | bytes on disc (compressed size for `*_` files) |
| `lba`, `sectors`, `date` | number, number, Date | ISO only: track-relative LBA, sector count, directory-record date. From a folder: `lba` and `sectors` are `null`, `date` is the file's modification time (or `null`) |
| `kind`, `label` | string | from `src/formats/detect.js` `guessFromName` (`iff-image`, `lpf-anim`, `sprites`, `font`, `path`, `data`, `pcm`, `hmp`, `adlib-bank`, `text`, …; plus `pdf`, `pcx`, `cd-audio`, `markdown`) |
| `compressed` | boolean | game LZSS file by extension (`LB_ AN_ SP_ FN_ BI_ DA_`). `readAsset` decompresses transparently |
| `category` | string | rail category id (below) or `'other'` |
| `cdOnly` | boolean | in a CD-only extras folder (ACROBAT, ATT, BACKWEB, CATALOG, DOCS, GAMEGURU, REGCARD) |
| `track` | object | `cdda` only: cue track `{ number, startLba, lengthSectors, offset, length, startMSF, lengthMSF, durationSec, title, credits }` |
| `title`, `duration` | string, number | `cdda` (README title, seconds) / `doc` (first `#` heading) |
| `doc` | `{ path, title, text }` | `doc` only |

Category ids: `tracks` (TRACKS/, MASKS/), `pictures` (PICTURES/), `sprites` (SPRITES/), `animations` (ANIMS/),
`fonts` (FONTS/), `music` (CD-DA + .HMP/.HMI/.BNK), `sounds` (.RAW), `data` (DATA/, PATHS/, MOTION/,
CAR2CAR.DA_), `text`, `extras` (CD-only), `findings` (docs). Special pages: `overview`, `files` (tree).

## Viewer contract

```ts
defineViewer({
  id: string,                                   // unique
  title: string,                                // tab label (or tabLabel)
  match(asset): number,                         // sync & cheap! 0 = no. Conventions below
  render(container: HTMLElement, asset, ctx): Dispose | void | Promise<Dispose | void>,
  thumbnail?(asset, ctx): Promise<HTMLCanvasElement | ImageBitmap | ImageData | null>,
  inspector?(asset, ctx): Promise<Row[] | Section[]>,   // extra inspector rows/sections
  related?(asset, ctx): Array<{ path?: string, href?: string, label: string, why?: string }>,
  tabLabel?: string,
})
type Dispose = () => void
type Row = { label: string, value: string | number | Node, mono?: boolean, copy?: boolean | string,
             href?: string, hint?: string, tone?: 'accent' | 'muted' | 'good' | 'warn' }
type Section = { title: string, rows?: Row[], body?: Node, collapsed?: boolean } | Node
```

**Inspector precedence.** The inspector shows, top to bottom: the shell's file facts · the viewer's
`inspector()` result (static, resolved once per mount) · the latest `ctx.setInspector()` sections (live) ·
related assets / findings. `inspector()` and `setInspector()` never overwrite each other; a later
`setInspector()` replaces only the previous `setInspector()` sections.

**Scores.** Every viewer with `match > 0` becomes a tab, best first; the best is the default.
Conventions: `1` hex fallback (`hex`), `5–40` generic (text 30–40, used for `.TXT/.INI/.CFG/.GRD`…),
`50–80` format-specific viewer, `90–100` the definitive viewer for that asset (`cdtrack`, `findings`, `pdf`).
A built-in **Raw** tab (hex of the bytes on disc, and of the LZSS-decompressed bytes) is always added.
Use specific matches (by `ext` + `dir` + `name`), e.g. `TRACKS/TRACKnn.LB_` → track viewer 70,
picture viewer 60 for every `LB_` — both tabs appear and the track view wins on track files.

**`render`.** `container` is the tab panel: `position: relative; height: 100%; overflow: auto`, dark
`--bg-0` background. Fill it (use `height: 100%` children; a stage/split fills automatically). It is
emptied by the shell after your dispose runs. You may return a Promise; until it resolves the shell shows a
skeleton on top. `match`, `render`, `thumbnail`, `inspector` may all throw — the shell handles it.

**`thumbnail`.** Called lazily for visible grid cards via the idle scheduler (`priority` = card index), the
result is cached for the session and downscaled to ≤ 360 px. Keep it cheap: decode and draw at native size,
don't build UI. Transparent pixels show on the card's dark ground. Return `null` for "no thumbnail".

**Performance.** `index.js` modules are all loaded at start-up. Keep the top level light and
`await import()` heavy decoders inside `render`/`thumbnail` (Vite splits them into chunks).

## Collections (category pages provided by a plug-in)

A collection replaces the file grid of a category with entity cards (e.g. 30 composite race tracks instead
of 120 loose files). The file grid stays reachable via a "Files" toggle (`#/c/tracks?view=files`).

```js
// src/viewers/tracks/index.js
import { defineViewer, defineCollection } from '../registry.js';

export default [
  defineViewer({ id: 'track-file', /* …viewer for single files… */ }),
  defineCollection({
    id: 'tracks', category: 'tracks', title: 'Race tracks', priority: 0,
    async items(ctx) {                       // cards, in order; also drives prev/next on item pages
      return Array.from({ length: 30 }, (_, i) => {
        const n = String(i + 1).padStart(2, '0');
        return { key: n, title: `Track ${n}`, subtitle: 'TRACKS · MASKS · DATA · PATHS',
                 thumbnail: (ctx) => drawTrackThumb(n, ctx) };        // optional, same rules as above
      });
    },
    async renderItem(container, key, ctx, tabId) { /* … */ return () => {}; },  // #/c/tracks/<key>
    itemTabs: [{ id: 'composite', label: 'Composite' }, { id: 'layers', label: 'Layers' }],   // optional
    async itemInspector(key, ctx) { return [{ title: 'Track', rows: [/* … */] }]; },          // optional
    // render(container, ctx) { … }          // optional: take over the whole category page instead of cards
  }),
];
```

Collection card thumbnails run on their own queue, so an item `thumbnail(ctx)` may simply reuse a file
viewer's thumbnail: `thumbnail: (ctx) => ctx.registry.thumbnail(ctx.data.get(`TRACKS/TRACK${n}.LB_`), ctx)`
(resolves to an ImageBitmap/canvas or `null`). Never `await ctx.scheduler.schedule()` from inside a viewer
`thumbnail()` — that one already runs on the scheduler.

Item pages (`#/c/<category>/<key>`) get the same header, prev/next, inspector and keys as asset pages.
`ctx.item = { key, collection }` there; `ctx.asset` is `null`.

## `ctx` — what a viewer gets

`ctx` is created per view (prototype-chained to a shared base). Everything below is available in
`render`, `thumbnail`, `inspector`, collection callbacks.

### Data — `ctx.data` (alias `ctx.cd`)

| member | |
|---|---|
| `assets` | all assets (array, see above) |
| `get(id)` | asset by id/path (exact, then case-insensitive) or `null` |
| `find(glob \| RegExp)` | e.g. `find('PATHS/P_05_*.BI_')` |
| `byCategory(id)` | assets of a category |
| `readAsset(a) → Promise<{ bytes, raw, compressed, size, uncompressedSize }>` | **use this**: decoded bytes (LZSS-decompressed for `*_`), cached (LRU) and de-duplicated |
| `readFile(a) → Promise<Uint8Array>` | bytes exactly as stored on the CD |
| `readRange(a, offset, length)` | partial read without loading the whole file (works for `cdda` too) |
| `readText(a, encoding = 'auto') → Promise<{ text, encoding }>` | CP437 / 1252 / UTF-8 aware |
| `sourceFor(a, { decoded }) → Promise<{ size, read(o, l) }>` | random-access source (hex views, streaming) |
| `detect(a) → Promise<sniffResult>` | `detect.js` `sniff()` on decoded bytes (cached) |
| `kind`, `label`, `local` | `'cd'` or `'folder'`; a short name (file or folder name); `true` when the user chose it in the browser (local files) rather than it being fetched |
| `volume` | `{ id, system, publisher, application, created, sectors, xa, joliet }` (folder: `id` = the folder name, the rest empty) |
| `tracks`, `audioTracks`, `dataTrack`, `cue`, `listing` | cue tracks; audio tracks carry `title`/`credits` from the CD README. Folder: `[]`, `[]`, `null`, `null`, `null` |
| `iso` | the `IsoImage` (src/cd/iso9660.js) if you need `readDir`/`stat`; `null` for a folder |
| `rawSource`, `source` | whole-bin byte sources (uncached / 64 KiB block-cached). Streaming audio: `rawSource`. `null` for a folder |
| `readme` | CD `README.TXT` decoded text |
| `msf(lba)` | LBA → `MM:SS:FF` |

All arguments `a` accept an asset object or an id string.

### UI, navigation, state

| member | |
|---|---|
| `ctx.ui` | shared components & helpers (next section) |
| `ctx.routes` | `asset(idOrAsset, params?)`, `category(id, params?)`, `item(cat, key)`, `files(dir)`, `overview()` → hash strings, usable as `href` |
| `ctx.navigate(hash, { replace })`, `ctx.open(assetOrId)` | programmatic navigation |
| `ctx.params` | query params of the current route, e.g. `{ tab, f: '12' }` — also in a collection `render()` (category route: `focus`, `q`, …) |
| `ctx.setParams(patch)` | persist view sub-state in the URL with `history.replaceState` semantics (no history entry, no re-render; `null`/`''` deletes). Shell-owned keys: `tab in q view focus offset length bytes h`. Switching tabs drops the previous tab's own params. Example: the sprite viewer keeps `?m=turntable&f=124&pal=…` |
| `ctx.settings` | persisted (localStorage): `get(key, fallback)`, `set(key, value)`, `subscribe(key, fn) → off`. **Prefix keys with your viewer id** (`'sprites.showHotspots'`) |
| `ctx.cache(key, asyncFn)` | session-wide memo shared across viewers (e.g. a decoded palette: `ctx.cache('pal:TRACK05', …)`) |
| `ctx.gamedata() → Promise<object \| null>` | `src/data/gamedata.json` (facts extracted from NITRO.EXE) if present |
| `ctx.docs` | `{ list, mentioning(asset), route(path) }` for linking to findings (`ctx.docs.route('findings/exe.md')`) |
| `ctx.scheduler` | `schedule(fn, { key, priority }) → Promise`, `prioritize(key, p)`, `cancel(key)` — background work that must not jank |
| `ctx.toast(msg, { kind, timeout, action })` | |
| `ctx.categories`, `ctx.registry` | read-only introspection |

### View lifetime (per render)

| member | |
|---|---|
| `ctx.asset` / `ctx.item` | what is being shown |
| `ctx.signal`, `ctx.disposed` | `AbortSignal` aborted when the view goes away — check after every `await` |
| `ctx.onDispose(fn)` | extra cleanup |
| `ctx.keys({ combo: fn \| { fn, desc } }) → off` | keys active while mounted, precedence over global keys; `desc` makes them appear in the `?` sheet. Combos: `'Space'`, `'ArrowLeft'`, `'shift+ArrowLeft'`, `'mod+e'` (⌘/Ctrl), `'['`. Returning `false` declines the key: matching continues with the asset layer (`Esc` back to list, `[` `]`, `i`, `r`) and the global bindings. Don't bind plain `g` (prefix of the go-to chords) |
| `ctx.setInspector(sections)` | replace your inspector sections at any time (e.g. hovered frame info) |
| `ctx.setActions(nodes)` | put buttons into the detail header (right side) |
| `ctx.tabsExtra` | element at the right of the tab row for compact controls (segmented, toggles) |

### Audio — `ctx.audio`

| member | |
|---|---|
| `context()` | the shared `AudioContext` (`latencyHint: 'interactive'`; created/resumed lazily — call from a user gesture the first time) |
| `output` | `GainNode` to connect your nodes to (master volume / mute apply) |
| `playBuffer(buffer, { loop, rate, id, pauseMusic, offset }) → { node, stop, ended, startedAt }` | one-shot/looping playback through `output`, auto-claims (exclusive) |
| `mix(buffer, { rate, gain, when, offset, loop }) → { node, stop, ended, startedAt }` | **non-exclusive** one-shot mixed into `output` without claiming: other playback and the CD music keep going. For layered soundboard hits and frame-triggered SFX inside an animation that holds its own claim. Voices still sounding are stopped when the view is disposed |
| `claim({ id, stop, pauseMusic = false }) → release` | register your playback; any other claim is stopped first so viewers never talk over each other. `pauseMusic: true` (MIDI, long animations with sound) pauses the CD soundtrack and resumes it on release. **Call `release()` in your dispose** |
| `music` | the persistent CD player: `state` (store: `{ track, playing, loading, position, duration, repeat }` — `state.subscribe(fn)`), `play(n, atSec)`, `pause()`, `toggle()`, `seek(sec)`, `step(±1)`, `tracks`, `position()`, `trackPeaks(n, { points })` (progressive runtime peaks, `on('progress')`) |

## Shared components — `ctx.ui`

All are plain functions returning `{ el, …methods, dispose() }`. Import directly (`import { createStage } from
'../../ui/index.js'`) or use `ctx.ui.*`. Styling is done by the shell's CSS; use tokens (below) for your own.

| component | signature (abridged) |
|---|---|
| **Pixel stage** `createStage(container, opts)` | indexed-colour zoom/pan canvas. `opts: { settings, exportName, background, grid: 'auto'\|true\|false, toolbar, readout, initialZoom, onHover(info), onClick(info, e) }`. Methods: `setImage(img, { keepView })` where `img = { width, height, indices: Uint8Array, palette: Uint8Array(768), transparentIndex? }` or `{ width, height, rgba }` or a canvas/ImageBitmap/ImageData; `setPalette(p)` (colour cycling: call per frame), `setTransparentIndex(i)`, `highlightIndex(i\|null)`, `zoomTo('fit'\|n, anchor)`, `zoomIn/zoomOut/fit`, `panTo(x, y)`, `setBackground(id)`, `setGrid(mode)`, `addOverlay((ctx2d, view) => …) → remove` (vector overlays in CSS px; `view.toScreen(x, y)`, `view.toImage(sx, sy)`, `view.zoom`), `redraw()`, `pixelAt(x, y)`, `exportView()`, `exportImage()`, `toolbarEl` (append your own buttons), `view`. Interaction: wheel/pinch zoom at cursor (integer steps ≥ 1×; smooth fit below), drag pan, double-click zoom, keys `+ − 0 1…8 ← → ↑ ↓ G b`; hover readout x,y / index / RGB; checkerboard or solid background; PNG export (⇧-click = full 1× image). `G` toggles the pixel grid. `arrowKeys: false` leaves ←↑→↓ to your `ctx.keys` (use it whenever arrows step frames — sprite Frame mode, animation player). Animation: call `setImage(frame, { keepView: true })` per frame. Repaints itself on theme change (`onThemeChange()` in `ui/dom.js`) |
| **Palette grid** `createPaletteGrid(container, { palette, used?, transparentIndex?, onHover(i), onSelect(i) })` | 16×16 swatches, hatch unused (pass a 256 histogram), keyboard nav. `setPalette(p, { used, transparentIndex })`, `select(i)`. Wire `onSelect: (i) => stage.highlightIndex(i)` and stage `onHover: (p) => pal.select(p?.index)` |
| **Transport** `createTransport(container, { mode: 'frames'\|'time', length, fps, loop, speed, speeds, clock, onFrame(pos), onSeek(pos), onPlayChange, onEnded, extra })` | play/pause, frame step, scrubber, loop, speed. Frames mode runs its own rAF clock and calls `onFrame(i)`; time mode is driven by you via `setPosition(sec)` (set `clock: true` to let it tick). `play() pause() toggle() step(n) setPosition() setLength() setFps() setSpeed() setLoop()`, `handleKey(e)` (forward from `ctx.keys`) |
| **Waveform** `createWaveform(container, { peaks, duration, height, region, onSeek(sec), onRegion(r) })` | `peaks` = `Float32Array` 0..1 or `{ peak, rms?, done? }` (progressive). Click/drag seek, Shift-drag loop region, ←/→ keys. `setPeaks() setDuration() setPosition() setRegion() redraw()` |
| **Virtual grid** `createVirtualGrid(container, { count, layout: 'grid'\|'list', itemWidth, itemHeight (number or w => h), rowHeight, gap, padding, renderItem(i, el), onActivate(i), onSelect(i), header })` | recycled elements, arrow/Page/Home/End/Enter keys, `aria-selected`. For contact sheets / filmstrips (2152 car frames are fine). `setCount() setLayout() refresh() select(i) scrollToIndex(i) forEachVisible(fn)` |
| **Hex view** `createHexView(container, { source \| bytes, title, toolbarExtra, highlights: [{ start, end, color }], onSelect })` | virtualised, lazily paged, selection (drag / ⇧), go-to offset (⌘G), value interpretations, copy. `setSource() goto(o) select(a, b) setHighlights()` — use highlights to annotate parsed structures |
| **Inspector** `renderInspector(el, sections)`, `section(s)`, `table({ columns, rows, onRowClick, maxHeight })` | key/value sections; data tables |
| **Controls** | `button({ icon, label, title, kbd, onClick, variant: 'ghost'\|'subtle'\|'solid'\|'accent', size, pressed })` (`.setPressed()`, `.setIcon()`), `createTabs`, `createSegmented({ items: [{ value, label?, icon?, title? }], value, onChange })`, `menu(anchor, items)`, `popover(anchor, node)`, `toast()`, `createSplit(container, { side: 'end'\|'start', size, min, max, storageKey })` → `{ main, side, toggle() }`, `emptyState()`, `errorState(err, { retry })`, `skeleton({ kind })`, `spinner()`, `kbd()`; tooltips: put `data-tip="text"` (and `data-kbd="G"`) on any element |
| **Helpers** | `h(tag, props, ...children)` hyperscript (`h('div.card', { on: { click } }, 'x')`), `svg()`, `icon(name, size)`, `formatBytes/formatInt/formatTime/hex`, `download(blob\|canvas, name)`, `copyText()`, `onResize(el, fn)`, `hiDpiCanvas()`, `disposer()`, `indexedToImageData(indices, w, h, palette, transparentIndex)`, `paletteLut()`, `fuzzy()/highlight()` |

DOM note: the shell patches `Element.prototype.replaceChildren` / `append` to skip `null`/`false`
(so conditional children never render as the text "null"), matching `h()`.

Icons: `home track image sprite film font music sound data text extras folder folderOpen book search play
pause prev next stepBack stepFwd loop chevron{Left,Right,Up,Down} x grid list info download zoomIn zoomOut
fit keyboard disc file binary alert sun moon sliders copy external volume mute queue panel hash pdf command
arrowRight gauge layers checker pixelGrid speed`.

## Design tokens (src/styles/tokens.css)

Colours: `--bg-0` (canvas) … `--bg-4`, `--line`, `--line-strong`, `--fg-0` (text) … `--fg-3` (faint),
`--accent` / `--accent-hi` / `--accent-wash` (nitro orange — sparingly), `--cyan` / `--cyan-wash` (data
selection), `--green --yellow --red --violet`. Type: `--font-ui`, `--font-mono`, `--font-display`;
sizes `--fs-11 … --fs-40`. Spacing `--s-1` (4px) … `--s-16`; radii `--r-1 … --r-4`; `--dur-1..3`, `--ease`.
Light theme overrides the same tokens (`[data-theme="light"]`) — never hard-code colours.
Reusable classes: `.side-title`, `.side-hint`, `.mono`, `.dim`, `.pill`, `.panel`, `.btn …`.
Pixel art: canvases with class `pixelated` get `image-rendering: pixelated`.

## Routes

| hash | page |
|---|---|
| `#/` | Overview |
| `#/c/<category>` (`?q=filter&view=files&focus=<id>`) | category grid/list or plug-in collection; `focus` = asset id or item key to focus (set by Back / Esc) |
| `#/c/<category>/<key>` (`?tab=`) | collection item |
| `#/f/<asset id>` (`?tab=<viewer id>\|raw&in=<category>\|tree&q=`) | asset detail; `in` sets the prev/next list |
| `#/f/<asset id>?tab=raw&offset=0x30&length=768` (`&bytes=raw\|decoded`) | Raw tab scrolled to and highlighting a byte range (offsets of compressed files refer to the decompressed bytes unless `bytes=raw`) |
| `#/tree/<dir>` | All Files (ISO directory tree) |
| `#/f/@docs/<path>?h=<heading id>` | Findings document, scrolled to a heading |

Link to assets from your viewer with `ctx.routes.asset('SPRITES/CAR03.SP_')`.

**Back / Esc.** The shell remembers the last list page seen per category (collection page or Files grid,
with its filter). The detail page's Back link and `Esc` return there with `?focus=<asset id or item key>`;
deep links fall back to the category's default page (the collection, if any). Uncategorised files return to
their All Files folder. On a plug-in collection page the shell focuses the card whose `href` is that asset /
item route (cards are `<a href>`), unless the plug-in already focused it — so collection cards should be links.
A category with a collection but no files shows no "Files" toggle and no count.

## Global keys

`⌘K` search (assets, collection pages such as race tracks, commands) · `/` focus the page's filter · `?` shortcut sheet ·
go-to chords, stable and shown in the rail tooltips (`categories.js` `key`): `g o` Overview, `g g` Game,
`g t` Tracks, `g p` Pictures, `g s` Sprites, `g a` Animations, `g n` Fonts, `g m` Music, `g x` Sounds (SFX),
`g d` Data & Paths, `g r` Text (README), `g c` Extras (CD), `g f` All Files, `g b` Findings ·
`[` `]` prev/next asset · `Esc` back to list · `i` inspector · `r` Raw tab · `m` play/pause CD music ·
`,` `.` prev/next CD track (frame step inside the animation viewers) · `t` theme. Viewer layers (`ctx.keys`)
take precedence while mounted.

## Data layer internals

* `findSource()` (src/app/source.js) looks next to the page: the CD image first (cue, then a 1-byte Range
  probe of the bin), then the folder (the dev/preview server's `/game/NITRO/?recursive=1` listing).
  `?src=cd|folder|pick`, `?cd=` (or `?bin=`) + `?cue=` and `?folder=` override it. With nothing found, or on
  `?src=pick` (the rail's "Change game data…"), `main.js` shows the chooser; `sourceFromFiles()` turns picked
  or dropped files into the same kind of source (image + cue, else the folder holding `NITRO.EXE`, else an
  image alone with a one-track cue made up for it; cooked 2048-byte images work too).
* `openDisc(source)`, CD image: opens ISO 9660 on track 1 (raw MODE2/2352, Joliet names), walks the tree
  once (662 files), adds 16 CD-DA tracks and the docs as virtual assets.
* `openDisc(source)`, folder: the catalogue is the file listing, with paths upper-cased so that look-ups by
  directory and name behave as on the CD; files are fetched or read whole. No CD audio, no CD-only extras.
* Two sources: `rawSource` (each read = one Range request; used for audio) and `source` (64 KiB × 256
  block LRU for ISO metadata and small files). File reads are single contiguous ranges.
* The bin's size comes from a 1-byte Range probe: every request the app makes to NITRO.bin is a 206 range read.
* `readFile` LRU 96 MB, decompressed `readAsset` LRU 128 MB (the data track is ~60 MB), both de-duplicate
  concurrent requests; `ctx.cache` keeps the 300 most recently used entries; grid thumbnails ≤ 400 bitmaps.
* CD music: 0.75 s first read, then 3 s (≈ 529 KB) Range reads scheduled 6 s ahead as back-to-back
  `AudioBufferSourceNode`s; seeking restarts the stream. Waveform peaks: one-sector probes per bucket in
  bit-reversed order (≈ 2.8 MB for 600 points), refined progressively.

## Verifying the whole app

```
npm run smoke                     # dev server on :5197 (browser auto-open suppressed), full pass
npm run smoke -- --preview        # vite build + vite preview on :5198 instead
npm run smoke -- --shots          # + ~40 screenshots in extracted/smoke-shots/ (dark, light, 420 px wide)
npm run smoke -- --only=SPRITES   # only assets whose id matches; --no-assets skips the per-asset pass
```

`tools/smoke/smoke.mjs` (playwright-core, headless Chromium from the Playwright cache or Chrome) boots the app,
visits Overview and every category page (and its Files view), opens **every** asset in its default viewer,
every tab (incl. Raw) for two samples of each viewer combination, every collection item page, then checks Back /
Esc focus, ⌘K, the CD player (play, seek, next: AudioContext time advances), SFX, the soundboard, an animation
(plays, Space pauses) and the MIDI song. It records console errors/warnings, uncaught exceptions, failed or
non-206 requests to NITRO.bin, any request under `/game/NITRO/` (forbidden), renders slower than 1.5 s, boot
timings and heap/cache sizes, and writes `extracted/smoke-report.json`. Exit code 1 on any hard problem.
`npm run smoke -- --src=folder` does the same pass reading the game from `game/NITRO/` (then any request under
`/game/CD/` is the forbidden one, and the CD player must stay hidden). `node tools/smoke-viewer-source.mjs`
checks every way of supplying the data: next to the page or chosen in the browser, image or folder.

`npm run dev` opens a browser tab for humans; set `NO_OPEN=1` (or `CI=1`) to suppress it in automation.
