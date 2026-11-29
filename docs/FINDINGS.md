# Nitro Racers (1997): findings

This is the entry point to the reverse-engineering notes for **Nitro Racers**, a top-down (overhead, Micro-Machines-style)
car racing game for MS-DOS (also launched from Windows 95). It was developed by **Torc Interactive Ltd.**, published
with Studio 3DO logos on the splash screens, and released in 1997 on CD-ROM. Technically it is a DOS/4GW 32-bit
protected-mode Watcom C program that runs at 640x480 in 256 colours through VESA. Sound uses the HMI SOS library, and the
music is CD audio. The game has 30 tracks, an Arcade mode and a Management mode (a championship with a shop between races),
up to 3 local players and IPX network play.

Each topic has its own document with the evidence. This page summarises them, shows how the assets fit together, and
collects the open questions and the unused content in one place.

## Status and legend

All documents use the same evidence labels:

| Label | Meaning |
|---|---|
| **[V] verified** | Read directly from NITRO.EXE code or tables (address given), or checked by a program against every file of that kind, or both |
| **[I] inferred** | A strong reading of the evidence that was not traced end to end |
| **[G] guess** | Plausible, but not supported by code or data |

Addresses such as `0x21f39` are linear addresses in the flat image of NITRO.EXE built by `tools/exe/le.py`
(see [exe.md, section 0](findings/exe.md#0-how-addresses-work-here)). Track numbers are 1-based (`TRACK01` to `TRACK30`).
Car headings are 0..31: **heading 0 faces south (down the screen)**, and headings turn clockwise as seen on screen.

## Topic documents

| Topic | Document | Status |
|---|---|---|
| NITRO.EXE: menus, screens, which code loads which file, tables, shop, CD audio calls | [findings/exe.md](findings/exe.md) | [V] for the tables and loaders |
| Facts found while building the Game map (CD code sets, economy, NEARLY.LB_) | [findings/game-structure.md](findings/game-structure.md) | [V] |
| LZSS compression of the `*_` files | [findings/compression.md](findings/compression.md) | [V], all 500 files |
| CD image: cue, ISO 9660, CD audio tracks, CD-only extras | [findings/cd-audio.md](findings/cd-audio.md), file list in [findings/cd-tree.txt](findings/cd-tree.txt) | [V] |
| Pictures: IFF PBM/ILBM `.LB_` | [findings/pictures.md](findings/pictures.md) | [V], all 113 files |
| Tracks: masks, DATA layers, racing lines, MOTION, start grid, surfaces | [findings/tracks.md](findings/tracks.md) | [V] |
| Sprites `.SP_` and `CAR2CAR.DA_` | [findings/sprites.md](findings/sprites.md) | [V] format, [I] for some frame meanings |
| Fonts `.FN_` | [findings/fonts.md](findings/fonts.md) | [V] format, [I] header and colour meaning |
| Animations `.AN_` (DeluxePaint LPF) and shop sound triggers | [findings/animations.md](findings/animations.md) | [V] |
| Non-CD audio: `.RAW`, HMP/HMI, AdLib banks, HMI SOS drivers | [findings/audio.md](findings/audio.md) | [V] |
| Viewer code and plug-in contract (not a findings document) | [ARCHITECTURE.md](ARCHITECTURE.md) | |

## Data sources

* `game/CD/NITRO.bin` + `NITRO.cue`: the original CD image (547,032,864 bytes = 232,582 raw 2352-byte sectors). **The
  viewer reads everything from this image at runtime**, with HTTP Range requests. It decodes the ISO 9660 file system,
  the game's compressed files and the CD audio in the browser. Nothing is pre-extracted, converted or listed in a
  manifest beforehand.
* `game/NITRO/`: an installed copy (616 files, about 26 MB). Only the analysis scripts in `tools/` read it. Its files
  are byte-identical to the CD's game files except `HMISET.CFG`, and it adds `NITRO-X.CFG` (see
  [cd-audio.md, "Are the game assets directly readable on the CD?"](findings/cd-audio.md#are-the-game-assets-directly-readable-on-the-cd)).
* `extracted/`: scratch output of the analysis scripts (gitignored). The viewer never uses it.

## How the CD is laid out

**[V]** (`node tools/cd/test-cd.mjs`). The disc has 17 tracks:

* **Track 1** is the data track: CD-ROM XA Mode 2 Form 1, ISO 9660 with Joliet names, volume `NITRO`, system id
  `CD-RTOS CD-BRIDGE`. It holds 662 files in 22 directories (68,858,779 bytes). There are no Form 2 sectors and no
  Rock Ridge extensions.
* **Tracks 2 to 16** are 15 music tracks by C. Cottam, and Accelerator is by C. Cottam and T. Metherell. The titles
  come from `README.TXT` section 6. **Track 17 "The End"** lasts 4.6 s. See
  [cd-audio.md, "CD layout"](findings/cd-audio.md#cd-layout).

The game files lie loose in the CD root, in the same layout as an installed copy. Nothing is in an archive.

| Directory | Files | Bytes | Content |
|---|---:|---:|---|
| (root) | 39 on the CD (40 installed) | 4,421,009 (4,421,294 installed) | `NITRO.EXE`, `NOJOYSTK.EXE`, `DOS4GW.EXE`, HMI SOS drivers (`*.386`, `HMISET.CFG`, `RM.DRV`), `MELODIC.BNK` / `DRUM.BNK`, `TEST.HMP` / `TEST.HMI` / `TEST.RAW` / `MENU.RAW`, `CAR2CAR.DA_`, README and installer files. The installed copy adds `NITRO-X.CFG` |
| ANIMS | 24 | 4,115,143 | `*.AN_` DeluxePaint animations, 320x200 |
| DATA | 30 | 348,260 | `TRACKnn.DA_`, the 5 logic layers of each track |
| FONTS | 5 | 17,983 | `*.FN_` bitmap fonts |
| LANGUAGE | 5 | 18,822 | `SHOP{ENG,FRE,GER,ITA,SPA}.TXT`, the shop descriptions (CP850 text) |
| MASKS | 30 | 294,754 | `TRACKnnM.LB_`, per-pixel occlusion and shadow masks |
| MOTION | 13 | 5,672 | `*.GRD`, heading-vector tables (ASCII) |
| PATHS | 240 | 69,275 | `P_tt_nn.BI_`, 8 computer-car racing lines per track |
| PICTURES | 53 | 6,211,073 | `*.LB_` screens: menus, logos, credits, endings, `PRE01..30` loading screens |
| SFX | 59 | 1,488,254 | `*.RAW` sound effects |
| SPRITES | 87 | 4,835,437 | `*.SP_` cars, crowds, start lights, pickups, pit crew, shop and menu panels |
| TRACKS | 30 | 4,453,724 | `TRACKnn.LB_` track backgrounds, 640x480 |
| CD-only extras | 47 files in ACROBAT, ATT, BACKWEB, CATALOG, DOCS, GAMEGURU, REGCARD | | The game manual `DOCS/NITRO.PDF` (15 pages), the Game Guru cheat tool, and third-party installers (Acrobat Reader 3.0, AT&T WorldNet / IE 3.0, BackWeb, a registration card) |

## Formats at a glance

Decoders are dependency-free ES modules that run in the browser and in Node.

| Files | Format | Decoder | Document | Status |
|---|---|---|---|---|
| every `*_` extension (`LB_ AN_ SP_ FN_ BI_ DA_`), 500 files | `u32` size + Okumura LZSS (4 KiB zero-filled ring at 0xFEE, LSB-first flags) | `src/formats/lz.js` | [compression.md](findings/compression.md) | [V] all 500 decode exactly |
| `.LB_` (113: PICTURES, TRACKS, MASKS) | IFF `FORM PBM ` (105) or `ILBM` (8), 640x480x8, ByteRun1 or uncompressed | `src/formats/iff.js`, `image.js` | [pictures.md](findings/pictures.md) | [V] |
| `MASKS/TRACKnnM.LB_` (30) | IFF picture whose pixel values are occlusion and shadow codes | `src/formats/iff.js` | [tracks.md, section 3](findings/tracks.md#3-masks) | [V] meaning read in the blitters |
| `.AN_` (24) | DeluxePaint Animation "LPF ANIM", 320x200, RunSkipDump deltas | `src/formats/lpf.js` | [animations.md](findings/animations.md) | [V] |
| `.SP_` (87) | sprite set: frame table (77 files) or plain frame chain (10 files); frame = `w, h, hotX, hotY, pixels`, index 0 transparent | `src/formats/sprite.js`, `sprite-meta.js` | [sprites.md](findings/sprites.md) | [V] layout, [I] some frame groups |
| `.FN_` (5) | `u8 space, u8 lineHeight, u32 offset[256]`, then 256 sprite frames (CP850 codes) | `src/formats/font.js` | [fonts.md](findings/fonts.md) | [V] layout, [I] header and colours |
| `CAR2CAR.DA_` | 32 car collision masks, 2 bits per pixel | `src/formats/collision.js` | [sprites.md, CAR2CAR](findings/sprites.md#car2car-collision-masks) | [V] format, [I] zone meaning |
| `DATA/TRACKnn.DA_` (30) | 5 layers of 160x120 bytes (4x4-pixel cells) | `src/formats/trackdata.js` | [tracks.md, section 4](findings/tracks.md#4-data-layers) | [V] |
| `PATHS/P_tt_nn.BI_` (240) | `s16 x, y, speed, sector` records, ending with four -1 values | `src/formats/path.js` | [tracks.md, section 5](findings/tracks.md#5-racing-lines) | [V] |
| `MOTION/*.GRD` (13) | ASCII, 32 (dx, dy) unit vectors, one per heading | `src/formats/grd.js` | [tracks.md, section 6](findings/tracks.md#6-motion-tables) | [V] |
| Tables inside `NITRO.EXE` | LE executable (DOS/4GW). Track tables, start grid, schedule, surfaces, laps, CD codes, points, prices, menus, SFX banks | `src/formats/track.js` (`readExeTrackTables`), `src/viewers/game/exe.js` (full LE loader); `src/data/gamedata.json` from `tools/exe/gen_gamedata.py` | [exe.md](findings/exe.md), [tracks.md, section 7](findings/tracks.md#7-tables-inside-nitroexe) | [V] |
| `.RAW` (61: 59 in SFX, plus `MENU.RAW` and `TEST.RAW`) | headerless unsigned 8-bit mono PCM; 11025 Hz (menu and race banks) or 22050 Hz (shop bank) | `src/formats/pcm.js`, `sfx-meta.js` | [audio.md, section 1](findings/audio.md#1-sfx) | [V] rates read from the EXE |
| `TEST.HMP`, `TEST.HMI` | HMI MIDI song (two containers of the same song) | `src/formats/hmp.js`, `src/audio/fm-synth.js`, `midi-player.js` | [audio.md, section 2](findings/audio.md#2-hmi-music) | [V] |
| `MELODIC.BNK`, `DRUM.BNK` | Ad Lib Inc. instrument bank | `src/formats/bnk.js` | [audio.md, section 3](findings/audio.md#3-instrument-banks) | [V] layout, [I] connection bit |
| `*.386`, `HMISET.CFG`, `RM.DRV` | HMI SOS driver libraries and configuration; real-mode CD helper | `src/viewers/sound/drivers.js` | [audio.md, section 5](findings/audio.md#5-driver-and-config-files) | [V] |
| `LANGUAGE/*.TXT` | 20 CRLF lines per language, CP850 | `src/app/encoding.js` (text viewer) | [exe.md, section 7](findings/exe.md#7-shop), [fonts.md](findings/fonts.md) | [V] |
| CD image | cue sheet, raw MODE2/2352 ISO 9660 (Joliet), Red Book audio (16-bit LE stereo, 44.1 kHz) | `src/cd/cue.js`, `iso9660.js`, `audio.js`, `readme.js`, `source.js` | [cd-audio.md](findings/cd-audio.md) | [V] |
| CD-only `PDF`, `PCX`, `BMP`, `ICO` | standard formats | `src/viewers/pdf/`, `src/viewers/bitmap/` | [cd-audio.md](findings/cd-audio.md) | [V] |
| `_INST*.EX_`, `_SETUP*.LIB` | InstallShield payloads (not game data, not decoded) | none | [compression.md](findings/compression.md), [cd-audio.md](findings/cd-audio.md) | [V] identified |

## How the assets fit together

### One race track

For track *nn* (1..30), the race-start code `0x23d61` and the race loader `0x28d9a` load the following **[V]**
([exe.md, section 2](findings/exe.md#2-screens-and-the-assets-they-use); [tracks.md, section 1](findings/tracks.md#1-files-that-make-up-a-track)):

| Role | File or table | Notes |
|---|---|---|
| loading screen | `PICTURES/PREnn.LB_` | Shows the track name; the names are known only from these pictures |
| background and race palette | `TRACKS/TRACKnn.LB_` | Its CMAP is the palette for the race. Entries 128..191 are tinted per track at runtime (table `0x52d41`) |
| occlusion and shadow | `MASKS/TRACKnnM.LB_` | One code per pixel: 0 open, 33 shade, 32 and 254 bridge, 255 foreground |
| logic | `DATA/TRACKnn.DA_` | Layer 0: car sprite bank and MOTION slot. Layer 1: surface, pits, checkpoints, finish. Layer 2: height level. Layer 3: walls and lap sectors. Layer 4: written but has no effect |
| computer-car lines | `PATHS/P_nn_00..07.BI_` | 8 alternative lines. Each computer car changes line every lap, following an 8x8 schedule in the EXE (`0x80550`) |
| steering vectors | 8 `MOTION/*.GRD` (table `0x85bcc`) | The slot is chosen by the DATA layer 0 value (slot 0 is always `DEFAULT.GRD`) |
| tilted cars | `SPRITES/CARnn.SP_` (14 tracks) | Used where layer 0 = 1..4: cars on ramps and banking. The 14 tracks are exactly the ones with bridges |
| start lights | `SPRITES/TRAFnn.SP_` | One 132x60 gantry frame in the track's palette |
| spectators | `SPRITES/CROWDnn.SP_` | Uses the track-specific palette entries 0..127 |
| shared by all tracks | `CARDD.SP_` (8 liveries x 269 frames), `PITMEN.SP_`, `PICKUPS.SP_`, `INGAME.FN_`, `CAR2CAR.DA_`, the "race" SFX bank | |
| tables in NITRO.EXE | laps `0x52acc`, CD code `0x52cc9`, palette tint `0x52d41`, start grid `0x889aa` (positions) and `0x88d6a` (headings), line schedule `0x80550`, surface parameters `0x51024` | [exe.md, section 3](findings/exe.md#3-tracks), [tracks.md, section 7](findings/tracks.md#7-tables-inside-nitroexe) |

### The shop (Management mode)

5 categories x 4 levels. The order is the same in every table: pit crew, mechanic, engine, brakes, tyres **[V]**
([exe.md, section 7](findings/exe.md#7-shop); [animations.md](findings/animations.md#sfx-triggers)).

| Category (index) | Animation per level | Panel sprite | Description lines in `SHOPxxx.TXT` | Sounds (shop bank, 22050 Hz) |
|---|---|---|---|---|
| Pit crew (0) | `PITCREW1..4.AN_` | `PITCREW.SP_` | 1-4 | SNORE, DR_SHRT1, SUPER, TAKE, THUD |
| Mechanic (1) | `MECHANI1..4.AN_` | `MECHANIC.SP_` | 5-8 | SQUEAK3, SQUEAK2, SPANNER, SPANNER2, RATCHET |
| Engine (2) | `ENGINE1..4.AN_` | `ENGINE.SP_` | 9-12 | ENGINE1 + FRRRP (level 1), ENGINE2..4 when selected |
| Brakes (3) | `BRAKES1..4.AN_` | `BRAKES.SP_` | 13-16 | PASSBY, HEAVBRK, CARTOON, PARTS, SHRT1, SHRT2, LRGSHAT, OOOEEE |
| Tyres (4) | `TYRE1..4.AN_` | `TYRE.SP_` | 17-20 | TYRE1..4 when selected |
| Exit | `DONE.AN_` | `DONE.SP_` | | |

* Every upgrade costs 10,000, 20,000, 40,000 or 50,000 by level (table `0x51fd3`). **[V]**
* The screen is `PICTURES/SHOP.LB_` with `FONTS/SHOP.FN_`, and CD code 4 plays. **[V]**
* Sounds are triggered by the animation frame number through routine `0x21f39(level, category, frame)`, or played once
  when the item is selected (table `0x1a96d`). The trigger frame numbers are **1-based**: trigger *N* fires when the
  *N*-th frame (record *N*-1) is shown. This was settled from the disassembly, see
  [animations.md, "Playback in the shop"](findings/animations.md#playback-in-the-shop). **[V]**

### Screens

[exe.md, section 2](findings/exe.md#2-screens-and-the-assets-they-use) is the full table. In short **[V]**:

| Screen | Picture | Font | Other assets | CD code |
|---|---|---|---|---|
| splash | `LEGAL`, `3DOLOGO`, `TORCLOGO` | | | 10 |
| main menu, options, network, game setup | `MAIN`, `OPTIONS`, `NET`, `SINGLE` or `MULTINET` | `MENU.FN_` | SFX bank "menu" (SELECT, OPTION, DONE) | 10 continues |
| controls | `CONTROL` | `STANDARD.FN_` | `CONTROL.SP_`, `CONTROL.AN_` | |
| player names | `NAMES` | `MENU.FN_` | `NAMES.SP_` | |
| shop | `SHOP` | `SHOP.FN_` | see above | 4 |
| loading screen and race | `PREnn`, then the track files | `INGAME.FN_` | see above | per track |
| race and overall placings | `RACE_P`, `OVER_P` | `SHOP.FN_` | `RACEP.SP_` (front view of each livery) | 4 |
| game over, credits | `GAMEOVER`, `CREDITS1..4` | | | 3 |
| championship won | `CONGRATU` | `MENU.FN_` | `ANIMS/GAMEWON.AN_` | 13 |
| finished, but not won (or won on EASY) | `EASY` | `MENU.FN_` | message drawn as text at runtime | |
| network wait | `NETPIC` | `MENU.FN_`, `INGAME.FN_` | `RACEP.SP_` | |

Pictures carry their own palettes. Sprites have none: each sprite file goes with a specific picture's palette
([sprites.md, "Palette rules"](findings/sprites.md#palette-rules)).

## Game structure

Detail in [exe.md, section 1](findings/exe.md#1-game-modes-and-menu-structure) and
[game-structure.md](findings/game-structure.md). Everything here is **[V]** unless marked.

* **Modes.** ARCADE and MANAGEMENT. Each uses a fixed list of 15 of the 30 tracks:
  * Arcade (`0x52fe1`): 3, 5, 17, 29, 8, 19, 18, 20, 12, 16, 7, 9, 13, 6, 15.
  * Management (`0x52fa5`): 10, 2, 1, 11, 26, 14, 22, 24, 21, 25, 27, 23, 28, 30, 4.
  * In Arcade, the RACE item picks one track from the Arcade list **[I]**. Management is the championship, with the shop between races.
* **Points** per place 1..8: 10, 8, 7, 6, 5, 4, 4, 4 (`0x52bad`).
* **Prize money** per place 1..8: 20,000, 14,000, 10,000, 8,000, 6,000, 4,000, 3,000, 1,000 (`0x52bcd`). It is added to the money field of the car record.
* **Economy.** The whole shop costs 600,000. A perfect championship pays 300,000 in prizes, so the rest must come from
  money pickups (the amount was not traced) or the cheat.
* **Laps** per track: 4 to 15 (`0x52acc`). Ring Piece has 15 laps. A championship is 96 laps (Management list) or 97 (Arcade list).
* **Difficulty** EASY, NORMAL or HARD. The rendered ending (`CONGRATU.LB_` + `GAMEWON.AN_`) needs 1st place on NORMAL or HARD.
  Otherwise `EASY.LB_` appears with "...SO NO NICE RENDERED ENDING FOR YOU / TRY AGAIN" (**[I]** for the exact conditions).
* **Cheat.** Type N, I, T, R, O, X on a splash screen (counter `0x52ac4`). The shop then sets your money to 500,000 (`0x1abc3`).
* **Players.** Up to 3 local players, controlled by keyboard or joystick 1 or 2. Network play uses IPX, socket 2408 by default.
  View modes: SCROLLING, SPLIT, WHOLE TRACK. Menus exist in 5 languages (EN, FR, DE, IT, ES).
* **Cars.** 8 liveries (the same order in `CARDD`, `CARnn` and `RACEP`). No car, driver or opponent names exist anywhere in the data.
  No per-car performance table was found.
* **Pickups.** Two kinds of crate (red and blue, `PICKUPS.SP_`). The README says red = nitro and blue = money **[I]** for which sprite is which.
* **CD music.** Each screen or track passes a code 1..15 to the CD routine. The race codes use 11 values and the front-end codes
  use 4 (3, 4, 10, 13). The two sets do not overlap and together cover 1..15 exactly. "CD track = code + 1" is the working
  assumption, but it is **[G]** ([cd-audio.md, "Which track plays where"](findings/cd-audio.md#which-track-plays-where)).
* **Track names** come only from the `PREnn` pictures. The readings of tracks 3, 11 and 29 ("U Benz", "Kabutz", "Chosugoi")
  are uncertain, because the stylised title glyphs are ambiguous.

| # | Name | # | Name | # | Name |
|---|---|---|---|---|---|
| 1 | Spooky | 11 | Kabutz | 21 | Mud Bath |
| 2 | Alcatraz | 12 | Collossus | 22 | Daisy Derby |
| 3 | U Benz | 13 | Snowdrift | 23 | Lucky Clover |
| 4 | Double Barrel | 14 | F1 Circuit | 24 | Bombay Mix |
| 5 | Arizona | 15 | Crossroads | 25 | New Forest |
| 6 | Ultra 2000 | 16 | Psychodelia | 26 | Yellowstone |
| 7 | Ring Piece | 17 | Down Town | 27 | Big Top |
| 8 | Jagged Edge | 18 | Ultra 5000 | 28 | Rodeo |
| 9 | Chernobyl | 19 | Old McDonald | 29 | Chosugoi |
| 10 | Palm Beach | 20 | Scrap Yard | 30 | Ice Baby |

The spellings "Collossus" and "Psychodelia" are as painted.

## Open questions

Gathered from all documents. Each item links to where the evidence so far is written down.

**Music and CD**

* Which CD audio track each code plays. Code + 1 is assumed but not proven: the `int 0x80` handler that turns a code into an
  MSCDEX play request was not traced. Function 0x82 of that interface is also unknown. ([exe.md, section 6](findings/exe.md#6-cd-audio))
* Whether track 17 "The End" (4.6 s, still at about -20 dBFS in its last sector) is a short sting, or whether the image is
  cut off. No code addresses it. ([cd-audio.md](findings/cd-audio.md#audio-facts))

**Tracks and racing** ([tracks.md, section 9](findings/tracks.md#9-still-unknown))

* The physical meaning of surface parameters p0, p1 and p4, and names for surfaces 1, 2, 4, 6, 9, 10, 11 and 14.
* What sets car flag +0x94 bit 7 (the conditional walls 0x3C / 0x3D on Alcatraz), and the exact pit-stall flag semantics of layer-3 gates 8..0x0F.
* What the progress routine `0x19d95` does with lap sectors (race ranking is assumed).
* Whether layer 4 has an effect in the network branch of the main loop, which skips both level handlers.
* How a computer car gets its slot (+0xD4) in the line schedule, and which livery each grid slot gets.
* Where the start sequence (`0x2668d`) draws the `TRAFnn` gantry on screen.
* The meaning of the WARNING sound (race slot 27, played at `0x26f9c`).
* The amount of money in a blue pickup.

**Cars and sprites**

* What CARDD's other frame sets (0-16, 17-48, 141-268) look like in play. The frame arithmetic is known; the states are not. ([sprites.md](findings/sprites.md#cardd-frame-layout), [exe.md, section 4.1](findings/exe.md#41-sprites))
* How `CAR2CAR.DA_` zones are used in a collision. 2 = front and 3 = rear is **[I]** from overlaying the masks on the car art.
* Per-car performance, and how each upgrade changes the physics. Surface parameters multiply car fields +0x9C and +0x9E, which
  the upgrades presumably set. ([exe.md, section 9](findings/exe.md#9-unknowns))
* The runtime colours of palette entries 112..127 (HUD font and start lamps), and how font colour numbers 1..4 become palette entries. ([fonts.md](findings/fonts.md#colours))
* Whether the palette at `0x52b44` is a per-player colour table **[G]**.

**Shop and animations**

* The rate of the shop tick. The frame delay is `60 div fps` ticks (`0x11120`), so with a 60 Hz tick the animations play at their header speed **[I]**.

**Audio** ([audio.md, "Unknowns"](findings/audio.md#unknowns))

* Exact behaviour of the HMI FM driver: volume curve, voice stealing, AM/VIB depth, OPL3 panning.
* HMI header fields 0xD2, 0xD6, 0xDC, 0xF4, controller 0x69, and HMP field 0x34. The name flag of MELODIC.BNK.
* The rate of `TEST.RAW` in the setup tool (11025 Hz assumed).

**Leftovers**

* Why the unused files below exist (an earlier build, or a different version) **[G]**.

## Unused and unreferenced content

**[V]** unless marked. NITRO.EXE was searched for each name (`tools/exe/refs.py`, and again at runtime by the Game map's
"Unused" page).

| Item | What it is | Notes |
|---|---|---|
| `ANIMS/TITLE.AN_` | 201-frame Torc Interactive logo animation | The game shows `TORCLOGO.LB_` instead |
| `PICTURES/TITLE.LB_` | title picture: helmet in front of a chequered flag | |
| `PICTURES/NEARLY.LB_` | "not first" ending with the message painted in | Replaced by `EASY.LB_` plus the same words drawn at runtime **[I]** ([game-structure.md](findings/game-structure.md#the-nearly-picture-is-the-predecessor-of-the-runtime-text)) |
| `FONTS/INFO.FN_` | 48-glyph font | |
| `SPRITES/HANDLING.SP_` | 7 frames, 91x25 | No picture's palette fits it well |
| `MOTION/T29_.GRD` | `T26_03.GRD` written with `,` as the decimal separator | |
| `SFX/AMBER.RAW`, `BRAKES2.RAW`, `CAMERA.RAW`, `DR_SHRT2.RAW`, `SKIDSNOW.RAW` | sound effects in no bank | |
| `MENU.RAW` (root) | 5.6 s sample | Not named by any program on the disc |
| `TEST.HMP`, `TEST.HMI`, `TEST.RAW` (root) | HMI test song and sample | Used only by the sound setup `SSETP.EXE` (`SSETP.INI`). The HMP/HMI loader is linked into NITRO.EXE but never called |
| `sfx\cd_rom.drv` | named inside the embedded real-mode CD helper | **Referenced but absent**: never opened, and not on the disc |
| CD track 17 "The End" | 4.6 s of audio | No CD code reaches it **[I]** (codes 1..15 map to tracks 2..16 if the +1 offset holds) |
| 109 of the 240 `PATHS` files | 8-byte stubs (terminator only) | On 6 tracks the schedule still names an empty line ([tracks.md, section 5](findings/tracks.md#5-racing-lines)) |
| `P_11_06`, `P_20_03`, `P_28_03` | non-empty racing lines | Never named by the line schedule (`verify-tracks.mjs`) |
| DATA layer 4 | painted on tracks 1 and 4 | Overwritten in the same frame, so it has no effect ([tracks.md, layer 4](findings/tracks.md#layer-4-draw-level-override)) |
| LPF loop-delta records | the last record of every `.AN_` | The game opens the animation again instead of applying it (`0x11120`) |
| IFF `CRNG` ranges, `TINY` thumbnails, BMHD `transparentColor` | DeluxePaint metadata | All colour-cycling ranges are inactive. The game's IFF decoder reads only BMHD, CMAP and BODY **[I]** |
| `STANDARD.FN_` glyph 255 | 173x35 almost empty frame | junk |
| CD-only extras | manual PDF, Game Guru, third-party installers | Not used by the game ([cd-audio.md](findings/cd-audio.md#are-the-game-assets-directly-readable-on-the-cd)) |

## Methodology

* **Black-box format analysis first.** Each format was decoded from the bytes alone, then checked against **every** file of
  its kind: exact decompressed sizes, structures that tile their file exactly, and rendered output inspected by eye.
* **Then the executable.** `tools/exe/` loads NITRO.EXE as a flat image: it parses the LE header, places the three objects at
  their link bases and applies all 12,124 fixups. Strings, pointer tables, cross-references and capstone disassembly then
  give the loaders, the tables and the game logic. `src/viewers/game/exe.js` is a browser port of the same loader, and the
  viewer reads the tables live from the NITRO.EXE on the CD.
* **Disagreements were settled by code.** Where an early guess and the disassembly disagreed, the disassembly won and the
  topic document says what changed.
* **Runtime only.** The viewer reads everything from the CD image. Analysis scripts may write PNGs, WAVs or JSON into
  `extracted/`, but the app never uses them.

Verification scripts. They read the installed copy in `game/NITRO/`, except `test-cd.mjs`, which reads the CD image.
None of them is needed to run the viewer.

| Command | What it checks |
|---|---|
| `npm run verify:lz` | LZSS decode and structure of all 500 `*_` files |
| `node tools/cd/test-cd.mjs [--http] [--tree out.txt]` | cue, ISO 9660, sha1 of all 662 CD files against `game/NITRO`, README titles, audio levels, peak accuracy |
| `node tools/tracks/iff-all.mjs --nopng` | all 113 IFF pictures: chunks, palettes, colour-cycling ranges |
| `node tools/tracks/verify-tracks.mjs [--png]` | all 30 tracks: DATA layers, paths against sectors, MOTION assignment, CARnn list, start grid, line schedule |
| `node tools/tracks/masks.mjs` | mask value histogram per track |
| `node tools/anims/verify-lpf.mjs` | every record of the 24 animations, the loop deltas, player seek against a linear decode |
| `node tools/sprites/verify.mjs [--sheets]` | all 87 sprite files, 5 fonts, `CAR2CAR.DA_` |
| `node tools/audio/sfx-table.mjs`, `check-midi.mjs`, `render-song.mjs` | SFX table, HMP/HMI parse and SMF round trip, FM render checks |
| `uv run --with capstone python tools/exe/ledis.py game/NITRO/NITRO.EXE dis 0x11120 40` | disassembly at an address (also `xref ADDR`, `func ADDR`); `calls.py EXE TARGET` lists call sites with their arguments |
| `uv run python tools/exe/refs.py game/NITRO` | file names referenced by the EXE against files present |
| `uv run python tools/exe/gen_gamedata.py` | regenerates `src/data/gamedata.json` |
| `npm run extract`, `npm run manifest` | write decompressed files and an inventory to `extracted/` for manual analysis |

## Glossary

| Term | Meaning |
|---|---|
| `*_` file | A file whose extension ends in `_` (`.LB_`, `.AN_`, ...): the game's LZSS-compressed version of the base format (`LB_` = LBM, `AN_` = ANM) |
| LBM, PBM, ILBM | DeluxePaint IFF pictures: PBM is chunky (one byte per pixel), ILBM is planar |
| LPF, ANM | DeluxePaint Animation "large page file", a 320x200 delta animation |
| ByteRun1 | the IFF run-length compression |
| RunSkipDump | the LPF delta compression |
| CMAP, CRNG, TINY, BMHD | IFF chunks: palette, colour-cycling range, thumbnail, bitmap header |
| frame (sprite) | `u16 w, h, hotX, hotY` + pixels; hot spot is the centre |
| livery | one of the 8 car colour schemes; each is stored as separate frames, not as a palette remap |
| heading | one of 32 car directions; 0 = south (down), clockwise on screen, 11.25 degrees per step |
| turntable | 32 frames of one car, one per heading |
| CARDD | the shared car sprite file: 8 liveries x 269 frames |
| CARnn | per-track tilted-car frames for ramps and banking (14 tracks) |
| DATA layer | one of the 5 160x120 byte grids in `TRACKnn.DA_`; a cell covers 4x4 pixels |
| mask | `TRACKnnM.LB_`, per-pixel occlusion and shadow codes |
| racing line | a `PATHS` file: waypoints with a target speed and a lap sector for the computer cars |
| line schedule | the 30 x 8 x 8 table at `0x80550`: line = schedule[track][car slot][lap mod 8] |
| lap sector | layer-3 values 0x11..0x1D in race order; waypoints store sector = value - 0x11 |
| MOTION slot | one of 8 heading-vector tables per track, chosen by the layer-0 value |
| surface | layer-1 values 1..15; each loads 5 physics bytes from `0x51024` |
| shade (+64) | the mask rule that draws sprite colour *i* as *i* + 64, mapping 128..191 to the darker 192..255 |
| SFX bank | a list of `{file, slot}` pairs: "menu", "race" or "shop" |
| CD code | the number passed to the CD routine (`int 0x80`) to start a music track |
| HMI SOS | Human Machine Interfaces Sound Operating System, the sound library |
| LE | Linear Executable, the 32-bit DOS/4GW program format of NITRO.EXE |
| linear address | an address in the flat NITRO.EXE image (code from 0x10000, data from 0x50000 and 0x80000) |
| LBA, MSF | a sector index into the CD image; minutes:seconds:frames (75 frames per second) |
