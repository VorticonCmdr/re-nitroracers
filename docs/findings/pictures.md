# Pictures — IFF `.LB_` files

Decoder: [`src/formats/iff.js`](../../src/formats/iff.js) (`decodeIFF`, `isIFF`, `cycleColors`), helper
[`src/formats/image.js`](../../src/formats/image.js) (`indexedToRGBA`, `paletteFromRGB6`).
Verification: `node tools/tracks/iff-all.mjs` decodes all 113 `.LB_` straight from `game/NITRO` (LZSS + IFF), prints a
per-file chunk and palette table and writes PNGs to `extracted/png/{PICTURES,TRACKS,MASKS}/` (add `--nopng` to skip them).
`tools/tracks/montage.mjs` builds contact sheets.

Legend (the same in every document, see [FINDINGS.md](../FINDINGS.md#status-and-legend)): **verified** or **[V]** = checked by running
the code on every file of that kind and/or looking at the rendered PNGs; **[I]** inferred = follows from the evidence but was not checked
directly; **[G]** guess.

## Status and confidence

| | |
|---|---|
| Verified | 113/113 decode (105 PBM, 8 ILBM; 106 with a TINY thumbnail); all colour-cycling ranges inactive; palette structure of the track CMAPs; picture inventory (looked at all 53 PICTURES) |
| Inferred | The GAMEWON animation plays in CONGRATU's window |
| Unused by the game | `TITLE.LB_` and `NEARLY.LB_` are never referenced by NITRO.EXE (see [FINDINGS.md](../FINDINGS.md#unused-and-unreferenced-content)) |
| Elsewhere | Mask value meanings: [tracks.md, section 3](tracks.md#3-masks). Which screen loads which picture: [exe.md, section 2](exe.md#2-screens-and-the-assets-they-use) |

## Container (verified, 113/113 decode)

All `.LB_` files are LZSS (see [compression.md](compression.md)) around a standard EA IFF-85 `FORM`. Every picture is
**640x480, 8 bitplanes, 256 colours**.

| Variant | Count | Files |
|---|---:|---|
| `FORM PBM ` (chunky, DPaint IIe / Brilliance "Deluxe Paint PC" format), ByteRun1 | 105 | all TRACKS, PRE01..30, 28 masks, most menu screens |
| `FORM ILBM` (planar), ByteRun1 | 6 | PICTURES/CONTROL, GAMEOVER, LEGAL, TITLE, TORCLOGO; MASKS/TRACK12M |
| `FORM ILBM`, **uncompressed** (BMHD compression 0) | 2 | PICTURES/CREDITS4, MASKS/TRACK19M |

Decoding rules, as implemented:

* `BMHD` (20 bytes, big-endian): w, h, x, y, planes, masking, compression, pad, transparentColor, xAspect, yAspect, pageW, pageH.
  masking is 0 in all files. `transparentColor` varies (0, 11, 255, ...) but the game ignores it: index 0 is transparent
  only for sprites, never for pictures.
* `BODY`, PBM: one byte per pixel; rows padded to an even length (640 is even, so there is no padding).
  (A run that would cross the end of a row is clipped there, as usual.)
* `BODY`, ILBM: per row, `planes` rows of `((w+15)>>4)*2` bytes, plane 0 = LSB, MSB of each byte is the leftmost pixel.
* `CMAP`: 256 x RGB888 (DPaint writes 8-bit values; the game divides them by 4 for the VGA DAC, see exe.md §4.2).
* `TINY`: a thumbnail, `u16 w, u16 h` followed by a body in the same format and compression as `BODY`. All 105 PBMs
  and the ILBM `PICTURES/CONTROL` have an 80x60 TINY (106 files); the decoder returns it as `thumbnail` (verified
  visually: tiny versions of the picture; for an ILBM the TINY body is planar like its BODY).
* `DPPS` (DPaint perspective settings, 110 bytes) is kept in `chunks` but not parsed. Two ILBMs (GAMEOVER, TITLE)
  carry a `CAMG` chunk (Amiga view mode, irrelevant here).

Chunk order: PBM files are always `BMHD CMAP DPPS CRNG x16 TINY BODY`. ILBMs are `BMHD CMAP BODY` (LEGAL, TORCLOGO,
CREDITS4, TRACK12M, TRACK19M), `BMHD CMAP CAMG BODY` (GAMEOVER, TITLE), or, for `PICTURES/CONTROL` only, the full
DPaint set `BMHD CMAP DPPS CRNG x16 TINY BODY` (verified with `tools/tracks/iff-all.mjs`).

## Colour cycling (CRNG) — verified: not used

Every PBM has the 16 `CRNG` chunks DPaint writes by default. **Over all 113 files every range has rate 0 and flags 0
(inactive).** The non-trivial ranges are the DPaint defaults left in place: 16-31, 32-47, 96-111, 144-159 (103 files have 16-31 and 106 files each of the other three; `iff-all.mjs`), plus single files with 0-63, 0-127 and 241-244. The remaining 1272 ranges are 0-0. So **no picture animates its palette**.
The viewer may still offer a "cycle" toggle (`cycleColors(palette, ranges, t)` implements DPaint semantics, including
rate 16384 = 60 steps/s and the reverse bit), but with the shipped data it does nothing unless ranges are forced active.

## Palettes

* **TRACKS/TRACKnn** use indices **0..111 only** for the scenery (tracks 4, 7, 15, 16, 20, 21, 27 use a few pixels in
  128..190 as well: sprite-palette colours painted into the image). Entries 112..255 are shared between all 30 tracks,
  except entry 192 and, on tracks 3, 9, 11, 17, 18, 19, entries 112..127 (verified by comparing the CMAPs).
  Index 128..191 holds the car/sprite colours and 192..255 their darkened copy. The game re-tints both per track at
  runtime (exe.md §3 "Sprite palette tint"), so the CMAP on disk is the **untinted** version (verified in the EXE, [exe.md, section 3](exe.md#3-tracks)).
  Mask shading draws sprite pixel `i` as `i + 64` (verified in the car blitter, see [tracks.md](tracks.md)).
* **MASKS/TRACKnnM** have a nonsense palette: only the index values matter (see tracks.md). The viewer should render them with a
  synthetic legend palette.
* **PICTURES** each have their own palette. **PREnn** previews use about 240 colours.

## Inventory

### TRACKS/ (30) — race backgrounds
640x480 top-down (3/4-perspective) renders, one per track; theme per track in [tracks.md](tracks.md).
Each one's CMAP is the in-race palette.

### MASKS/ (30) — per-pixel car occlusion / shadow maps
Values 0/32/33/254/255 (and 3 on tracks 9 and 17, 8 on track 16); meaning in [tracks.md, section 3](tracks.md#3-masks).

### PICTURES/ (53)

| File | Format | What it shows (looked at the PNG) |
|---|---|---|
| 3DOLOGO | PBM | Studio 3DO logo on black |
| TORCLOGO | ILBM | Torc Interactive logo (gold letters on black) |
| LEGAL | ILBM, 2 colours used | small-print legal / copyright text screen |
| TITLE | ILBM + CAMG | title: racing helmet with "NITRO RACERS" decal in front of a chequered flag. **Not referenced by NITRO.EXE** |
| MAIN | PBM | main menu background with the NITRO RACERS logo |
| SINGLE | PBM | "SINGLE PLAYER" menu background |
| MULTINET | PBM | "MULTI PLAYER NETWORK" menu background |
| OPTIONS | PBM | "OPTIONS" menu background |
| CONTROL | ILBM | "CONTROLS" screen: three player panels with CONFIG buttons and DONE |
| NAMES | PBM | "NAME ENTRY" screen with three player slots |
| NET | PBM | "NETWORK LINK" screen (computers background) |
| NETPIC | PBM | "NETWORK SEARCH" screen with 8 empty player boxes |
| SHOP | PBM | "SHOP" screen: button column PIT CREW / MECHANIC / ENGINE / BRAKES / TYRES / DONE / CLOSE |
| RACE_P | PBM | "RACE POSITIONS": podium 1-2-3 with trophies |
| OVER_P | PBM | "OVERALL POSITIONS": podium boxes 1-2-3 |
| CONGRATU | PBM | "CONGRATULATIONS" with an empty black window (the GAMEWON animation plays in it, **[I]**) |
| EASY | PBM | "CONGRATULATIONS" background without text. Shown when you finish the championship but not 1st, or win on EASY; the message is drawn over it with MENU.FN_ (**[V]** for the strings and the picture, [exe.md, section 1](exe.md#1-game-modes-and-menu-structure)) |
| NEARLY | PBM | "CONGRATULATIONS — you have finished the game but you didn't come first so no nice rendered ending for you! Try again!" painted in. **Not referenced by NITRO.EXE**; the same words exist as runtime strings ([game-structure.md](game-structure.md#the-nearly-picture-is-the-predecessor-of-the-runtime-text)) |
| GAMEOVER | ILBM + CAMG | "GAME OVER" |
| CREDITS1..4 | PBM, CREDITS4 uncompressed ILBM | credits pages: game design / production / 3DO staff / thanks |
| PRE01..PRE30 | PBM | track-select / loading screen: track name (title font), green wireframe map of the layout on the left, small 3D render of the track on the right, frosty background |

All 53 checked visually in `extracted/png/pics.png` and `extracted/png/pre.png`.
