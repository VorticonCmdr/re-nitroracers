# Nitro Racers in the browser

The 1997 DOS racing game *Nitro Racers* (Torc Interactive), taken apart and put back together for the browser:

* **`viewer.html`**: an asset workbench. Every picture, track, sprite, animation, font, sound and data table of the
  game, each with its own viewer.
* **`game.html`**: a playable port, a Rust → WebAssembly reimplementation of the game in a single self-contained page.
* **`docs/`**: the reverse-engineering notes both are built on.

**Live: <https://www.decompile.tools/re-nitroracers/>** (bring your own copy of the game; nothing is uploaded).

Both pages read your own copy of the game **at runtime**, either the original CD image or a folder with the game's
files: the ISO 9660 file system, the game's compressed files and the CD audio are decoded in the browser. Nothing is
pre-extracted, converted or bundled, and no game data is in this repository.

## Quick start

Requirements: Node.js (current LTS or newer) and your own copy of the game: an image of the CD, or a folder with its
files.

1. Put the game data here (the `game/` folder is gitignored and is never copied into `dist/`). One of the two is
   enough; the CD image is the complete one (it also has the soundtrack and the CD-only extras):

   ```
   game/
   ├─ CD/
   │  ├─ NITRO.bin   raw 2352-byte sectors, about 547 MB
   │  └─ NITRO.cue
   └─ NITRO/         or the game's files: NITRO.EXE, TRACKS/, SPRITES/, ...
   ```

   You can also skip this step and choose the folder or the image in the browser: see
   [Game data: CD image or folder](#game-data-cd-image-or-folder).

2. Install and start:

   ```sh
   npm install
   npm run dev        # Vite dev server; opens the viewer (viewer.html, also served at /)
   ```

   The playable port is on the same server at <http://localhost:5173/game.html>.

3. Production build:

   ```sh
   npm run build      # bundle -> dist/ (viewer.html + JS/CSS only, no game data)
   npm run preview    # serve dist/ with the same /game/... middleware as dev
   ```

If no game data is found, each page shows a chooser where you can pick a folder or a CD image instead.

## Game data: CD image or folder

Both pages (`viewer.html` and the playable port `game.html`) read the game from one of two kinds of source, and each
can either sit next to the page or be chosen in the browser:

| Source | Next to the page (fetched over HTTP) | Chosen in the browser (read locally, nothing is uploaded) |
| --- | --- | --- |
| **CD image**: `.bin` + `.cue` | `game/CD/NITRO.bin` + `NITRO.cue`; the server must support Range requests | **Choose CD image…**: select the `.bin` and its `.cue` together |
| **Folder**: the CD's files as a directory tree (the CD contents, or an installed copy: `NITRO.EXE`, `TRACKS/`, `SPRITES/`, …) | `game/NITRO/`; plain whole-file requests | **Choose game folder…**: that folder or a parent of it |

On start a page looks for the CD image, then for the folder. If it finds neither (for example when `game.html` is
opened straight from disk as a `file://` page) it shows the chooser, and a folder or image can also be dropped onto
the page. The chooser is reachable later too: **Change game data…** at the bottom of the viewer's sidebar, and
**📂 Game data…** in the port's classic menu. A chosen source lasts until the page is reloaded, because browsers do not
let a page keep access to local files.

URL parameters, for both pages: `?src=cd`, `?src=folder` or `?src=pick` force one kind (`pick` always asks);
`?cd=<url of the .bin>` and `?folder=<url of the folder>` point at other locations. The `.cue` is expected beside the
`.bin` (the viewer also takes `?cue=<url>`, and `?bin=` as an older name for `?cd=`).

A folder holds no CD audio and none of the CD-only extras (manual, GameGuru, bundled installers). What each page does
about that, and the other differences:

| | `viewer.html` | `game.html` |
| --- | --- | --- |
| Folder over HTTP | needs the listing the dev / preview server provides (`/game/NITRO/?recursive=1`). On another server, choose the folder in the browser | works on any static server (files are asked for by name). Names must be all upper case, as on the CD, or all lower case |
| Music in folder mode | none: the soundtrack pages and the CD player need the image | from a CD image if one is available as well (next to the page, or a `.bin` + `.cue` inside the chosen folder); else from ripped tracks; else no music |
| Image and folder both in the chosen selection | the image is used (it is the complete one) | the folder is used for the files, the image for the music |
| Image without a `.cue` | opens, without the soundtrack | opens, without music |
| Cooked 2048-byte `.iso` | opens (data only) | not read: extract it and use the folder |

Ripped tracks for `game.html` are audio files (`ogg`, `opus`, `mp3`, `flac`, `wav`, `m4a`) numbered like the CD's
tracks. Track 1 is the data track, so the music is `02`…`17`. In a chosen folder they can be anywhere and are matched
by the last number in the file name (`track02.ogg`, `03 - title.mp3`); over HTTP they must be `MUSIC/TRACK02.OGG` …
(or `.MP3`, `.FLAC`, `.WAV`) inside the game folder.

How it works: in the viewer, `src/app/source.js` finds or builds the source and `src/app/data.js` turns either kind
into the same catalogue, so no viewer knows which one it reads. In the port's engine (`rust/src/cd.rs`) the two differ
only in what a cache miss asks the page for: a byte range of the image (the ISO 9660 file system is walked in Rust) or
a whole file by path. `tools/smoke-viewer-source.mjs` and `tools/smoke-source.mjs` check every way of supplying the
data and that both kinds decode to the same bytes and pixels; `npm run smoke -- --src=folder` runs the whole viewer
smoke test from the folder.

## What the viewer shows

The left rail has one category per kind of asset. Every file also gets a **Raw** hex tab (bytes on disc and
decompressed), an inspector, deep links, keyboard navigation and a `⌘K` / `Ctrl+K` search. Read from a folder instead
of the CD image, the viewer shows the same game files; only the CD soundtrack, the CD-only Extras and the per-file
sector facts are absent.

| Category | Features |
|---|---|
| **Overview** | Disc summary, data breakdown, README facts, soundtrack, entry points |
| **Game** | A map of the game: every screen with the picture, font, sounds and CD music it uses; the Arcade and Management track sequences with laps, music, points, prize money, endings and the NITROX cheat; the shop (5 categories x 4 levels with prices, animations, sounds and texts in 5 languages); the 8 car liveries; unused and cut content, re-checked against NITRO.EXE at runtime. Tables are read live from the NITRO.EXE on the CD |
| **Tracks** | The 30 race tracks as explorable composites: background, mask and all 5 DATA logic layers as toggleable overlays, computer-car racing lines, start grid, line schedule, MOTION rosettes, a probe that decodes every layer under the cursor, a ghost car that drives a racing line, and the loading screen |
| **Pictures** | All 113 IFF pictures grouped by their role in the game, with a palette grid, a mask legend, comparison views and an IFF chunk view |
| **Sprites** | Sprite sheets, single frames, animated sprite groups, and a car turntable (32 headings, 8 liveries, tilt banks, collision zones overlaid); `CAR2CAR.DA_` as a rosette of collision masks |
| **Animations** | DeluxePaint animations with a frame player, record timeline, delta visualiser, palette, and the shop sound effects in sync; gallery grouped by purpose and a level-comparison page |
| **Fonts** | Live text tester (shop texts and menu labels in 5 languages), missing-glyph report, colour mapping, the 256-code glyph grid |
| **Music** | The 16 CD audio tracks streamed from the image with waveforms; the HMI test song rendered through an FM synthesiser with the game's AdLib banks (piano roll, mute/solo, MIDI and WAV export); the instrument banks with a playable keyboard |
| **Sounds** | A soundboard of all sound effects at the game's sample rates; per-sound waveform, spectrogram, usage in the game and WAV export |
| **Data & Paths** | Viewers for `DATA/TRACKnn.DA_` (5 layers with legends and a cursor readout), racing lines (`PATHS`, coloured by target speed, with the lap schedule), MOTION tables (`.GRD` rosettes) |
| **Text** | README, shop texts and config files with CP437 / Windows-1252 decoding |
| **Extras** | The CD-only files: the game manual (PDF), Game Guru images, bundled installers |
| **All Files** | The disc as a directory tree; files without a category (for example the HMI SOS driver libraries and `HMISET.CFG`, which have their own sound-system view) are reached here |
| **Findings** | These docs, rendered in the app, with links from documents to the assets they mention |

## Playable port — `game.html`

`game.html` is a standalone, **Rust → WebAssembly** reimplementation of the game that plays in the browser. Like the
viewer it reads everything **live** from your own copy of the game (see
[Game data: CD image or folder](#game-data-cd-image-or-folder)): the ISO 9660 file system, LZSS decompression, IFF
pictures, sprite sets, bitmap fonts, the per-track DATA logic grids, the computer-car racing lines, the start-grid and
racing-line schedule tables inside `NITRO.EXE`, and the CD audio soundtrack are all decoded in Rust/wasm. The wasm
module is embedded in the page, so `game.html` is one file: served by `npm run dev`, by any static server, or opened
straight from disk (then it asks for the game folder or image).

Controls: **↑/W** throttle, **↓/S** brake/reverse, **←→/AD** steer, **V** camera, **M** mute, **Esc** quit.

### What it does

**Racing**

* All 30 tracks, 8 cars on the real start grid with the original liveries and sprites, and a live HUD.
* Car physics driven by the game's surface table (per-surface top speed, grip) and DATA layers (walls, bridge levels,
  lap sectors, checkpoints/finish); the **CARnn tilt-sprite banks and MOTION steering tables** make cars bank and track
  the ramp axis on bridges and slopes.
* Computer opponents follow the decoded `PATHS` racing lines via the `NITRO.EXE` 8×8 schedule. **Difficulty**
  (Easy / Normal / Hard) scales how hard they drive the line.
* Mask-based occlusion (cars hidden under bridges or drawn in shadow), **car-vs-car collision**, car shadows and skid
  marks.
* **Nitro and money pickups** (`PICKUPS.SP_`) with a nitro boost; **car damage** (collisions and barrier hits cost
  speed and acceleration and trail smoke); **pit stops** that repair the car and refuel nitro, with the `PITMEN` crew
  sprite.
* The **start-light gantry** (`TRAFnn.SP_`) on the countdown and **animated track-side crowds and scenery**
  (`CROWDnn.SP_`, each object an animation cycle in that track's palette).
* Three **view modes**: the original's player-centred **scrolling** zoom, a **whole-track** view (toggle the two live
  with <kbd>V</kbd>), and **split screen** for two local players on a stacked two-pane view, **player 1** on the arrow
  keys and **player 2** on <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>, each with its own HUD.

**Sound**

* The race music is the CD audio track the EXE assigns to that course, streamed from the image. Running from a folder,
  it comes from a CD image if one is also available, else from ripped tracks, else there is none.
* In-race sound effects from the `SFX/*.RAW` banks: start lights, car and barrier impacts, pickups, nitro, skidding,
  braking, snow/toxic surface loops and the spoken position call-outs. One toggle covers music and effects.

**Game modes**

* Single races, and the **Arcade** and **Management** championships scored with the game's real points table.
* In the Management championship a between-race **upgrade shop** (Pit Crew / Mechanic / Engine / Brakes / Tyres,
  4 levels each) with the game's real prices, prize-money table and the item descriptions read live from
  `LANGUAGE/SHOPENG.TXT`. It **plays the real `ANIMS/<category><level>.AN_` preview clip** for the selected upgrade and
  includes the **NITROX** money cheat. Upgrades change the player car's speed, acceleration, braking and grip.

**Front-end: the game's own screens**

The whole front-end is the game's own menu system, rendered in the engine from the original pictures and driven by the
keyboard.

* The **title splash** (`TITLE.LB_`) leads into the **MAIN menu** (`MAIN.LB_`: Start Game / Options / Exit), a
  **race-setup screen** (`SINGLE.LB_`) for **game mode, track, laps and difficulty**, and a scrolling **track-select
  list** of all 30 courses.
* **OPTIONS**, **NAME ENTRY** and **CONTROLS** are reproduced over `OPTIONS.LB_` / `NAMES.LB_` / `CONTROL.LB_` in the
  game's MENU and STANDARD fonts, the CONTROLS screen with its `CONTROL.AN_` keyboard/joypad clip playing in a panel.
  They set the **view mode**, **difficulty** and **player names** (shown in the HUD and results) and let you **rebind
  every steering key** for both players.
* After a race nothing is HTML either. The screens follow the original order RACE POSITIONS → OVERALL POSITIONS →
  shop → next race, advanced with <kbd>Enter</kbd> (<kbd>Esc</kbd> quits to the main menu).
* **RACE POSITIONS** (`RACE_P.LB_`) and **OVERALL POSITIONS** (`OVER_P.LB_`) are **laid out exactly as NITRO.EXE draws
  them**: the coordinate tables come from the placings routines (`0x25a88` / `0x260a8`). Name, points, race time
  (`MM:SS:HH`, or `NO TIME` for a car that never took the flag) and, in Management, prize money are in **`SHOP.FN_`**
  at the original positions, with the **`RACEP.SP_` livery portraits** in the podium panels and the fastest lap over
  the chequered flag.
* The **SHOP screen** (`SHOP.LB_`): the button column and the four level pictures come from the category panel
  sprites, the clip plays inside the selected pane, and name, funds, price and the word-wrapped description sit at the
  positions the EXE uses. Pick a category, <kbd>Enter</kbd>, pick a level with the arrows, <kbd>Enter</kbd> to buy,
  **DONE** for the next race.
* The championship endings: **CONGRATULATIONS** (`CONGRATU.LB_`) and the not-first ending (`EASY.LB_`, with the
  original "no nice rendered ending for you" wording). Winning on **Normal or Hard** plays the original **GAMEWON**
  DeluxePaint clip (`ANIMS/GAMEWON.AN_`) inside the CONGRATULATIONS window; winning on **Easy** gives the text-only
  `EASY.LB_` ending, matching the original's rule.

**The classic HTML panel**

Exactly one front-end is shown at a time: the in-engine menus above, or a compact **HTML control panel** reached with
**Exit** on the main menu. The choice is remembered and each has a one-click switch to the other. The panel has a
track preview, the game-data status and the **📂 Game data…** chooser, and keeps its own HTML result bar and HTML shop.

### What is reconstructed, and what is missing

Some effects are a documented *interpretation* where the original data is an open question in the findings:

* the surface-parameter and upgrade→physics mappings, the nitro and pit-stop effects, and the AI difficulty scaling;
* **pickup and crowd placement**: neither is decoded, so pickups and crowd/scenery objects are spread along the racing
  line and pushed off the drivable surface as an approximation;
* the MENU/STANDARD-font colours and the text layout of the menu and ending screens (not the placings and shop
  screens, which use the EXE's coordinates);
* the second player's grid slot and the split-pane layout;
* on the result and shop screens: the computer drivers' names (`CPU n`), the small key prompt in the bottom corner,
  and the shop's buy-in-order rule without the original YES/NO confirmation are the port's own;
* the in-race HUD is an HTML overlay.

Everything else (files, tables, geometry, sprites, pictures, fonts, the LPF animation frames, racing lines, prices,
prize money, CD codes, start grid, MOTION rotations) is decoded from the originals. The DPaint **colour-cycle (CRNG)
machinery is implemented**, but every track background ships its ranges inactive, so nothing cycles, as in the game.
The AI circulates every track (slower on the most convoluted layouts, Crossroads and Lucky Clover).

Still missing compared with the original: **IPX network play** and the network/name-link multiplayer screens (the
local split-screen two-player mode is in), and the `TITLE.AN_` logo clip (unused by the original too).

### Building

Rebuild the wasm and re-embed it after changing the Rust engine (`rust/src/*.rs`) or the page
(`tools/game.template.html`; `game.html` itself is generated):

```sh
npm run build:game   # cargo build --target wasm32-unknown-unknown + embed into game.html
```

Requirements: the `wasm32-unknown-unknown` Rust target (`rustup target add wasm32-unknown-unknown`). The engine has no
crate dependencies. Ground truth for every decoder and game rule is [docs/FINDINGS.md](docs/FINDINGS.md); the Rust ports
live in `rust/src/` (`cd.rs` CD image / folder access and LZSS, `fmt.rs` IFF/sprite/font/EXE tables, `game.rs`
physics/AI/rendering).

## How the game data reaches the browser

`tools/vite-serve-game.mjs` is a small Vite plugin, active in `dev` and `preview`. It serves `game/` under `/game/`
with HTTP Range support (`206 Partial Content`), so the browser reads only the bytes it needs from
`/game/CD/NITRO.bin`. With the CD image present the pages only request `/game/CD/NITRO.bin` and `/game/CD/NITRO.cue`.
For a folder it also answers `/game/NITRO/?recursive=1` with a JSON listing of the files, which the viewer needs because
a browser cannot list a directory.

Either page works with no game data on the server at all: the visitor chooses their own folder or image in the
browser. That is how the public site runs. `npm run build:site` assembles it in `dist/` (the viewer bundle,
`game.html` and the landing page `pages/index.html`, with relative URLs so it works under any path), and
`.github/workflows/pages.yml` publishes that on GitHub Pages on every push to `main`.

To host a copy with the data on the server instead, put `game/CD/` next to the pages on a web server that supports
Range requests; `game.html` on its own also runs from `game/NITRO/` on a server without Range support.

## Tests

Headless browser tests against the real game data (they need `game/CD/` and `game/NITRO/`, and use `playwright-core`
with a Chromium from the Playwright cache):

```sh
npm run smoke                        # viewer: every page, every asset in every viewer, audio, search (CD image)
npm run smoke -- --src=folder        # the same pass reading the game from game/NITRO/
node tools/smoke-viewer-source.mjs   # viewer: every way of supplying the data (image / folder, served / chosen)
node tools/smoke-source.mjs          # port: the same, and that image and folder decode to identical pixels
node tools/smoke-results.mjs         # port: one feature each; also -game, -drive, -view, -split, -screens, -shop,
                                     #       -e2e, -options, -controls, -anims, -audio, -frontend, -menumode
```

The viewer smoke test finds a Chromium on its own; the port scripts expect Playwright's macOS arm64 headless shell
(build 1217) in the Playwright cache. Screenshots go to `extracted/smoke-shots/` (or `$SHOT_DIR`).

## Analysis scripts (optional)

`tools/` also holds the analysis and verification scripts used to work out the formats (Node scripts, and Python
scripts for the executable under `tools/exe/`). **Neither page needs any of them.** Most of them read an installed
copy of the game in `game/NITRO/`; its files are the same as the game files in the CD root. Their output goes to
`extracted/` (gitignored). The list of scripts and what each one checks is in
[docs/FINDINGS.md, "Methodology"](docs/FINDINGS.md#methodology). Examples:

```sh
npm run verify:lz                                   # LZSS check of all 500 compressed files
node tools/cd/test-cd.mjs                           # CD image: cue, ISO, sha1 vs game/NITRO, audio levels
node tools/tracks/verify-tracks.mjs                 # all 30 tracks against the tables in NITRO.EXE
uv run --with capstone python tools/exe/ledis.py game/NITRO/NITRO.EXE dis 0x21f39 40
```

## Project layout

```
viewer.html, src/main.js   viewer entry
src/app/                   shell: data layer (CD image or folder), routing, keys, audio service, pages
src/cd/                    CD image: cue sheet, ISO 9660, CD audio, byte sources
src/formats/               format decoders (LZSS, IFF, LPF, sprites, fonts, track data, paths, PCM, HMP/HMI, BNK, ...)
src/audio/                 FM synthesiser and MIDI player
src/viewers/<name>/        viewer plug-ins (auto-discovered)
src/ui/, src/styles/       shared components and design tokens
src/data/gamedata.json     tables and labels read out of NITRO.EXE (generated by tools/exe/gen_gamedata.py); no game text
pages/index.html           landing page of the public site; .github/workflows/pages.yml deploys it
game.html                  the playable port, generated: wasm embedded in tools/game.template.html
rust/src/                  the port's engine (cd.rs, fmt.rs, game.rs, lib.rs), built by tools/build-game.mjs
tools/                     Vite plugin (vite-serve-game.mjs), smoke tests, analysis and verification scripts
docs/                      findings and architecture
game/                      your game files (not in the repository)
extracted/                 scratch output of the analysis scripts (not in the repository)
```

## Documentation

* [docs/FINDINGS.md](docs/FINDINGS.md): the entry point to the reverse-engineering findings: CD layout, every format,
  how the assets fit together, game structure, open questions and unused content.
* [docs/findings/](docs/findings/): one document per topic (compression, CD, EXE, pictures, tracks, sprites, fonts,
  animations, audio, game structure).
* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the viewer is built and how to write a viewer plug-in.
* [docs/findings/exe.md](docs/findings/exe.md): what was read out of `NITRO.EXE`, including the screen layouts the
  port reproduces.

## Licence

The code and documentation in this repository are released under the [MIT licence](LICENSE).

The licence covers this project only. Nitro Racers itself, with its data, graphics, music and name, belongs to its
rights holders. This repository contains none of it, and you need your own copy of the game to use either page.
