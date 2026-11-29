# Nitro Racers CD: audio tracks and data track

Source: `game/CD/NITRO.bin` (547,032,864 bytes = exactly 232,582 raw 2352-byte sectors) + `game/CD/NITRO.cue`.
The cue has a single `FILE`, one `INDEX 01` per track, and no `INDEX 00`/`PREGAP`. Each track's region therefore runs from its INDEX 01 to the next track's INDEX 01, and the last track ends at the end of the file.

**Runtime-only policy:** nothing is pre-extracted or pre-encoded for the web app. The browser reads the CD image directly through HTTP Range requests using the modules in `src/cd/` (opened by `src/app/data.js`). An earlier pre-encoded `public/music/*.m4a` + `tracks.json` was deleted when the requirement changed. `extracted/` (written by `tools/cd/extract-data.mjs` and other analysis scripts) is scratch space for analysis only and is gitignored.

Legend as in every document ([FINDINGS.md](../FINDINGS.md#status-and-legend)): **[V]** verified, **[I]** inferred, **[G]** guess.

## Status and confidence

| | |
|---|---|
| Verified | Cue and sector maths, ISO 9660 structure (PVD, Joliet, XA, no Form 2), all 662 files, sha1 comparison with the installed copy, README titles, PCM format and levels of all 16 audio tracks |
| Inferred | The meaning of the CD code table in NITRO.EXE (which screen plays which code is **[V]**, see [exe.md, section 6](exe.md#6-cd-audio)) |
| Guess | CD audio track = code + 1 |
| Open | Whether track 17 "The End" (4.6 s) is complete; no human has listened to all tracks |
| Corrected | An earlier version said the music mapping could not be found and that the browser modules were untested in a browser. The EXE analysis has since found the per-screen and per-track codes, and the viewer runs these modules in the browser |

## CD layout

| Track | Type | Start MSF | Start LBA | Length MSF | Sectors | Encoded duration (trimmed) | Title (README) |
|---|---|---|---|---|---|---|---|
| 1 | MODE2/2352 data | 00:00:00 | 0 | 07:37:23 | 34298 | — | Data Track (No Audio) |
| 2 | Audio | 07:37:23 | 34298 | 03:08:54 | 14154 | 3:04.7 | Accelerator |
| 3 | Audio | 10:46:02 | 48452 | 03:04:10 | 13810 | 3:00.0 | The Blue Horizon (Remix) |
| 4 | Audio | 13:50:12 | 62262 | 04:38:23 | 20873 | 4:34.3 | The Blue Horizon (Original Version) |
| 5 | Audio | 18:28:35 | 83135 | 01:18:34 | 5884 | 1:14.4 | Drifting Strata |
| 6 | Audio | 19:46:69 | 89019 | 03:13:13 | 14488 | 3:09.1 | Head On |
| 7 | Audio | 23:00:07 | 103507 | 02:16:70 | 10270 | 2:12.9 | The Future |
| 8 | Audio | 25:17:02 | 113777 | 02:42:08 | 12158 | 2:38.0 | Assignment 27 |
| 9 | Audio | 27:59:10 | 125935 | 03:01:30 | 13605 | 2:57.4 | White Ice |
| 10 | Audio | 31:00:40 | 139540 | 01:56:45 | 8745 | 1:52.5 | Intelligence |
| 11 | Audio | 32:57:10 | 148285 | 04:13:55 | 19030 | 4:09.7 | Night Rift |
| 12 | Audio | 37:10:65 | 167315 | 02:59:35 | 13460 | 2:55.4 | Scratch It Up |
| 13 | Audio | 40:10:25 | 180775 | 02:49:05 | 12680 | 2:45.0 | Synthetic Nightmare |
| 14 | Audio | 42:59:30 | 193455 | 02:45:56 | 12431 | 2:41.7 | Nucleus |
| 15 | Audio | 45:45:11 | 205886 | 03:32:50 | 15950 | 3:28.7 | Viscious Edge |
| 16 | Audio | 49:17:61 | 221836 | 02:18:43 | 10393 | 2:14.5 | Wierdness Of Sanity |
| 17 | Audio | 51:36:29 | 232229 | 00:04:53 | 353 | 0:04.6 | The End |

LBA here means a sector index into the .bin file. On a real disc it would be offset by the 150-sector lead-in pregap.
The titles are copied exactly from `game/NITRO/README.TXT` section 6 "CD TRACK LISTING", including the misspellings "Viscious" and "Wierdness".
Credits from the same section: "All tracks written by C.Cottam, except Accelerator by C.Cottam/T.Metherell". The README's credits list "MUSIC & SFX: Equilibrium".

## Runtime modules (`src/cd/`, dependency-free ES modules, browser + Node)

| File | Contents |
|---|---|
| `source.js` | Byte-source interface `{ size, read(offset, length) -> Promise<Uint8Array> }`. Provides `createHttpSource(url)` (size from HEAD Content-Length, falling back to a `Range: bytes=0-0` Content-Range; every read is a Range GET, and a 200 response is rejected so the 547 MB file is never downloaded by accident), `createMemorySource(u8\|Blob\|File)`, and `withBlockCache(src)` (an LRU of 64 x 64 KiB blocks, so small directory and header reads coalesce; reads larger than 4 blocks bypass it). |
| `source-node.js` | `createFileSource(path)`, Node only, for tests and tools. |
| `cue.js` | `parseCue(text, binSize)` returns `{ files, tracks:[{ number, type, isAudio, sectorSize, indexes, startLba, endLba (exclusive), lengthSectors, offset, length (bytes in bin), startMSF, lengthMSF, durationSec }] }`. The last track ends at the end of the file. Also exports `msfToLba` and `lbaToMsf`. |
| `iso9660.js` | `openIso(source, { startLba, sectorSize?, joliet? })` auto-detects raw 2352-byte sectors (by the sync pattern) versus cooked 2048. Raw sectors map to user data at offset 16 for Mode 1 and offset 24 for Mode 2 (Form 2 sectors are counted in `form2Sectors`). It reads the primary and Joliet volume descriptors and detects Rock Ridge (NM names). Directory records carry the XA attributes. The reader provides `readDir(dir\|path)`, `tree()`, `walk()`, `stat(path)` (case-insensitive, `/` or `\`), `readFile(path\|entry)` and `readFileRange(entry, offset, length)`. A file read is one contiguous range read (n x 2352 bytes), from which 2048 bytes are copied per sector. |
| `audio.js` | `audioTrackRange(track)` gives `{ offset, length, frames, duration }`. `readPCM(src, track, startFrame, frameCount)` returns an interleaved Int16Array (16-bit LE stereo, 44.1 kHz, 588 frames per sector). Also `streamPCM()` (an async iterator, 5 s chunks by default), `pcmToFloat32Channels()`, `readAudioBuffer(ctx, ...)`, `peaksFromPCM(pcm, points)`, `computePeaks()`, `findSilence()` and `levels()`. |
| `readme.js` | `parseTrackListing(text)` parses README section 6 at runtime into `{ tracks:[{ number, title, credits, isData }], credits:{ all, exceptions }, musicBy }`, plus `decodeReadme(bytes)` (latin1). |
| `index.js` | Re-exports everything. `openCd(binSource, cueText)` returns `{ cue, tracks, dataTrack, iso, audioTracks (with title and credits parsed from the CD's own README.TXT), listing }`. |

Browser usage:

```js
import { openCd, createHttpSource, readPCM, computePeaks } from './src/cd/index.js';
const bin = await createHttpSource('/game/CD/NITRO.bin');
const cd = await openCd(bin, await (await fetch('/game/CD/NITRO.cue')).text());
const pdf = await cd.iso.readFile('DOCS/NITRO.PDF');
const { rms } = await computePeaks(bin, cd.audioTracks[0], { points: 1000 });
```

The Vite dev server must serve `/game/CD/NITRO.bin` with Range support.

### Waveform peaks: what was chosen

`computePeaks(src, track, { points=1000, mode='sampled'|'exact', probes=4, probeSectors=1 })` returns `{ peak, rms, bytesRead, mode }`.

- **Sampled mode (default):**
  - For each bucket it reads 4 windows of 1 sector each (13.3 ms), spread evenly across the bucket. For 1000 points that is 9.4 MB in 4000 small requests (8 concurrent), whatever the track length.
  - Measured against exact peaks on tracks 2, 4, 9 and 15: the **rms** envelope correlates at 0.95–0.99 and the peak envelope at 0.88–0.95. With only 1 probe per bucket it would be 0.52–0.81, which is why 4 probes were chosen.
  - Draw using `rms`. `peak` underestimates true peaks.
- **Exact mode:** streams the whole track in 10 s reads (about 20 requests, 30–50 MB).
- **Measured speed:** on the local HTTP test server, exact (182 ms) was faster than sampled (428 ms), because a few large requests beat thousands of tiny ones.
- **Recommendation:** use `exact` against the local Vite server and `sampled` for remote or slow hosting. You can also draw sampled first and refine with exact.

### Audio facts

Measured at runtime with `findSilence` and `levels` (`tools/cd/test-cd.mjs`).

- 16-bit **little-endian** is confirmed. The mean |Δsample| / RMS ratio is 0.02–0.47 when read as LE and about 1.1 when read as BE (which would be noise).
- Each track has 0.016–0.14 s of leading digital silence.
- Tracks 2–16 end with about 3.9–4.05 s of trailing digital silence. Because the cue has no INDEX 00, the gap before the next track is included in each track's region. A player may want to trim it: use `findSilence`, which reads only about 5 s from each end.
- Between the end of the ISO volume (sector 34146) and track 2 (sector 34298) there are 152 sectors inside track 1: 3 empty Mode 2 sectors (the last 9 sectors with a sync pattern, 34140–34148, are all empty), then 149 sectors without sync, which is about 2 s of audio pregap. They are zero-filled except the first 316 bytes of sector 34149.
- Levels across tracks: RMS about −12 to −20 dBFS. Peaks range from −8.3 dBFS (track 4) to 0 dBFS (tracks 2, 12 and 17; track 15 reaches −0.03 dBFS).
- **Track 17 "The End" is only 353 sectors (4.6 s)** and runs to the end of the .bin. Its last sector still peaks around −20 dBFS: the audio fades but does not reach silence. It is either a short sting or the image is truncated slightly at the end. This is unverifiable without the original disc.

### Track titles

README.TXT is present at the CD root and is byte-identical to the installed copy. `parseTrackListing` reads it at runtime, and the result is in the layout table above.
- Titles keep the original spellings ("Viscious", "Wierdness").
- Credits: "All tracks written by C.Cottam, except Accelerator by C.Cottam/T.Metherell". The README credits list "MUSIC & SFX: Equilibrium".

## Which track plays where?

README.TXT only lists the tracks and credits. The answer came from disassembling NITRO.EXE ([exe.md, section 6](exe.md#6-cd-audio)):

- **[V]** The game starts music by calling `int 0x80` with a code in EAX. Each screen passes a fixed code: 10 for the splash screens and
  menus, 4 for the shop and race placings, 3 for game over and 13 for the won championship. Each race passes its track's code from the
  30-entry table at 0x52cc9 (values 1, 2, 5, 6, 7, 8, 9, 11, 12, 14, 15).
- **[V]** The race codes and the front-end codes are disjoint and together are exactly 1..15, one code per music track
  ([game-structure.md](game-structure.md)).
- **[G]** CD audio track = code + 1 (track 1 is the data track). Under that assumption the menus play track 11 "Night Rift", the shop
  track 5 "Drifting Strata", game over track 4 "The Blue Horizon (Original Version)", the won championship track 14 "Nucleus", and
  track 17 "The End" is never played. The `int 0x80` handler that turns a code into an MSCDEX play request was not traced, so the offset
  is not proven. Tracing the MSCDEX requests under DOSBox would settle it.
- `sfx\cd_rom.drv`, named inside the embedded real-mode CD helper, is not on the CD or in the installed directory, and the game never
  opens it.

## Data track (track 1)

- **Format:** CD-ROM XA Mode 2 Form 1 ("CD-RTOS CD-BRIDGE", `CD-XA001` marker). User data is at byte 24 of each raw sector.
  - Volume descriptors: primary at sector 16, **Joliet** SVD at 17, terminator at 18. There is no Rock Ridge.
  - Volume `NITRO`, 34146 sectors.
  - Reading every file's sectors found **0 Form 2 sectors**, so there are no XA video or audio streams.
- **Names:** Joliet adds mixed-case names for 9 files (for example `DOCS/Nitro.pdf`, `SSetp.exe`). Lookups are case-insensitive.
- **Size:** 662 files in 22 directories, 68,858,779 bytes.
- **Full tree:** `docs/findings/cd-tree.txt` lists every directory and file with size, start LBA and sha1, and flags CD-only files and files that differ from the installed copy. It is generated by `node tools/cd/test-cd.mjs --tree docs/findings/cd-tree.txt`.

### Top-level tree

```
/ (39 root files, 4,421,009 B: NITRO.EXE, NOJOYSTK.EXE, DOS4GW.EXE, HMI*.386, MENU.RAW, TEST.*, *.BNK,
   README.TXT, INSTALL.EXE/INSTALLD.BAT/DOSINST.EXE, SETUP.*, _SETUP.LIB, _SETUP32.LIB, _INST*.EX_, ...)
ACROBAT/   2 files   7,739,404   (16BIT/, 32BIT/)  [CD-only]
ANIMS/    24 files   4,115,143
ATT/      17 files  13,366,429   (IE1630E/, IE3230E/)  [CD-only]
BACKWEB/   1 file    2,665,200   [CD-only]
CATALOG/   2 files   7,577,710   [CD-only]
DATA/     30 files     348,260
DOCS/     10 files   9,332,381   [CD-only]
FONTS/     5 files      17,983
GAMEGURU/ 11 files   1,363,065   [CD-only]
LANGUAGE/  5 files      18,822
MASKS/    30 files     294,754
MOTION/   13 files       5,672
PATHS/   240 files      69,275
PICTURES/ 53 files   6,211,073
REGCARD/   4 files     535,184   [CD-only]
SFX/      59 files   1,488,254
SPRITES/  87 files   4,835,437
TRACKS/   30 files   4,453,724
```

### Are the game assets directly readable on the CD?

**Yes.** The game files are loose at the **CD root**, not under a `NITRO/` subdirectory and not inside an archive. The CD root has the same layout as `game/NITRO/`.

- `game/NITRO/` is effectively a copy of the CD's game portion, including the installer files `_SETUP.LIB`, `SETUP.INS` and so on.
- **sha1 comparison of every file (`tools/cd/test-cd.mjs`):**
  - 614 files are byte-identical.
  - 1 file differs: `HMISET.CFG`. The CD copy says "No Digital/MIDI Device"; the installed copy is configured for SB16 at 0x220, IRQ 7, DMA 1.
  - 47 files are CD-only (listed below).
  - 1 file is installed-only: `NITRO-X.CFG`, the game configuration written by setup.
- The `*.AN_`, `*.LB_`, `*.DA_` names are **not** InstallShield-compressed copies. They are installed under the same names with the same bytes, and NITRO.EXE opens them by those names (`tracks\track01.lb_`, `data\track01.da_`). Their contents use the game's own compression: `TRACK01.LB_` starts `a2dc0200 ff 46 4f 52 4d`, a `u32` size followed by an LZSS stream that wraps an IFF `FORM ... PBM` image. The codec is described in [compression.md](compression.md).
- **InstallShield:** `_SETUP.LIB` and `_SETUP32.LIB` are InstallShield 3 "Z" archives (signature `13 5D 65 8C`). They hold installer UI resources only, not game assets: `_ISRES.DLL`, `_ISUSER.DLL`, `CTL3D(32).DLL`, `LICENSE.TXT`, `readme.txt`, `OLE2.REG`, `UNINST.EXE`, and the bitmaps `SPLASH.bmp`, `PANEL.BMP`, `ATTINS(2).BMP`, `SOHOBRZ.BMP`, `Acrobat.bmp`. Members are PKWARE DCL "implode" compressed. Reading them in the browser would mean writing a DCL "explode" decoder (about 200–300 lines) plus a small directory parser. That is only worth doing to show the installer splash bitmaps. `_INST16.EX_` and `_INST32I.EX_` are the compressed InstallShield engine, and `SETUP.INS` is the compiled install script.
- There are **no** extra videos, music, languages, higher-resolution assets or demo data on the CD. The language files on both sides are LANGUAGE/SHOP{ENG,FRE,GER,ITA,SPA}.TXT.

**Files only on the CD** (bundled extras, mostly third-party):

| Path | Size | Format / what it is |
|---|---|---|
| DOCS/NITRO.PDF | 92,606 | PDF 1.2, 15 pages. **Nitro Racers manual.** Worth showing in the viewer. |
| DOCS/CATALOG.PDF (= CATALOG/CATALOG.PDF, identical) | 7,576,944 | PDF 1.2. Publisher product catalogue (bookmarks: "Personal Publisher", "3D Font Creator", ...). |
| DOCS/WORLDNET.PDF | 896,532 | PDF 1.2, 24 pages. AT&T WorldNet ISP guide. |
| DOCS/WORLDNET.HLP / .GID | 751,949 / 8,628 | WinHelp 3.0 + index (AT&T WorldNet). |
| DOCS/*.ICO, CATALOG/CATALOG.ICO, ATT/ATT.ICO | 766–2,034 each | Windows icons, 32x32, 16 colours (ATT, CATALOG, HELP, INSTALL, PDF). |
| GAMEGURU/BACKDROP.PCX | 382,543 | PCX 640x480 8-bit. Game Guru (cheat tool) backdrop. |
| GAMEGURU/GAMEGURU.PCX | 181,052 | PCX 640x480 8-bit. Game Guru logo screen. |
| GAMEGURU/GGFONT.PCX, MOUSE.PCX | 6,925 / 1,046 | PCX font strip 757x10, cursor 11x19. |
| GAMEGURU/GGREADME.TXT, CODELIST.TXT | 16,116 / 853 | Text (Game Guru readme, cheat code list). |
| GAMEGURU/GG.EXE, DOS4GW.EXE, GG.CL, GG.HLP, GG.KB | 429,273 / 265,396 / 36,301 / 4,632 / 38,928 | Game Guru DOS/4GW tool + its data. |
| ATT/WININI.BMP | 283,958 | BMP 640x442 8-bit (AT&T installer graphic). |
| ATT/... (SETUP.EXE, CONNECT.EX_, ATTSIGN.EX_, MSINET*.DL_/IN_, IEDKCS16.DL_, MEDIA31/95.INI, WIN.INI, IE1630E/IEW31.EXE, IE3230E/MSIE30.EXE, *.ID) | about 13 MB total | AT&T WorldNet / Internet Explorer 3.0 installers (SZDD-compressed `*_` files). |
| ACROBAT/16BIT/AR16E30.EXE, 32BIT/AR32E30.EXE | 3,820,092 / 3,919,312 | Adobe Acrobat Reader 3.0 installers. |
| BACKWEB/BACKWB95.EXE | 2,665,200 | BackWeb push-client installer. |
| REGCARD/XREG.EXE, BIVBX11.DLL, FAXCONV.DLL, FAXPLUS.VBX | 355,328 / 81,920 / 46,496 / 51,440 | Electronic registration card (VB3). |

Viewer-worthy CD-only items:
- `DOCS/NITRO.PDF`, the 15-page game manual. Show it with the browser's PDF viewer from a Blob.
- The Game Guru PCX images and text.
- Perhaps `ATT/WININI.BMP`.

Everything else is third-party installer software.

## Tools

- `node tools/cd/test-cd.mjs [--http] [--tree out.txt]` is an end-to-end Node test of `src/cd/*` against the real bin. It covers:
  - cue parsing;
  - ISO volume descriptors, Joliet and the full walk;
  - sha1 comparison of all 662 CD files against `game/NITRO/`;
  - README title parsing from the CD;
  - per-track level, endianness and silence checks;
  - sampled vs. exact peaks, with correlation, and a check that exact streaming peaks equal in-memory peaks;
  - with `--http`, a local Range server used through `createHttpSource` (reads README and NITRO.PDF, verifies the sha1, computes peaks).

  It runs in about 1.2 s.
- `node tools/cd/extract-data.mjs` is a standalone scratch extractor that writes `extracted/cd/` and `extracted/cd-manifest.json`. It is for manual analysis only and is not used by the app.

## Verified vs. guessed

**Verified by running:**
- The cue and sector maths.
- The ISO structure: PVD, Joliet SVD, XA, no Form 2.
- The full file walk.
- The sha1 comparison against the installed directory.
- Format identification of the CD-only files (`file(1)`).
- InstallShield archive member names (`strings`).
- README title parsing from the CD.
- PCM endianness, levels and silence for all 16 audio tracks.
- Peak accuracy and cost figures.
- HTTP Range access through a real local HTTP server.

**Not verified:**
- No human has listened to the audio.
- The explanation for track 17's short length.

**Superseded:** an earlier version listed the browser modules as untested in a browser and the music mapping as undetermined. The
viewer now reads the whole disc through these modules in the browser, and the codes per screen and race are known from the EXE
(the code-to-track offset is still a guess, see above).
