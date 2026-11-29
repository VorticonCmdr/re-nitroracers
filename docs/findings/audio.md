# Non-CD audio: SFX (.RAW), HMI music (.HMP/.HMI), AdLib banks (.BNK), HMI SOS drivers

Legend: **[V]** verified (checked programmatically against the files or read from NITRO.EXE disassembly),
**[I]** inferred (strong indirect evidence), **[G]** guess. The game's real soundtrack is CD audio
([cd-audio.md](cd-audio.md)). The EXE side of this is also covered in [exe.md](exe.md) §4.11/§5, which agrees.
The legend is the same in every document ([FINDINGS.md](../FINDINGS.md#status-and-legend)).

## Status and confidence

| | |
|---|---|
| Verified | RAW format (mono, unsigned 8-bit), sample rates per bank (from every call site), the three SFX banks and their slots, unreferenced files, HMP and HMI layouts, BNK layout, driver library contents, HMISET.CFG on the CD vs installed |
| Inferred | Spectral cross-checks, the BNK feedback/connection reading, SOS version, labels of race sounds not traced to a call site |
| Open | See [Unknowns](#unknowns) |
| Not used by the game | `TEST.HMP` / `TEST.HMI` / `TEST.RAW` (sound setup only), `MENU.RAW`, and AMBER, BRAKES2, CAMERA, DR_SHRT2, SKIDSNOW |

Code (all of it decodes the original bytes at runtime, Node + browser, no dependencies):

| Module | Exports |
|---|---|
| `src/formats/pcm.js` | `parseRawPcm(bytes, {sampleRate, channels}) → {sampleRate, channels, length, duration, samples, loopable, loopScore, dcOffset, peak, rms}`, `computePeaks(samples, buckets)`, `loopContinuity()`, `toAudioBuffer(ctx, pcm)`, `toWav(pcm)`, `DEFAULT_SAMPLE_RATE` |
| `src/formats/sfx-meta.js` | `SFX_META`, `SFX_SETS`, `sfxMeta(name)`, `sfxRate(name)` |
| `src/formats/hmp.js` | `parseHmp`, `parseHmi`, `parseHmiSong` (auto), `detectHmiSong`, `songNotes`, `trackPlaysOn`, `toStandardMidi`, `DEVICE_NAMES`, `DEVICE_FM` |
| `src/formats/bnk.js` | `parseBnk(bytes)`, `operatorRegisters(op)` |
| `src/audio/fm-synth.js` | `FmRenderer`, `renderSong(song, banks, opts)`, `OPL_RATE` (pure DSP) |
| `src/audio/midi-player.js` | `MidiPlayer(ctxOrGetter, { output })` (WebAudio wrapper; context resolved lazily on play, `load(song, banks, { keepPosition, signal })` swaps renders seamlessly, `dispose()`), re-exports `renderSong`, `FmRenderer` |

Tools (`tools/audio/`): `analyze-sfx.mjs` (stereo test, spectral roll-off, loop seams; `--wav 11025` writes WAVs to
`extracted/audio/` for inspection only), `pitch.mjs` (autocorrelation F0), `sfx-table.mjs` (the table below),
`check-midi.mjs` (parse HMP+HMI, compare, write + re-walk SMF), `render-song.mjs` (offline FM render, pitch/level checks).

## 1. SFX

`SFX/*.RAW` (59 files), `MENU.RAW` and `TEST.RAW`.

### Format **[V]**
Headerless **unsigned 8-bit mono PCM**, no loop points, no header. Silence = 0x80 (MENU/TEST idle at 0x7F, a DC
offset that `parseRawPcm` removes in `dcOffset`).

* **Mono [V]**: NITRO.EXE's sample loader (0x3106e) fills the HMI SOS sample struct for non-RIFF files with
  bits = 8 (+0x38), channels = 1 (+0x3C), 0x8000 = unsigned (+0x40), rate = 0x2B11 = 11025 (+0x34). (If a file started
  with `RIFF` it would read the WAVE header instead; none does.) Also consistent with the data: 25 of 61 files have odd
  sizes, and the ratio E|x[n]-x[n-1]|² / E|x[n]-x[n-2]|² is < 1 for 60/61 files (interleaved stereo would push it > 1;
  the exception POS7 is a fricative-heavy file with energy up to Nyquist).
* **Sample rate [V]**: the play function 0x2f81f(slot, rate) writes `rate` into the sample struct before
  `sosDIGIStartSample` on every call. All menu and race call sites pass **11025** (`mov edx/ebx, 0x2B11`), all
  shop-animation call sites (0x21f39 trigger table and the level table at 0x1a96d) pass **22050** (`0x5622`).
  Two call sites (0x2c152, 0x2c3a8) take slot+rate from the network receive buffer 0x7860c - these replay a remote
  player's sound with the sender's constant rate. A third (0x14d0b) sits in a wrapper that passes its own caller's
  (slot, rate) arguments through. There is **no computed rate anywhere → no runtime pitch-shifting [V]**.
* Spectral cross-check **[I]**: race/menu files have their 99 % energy roll-off at a median 0.78-0.96 of Nyquist at
  11025 Hz (energy up to 5.5 kHz, as expected for 11 kHz recordings); shop files have a median roll-off of 0.48 of
  Nyquist at 22050 Hz (≈5.3 kHz - i.e. 11 kHz-bandwidth material resampled to 22 kHz). POS7's fricative sits at
  4-5.5 kHz and its vowel formants at 0.5-1.2 kHz at 11025 Hz - natural speech values (at 22050 they would be doubled).
  LIGHT1/LIGHT2 are exact synthetic tones with periods of 42 / 67 samples = 262.5 Hz (≈C4) / 164.6 Hz (≈E3) at 11025 Hz.
* **Loops [V]/[I]**: the loader zero-fills the 0xF0-byte SOS sample struct and never sets loop fields; repeated
  sounds are re-triggered (slot 0x13/0x0F are stopped before restart, 0x2f853). No file has a seamless wrap point
  (heuristic seam score ≥ 0.86, see table; `loopable` needs < 0.6, so it is false for every file). The race has **no engine sample at all** - the
  race bank has no engine entry; ENGINE1-4 only play in the shop's engine-upgrade animations [V].
* HMISET.CFG / SSETP.INI: SSETP.INI `Stereo = No`, `16Bit = No` (8-bit mono mixing) **[V]**. The HMISET.CFG **on the
  CD** is an unconfigured template ("No Digital Device" / "No MIDI Device", IRQ/DMA −1, port and ID 0xFFFFFFFF) **[V]**;
  the "Sound Blaster 16/AWE32" (ID 0xE015, port 0x220, IRQ 7, DMA 1) values come from a configured hard-disk install
  (`game/NITRO/HMISET.CFG`), not from the disc.

### Sound banks (NITRO.EXE 0x55670) **[V]**
5-byte records `{char *path; u8 slot}`, three NULL-terminated lists loaded by 0x2f7ba:
menu (0x55670: slots 0-2, stays loaded), race (0x55684: slots 3-27; LIGHT1 is loaded into slots 3 *and* 4),
shop (0x55706: slots 3-30, slot 27 empty). The slot is the argument of 0x2f81f. Unreferenced by any program:
AMBER, BRAKES2, CAMERA, DR_SHRT2, SKIDSNOW, MENU.RAW. TEST.RAW is the HMI setup utility's `DigitalTest` (SSETP.INI).

Trigger contexts **[V]** (from call sites): countdown 0x2668d step 1 → slot 3, step 4 → slot 4, step 7 → slot 5;
NITRO.RAW where the per-car nitro counter (+0xEF) is decremented; DRILL in the pit-stop routine; shop
0x21f39(level, category, frame): category 0 pit crew, 1 mechanic, 2 engine, 3 brakes, 4 tyres (e.g. pit crew level 1
frame 1 = SNORE; tyres level n = TYREn; engine level 1 = ENGINE1 + FRRRP at frame 19, levels 2-4 = ENGINE2-4).
Shop trigger frame numbers are 1-based; the full table is in [animations.md, "SFX triggers"](animations.md#sfx-triggers).

### Per-file table
Duration at the rate the game uses. Labels: high = usage verified in the EXE, medium = name + context, low = unused file
(name/spectrogram only). "Loop" = false for all files (the game never loops a sample); seam score is the
`loopContinuity` heuristic.

| File | Bytes | Set/slot | Rate | Duration | Label | Category | Peak | Loop seam score | Conf. |
|---|---:|---|---:|---:|---|---|---:|---:|---|
| SFX/AMBER.RAW | 13879 | unused | 11025 | 1.26 s | Amber light (unused) | countdown | 0.58 | 1.45 | low |
| SFX/BACKHIT.RAW | 3360 | race/9 | 11025 | 0.30 s | Rear hit | collision | 0.37 | 2.72 | medium |
| SFX/BARRIER2.RAW | 11830 | race/10 | 11025 | 1.07 s | Barrier hit | collision | 1.00 | 4.08 | medium |
| SFX/BRAKES.RAW | 11658 | race/14 | 11025 | 1.06 s | Brakes | surface | 0.67 | 2.18 | medium |
| SFX/BRAKES2.RAW | 5170 | unused | 11025 | 0.47 s | Brakes 2 (unused) | surface | 0.77 | 3.23 | low |
| SFX/BRK_SNOW.RAW | 6444 | race/15 | 11025 | 0.58 s | Brakes on snow | surface | 0.53 | 1.48 | medium |
| SFX/CAMERA.RAW | 9457 | unused | 11025 | 0.86 s | Camera (unused) | ui | 1.00 | 0.86 | low |
| SFX/CARCOLLT.RAW | 3740 | race/8 | 11025 | 0.34 s | Car collision | collision | 1.00 | 2.48 | medium |
| SFX/CARTOON.RAW | 35526 | shop/9 | 22050 | 1.61 s | Cartoon crash | shop-brakes | 0.99 | 1.27 | high |
| SFX/DONE.RAW | 11147 | menu/2 | 11025 | 1.01 s | Menu done | ui | 0.57 | 3.02 | high |
| SFX/DRILL.RAW | 15923 | race/6 | 11025 | 1.44 s | Air wrench | pit | 0.80 | 1.70 | high |
| SFX/DR_SHRT1.RAW | 31848 | shop/26 | 22050 | 1.44 s | Wheel gun | shop-pitcrew | 0.80 | 1.57 | high |
| SFX/DR_SHRT2.RAW | 34623 | unused | 22050 | 1.57 s | Wheel gun 2 (unused) | shop-pitcrew | 0.67 | 1.38 | low |
| SFX/ENGINE1.RAW | 114865 | shop/15 | 22050 | 5.21 s | Engine 1 | engine | 0.85 | 1.54 | high |
| SFX/ENGINE2.RAW | 148878 | shop/16 | 22050 | 6.75 s | Engine 2 | engine | 1.00 | 3.56 | high |
| SFX/ENGINE3.RAW | 101518 | shop/17 | 22050 | 4.60 s | Engine 3 | engine | 1.00 | 2.98 | high |
| SFX/ENGINE4.RAW | 214786 | shop/18 | 22050 | 9.74 s | Engine 4 | engine | 0.83 | 1.38 | high |
| SFX/FRRRP.RAW | 8085 | shop/19 | 22050 | 0.37 s | Frrrp | engine | 0.70 | 1.90 | high |
| SFX/HEAVBRK.RAW | 37468 | shop/8 | 22050 | 1.70 s | Heavy braking | shop-brakes | 0.99 | 1.37 | high |
| SFX/LIGHT1.RAW | 10454 | race/3 | 11025 | 0.95 s | Start light (red) | countdown | 0.79 | 2.83 | high |
| SFX/LIGHT2.RAW | 14791 | race/5 | 11025 | 1.34 s | Start light (green) | countdown | 0.58 | 2.17 | high |
| SFX/LRGSHAT.RAW | 30172 | shop/13 | 22050 | 1.37 s | Large shatter | shop-brakes | 0.99 | 5.38 | high |
| SFX/NITRO.RAW | 4452 | race/11 | 11025 | 0.40 s | Nitro boost | pickup | 0.64 | 2.90 | high |
| SFX/ON_SNOW.RAW | 4874 | race/12 | 11025 | 0.44 s | Driving on snow | surface | 0.38 | 4.61 | medium |
| SFX/ON_WASTE.RAW | 7781 | race/13 | 11025 | 0.71 s | Driving on rough ground | surface | 0.94 | 3.64 | medium |
| SFX/OOOEEE.RAW | 29527 | shop/14 | 22050 | 1.34 s | Oooeee | shop-brakes | 0.89 | 1.40 | high |
| SFX/OPTION.RAW | 9940 | menu/1 | 11025 | 0.90 s | Menu option | ui | 0.48 | 2.83 | high |
| SFX/PARTS.RAW | 26545 | shop/10 | 22050 | 1.20 s | Falling parts | shop-brakes | 0.62 | 1.69 | high |
| SFX/PASSBY.RAW | 33596 | shop/7 | 22050 | 1.52 s | Pass-by | shop-brakes | 1.04 | 3.13 | high |
| SFX/PICKUPM.RAW | 6985 | race/17 | 11025 | 0.63 s | Money pickup | pickup | 0.49 | 2.39 | high |
| SFX/PICKUPN.RAW | 6985 | race/18 | 11025 | 0.63 s | Nitro pickup | pickup | 0.49 | 2.39 | high |
| SFX/POS1.RAW | 25948 | race/19 | 11025 | 2.35 s | Position 1st | result | 0.99 | 1.40 | medium |
| SFX/POS2.RAW | 12453 | race/20 | 11025 | 1.13 s | Position 2nd | result | 0.41 | 2.58 | medium |
| SFX/POS3.RAW | 23454 | race/21 | 11025 | 2.13 s | Position 3rd | result | 1.00 | 1.36 | medium |
| SFX/POS4.RAW | 18924 | race/22 | 11025 | 1.72 s | Position 4th | result | 0.95 | 1.50 | medium |
| SFX/POS5.RAW | 20991 | race/23 | 11025 | 1.90 s | Position 5th | result | 0.91 | 1.51 | medium |
| SFX/POS6.RAW | 13534 | race/24 | 11025 | 1.23 s | Position 6th | result | 0.87 | 2.06 | medium |
| SFX/POS7.RAW | 11536 | race/25 | 11025 | 1.05 s | Position 7th | result | 1.00 | 1.25 | medium |
| SFX/POS8.RAW | 32669 | race/26 | 11025 | 2.96 s | Position 8th | result | 0.87 | 1.91 | medium |
| SFX/RATCHET.RAW | 17330 | shop/24 | 22050 | 0.79 s | Ratchet | shop-mechanic | 0.80 | 1.33 | high |
| SFX/ROLL.RAW | 26906 | race/7 | 11025 | 2.44 s | Roll / tumble | collision | 1.00 | 4.81 | medium |
| SFX/SELECT.RAW | 6885 | menu/0 | 11025 | 0.62 s | Menu select | ui | 0.35 | 2.98 | high |
| SFX/SHRT1.RAW | 11271 | shop/11 | 22050 | 0.51 s | Crash 1 | shop-brakes | 0.99 | 1.28 | high |
| SFX/SHRT2.RAW | 6071 | shop/12 | 22050 | 0.28 s | Crash 2 | shop-brakes | 0.99 | 1.54 | high |
| SFX/SKID.RAW | 6592 | race/16 | 11025 | 0.60 s | Skid | surface | 0.29 | 1.50 | medium |
| SFX/SKIDSNOW.RAW | 7002 | unused | 11025 | 0.64 s | Skid on snow (unused) | surface | 0.41 | 1.64 | low |
| SFX/SNORE.RAW | 47269 | shop/25 | 22050 | 2.14 s | Snore | shop-pitcrew | 1.04 | 3.55 | high |
| SFX/SPANNER.RAW | 3770 | shop/22 | 22050 | 0.17 s | Spanner | shop-mechanic | 1.00 | 6.19 | high |
| SFX/SPANNER2.RAW | 4455 | shop/23 | 22050 | 0.20 s | Spanner 2 | shop-mechanic | 1.00 | 5.16 | high |
| SFX/SQUEAK2.RAW | 7722 | shop/21 | 22050 | 0.35 s | Squeak 2 | shop-mechanic | 0.98 | 2.33 | high |
| SFX/SQUEAK3.RAW | 3431 | shop/20 | 22050 | 0.16 s | Squeak 3 | shop-mechanic | 0.99 | 1.60 | high |
| SFX/SUPER.RAW | 6045 | shop/29 | 22050 | 0.27 s | Super | shop-pitcrew | 0.49 | 1.43 | high |
| SFX/TAKE.RAW | 6948 | shop/28 | 22050 | 0.32 s | Take | shop-pitcrew | 0.66 | 1.70 | high |
| SFX/THUD.RAW | 11026 | shop/30 | 22050 | 0.50 s | Thud | shop-pitcrew | 1.00 | 1.73 | high |
| SFX/TYRE1.RAW | 9269 | shop/3 | 22050 | 0.42 s | Tyre 1 | shop-tyres | 0.99 | 1.89 | high |
| SFX/TYRE2.RAW | 43584 | shop/4 | 22050 | 1.98 s | Tyre 2 | shop-tyres | 0.99 | 1.49 | high |
| SFX/TYRE3.RAW | 59954 | shop/5 | 22050 | 2.72 s | Tyre 3 | shop-tyres | 0.99 | 1.26 | high |
| SFX/TYRE4.RAW | 29732 | shop/6 | 22050 | 1.35 s | Tyre 4 | shop-tyres | 0.84 | 1.41 | high |
| SFX/WARNING.RAW | 7176 | race/27 | 11025 | 0.65 s | Warning | ui | 0.24 | 2.91 | medium |
| MENU.RAW | 61965 | unused | 11025 | 5.62 s | MENU.RAW (unused) | ui | 1.00 | 1.16 | low |
| TEST.RAW | 34084 | setup | 11025 | 3.09 s | Sound test | ui | 0.95 | 1.28 | medium |

PICKUPM.RAW and PICKUPN.RAW are byte-identical **[V]**.

## 2. HMI music

`TEST.HMP` and `TEST.HMI`.

Not used by the game **[V]**: no .HMP/.HMI name in NITRO.EXE (the SOS MIDI loader is linked but unused); the
setup utility SSETP.EXE plays `MIDITest = test.hmi` (SSETP.INI / SETUP.INI). TEST.HMP is the same song in the
older HMP container.

**Same song [V]**: all 1949 notes of TEST.HMP match a note of TEST.HMI with the same channel and key within
≤ 33 ms (4 ticks; the HMI version is re-quantised, e.g. note lengths 12 vs. 13 ticks). TEST.HMI has one extra
track (ch 13 "[GU]STAR THEME" = the GM/GUS copy of ch 1's FM-only "[F]STAR THEME"; in the HMP the single ch-1 track
plays on both). 57.2 s, 120 ticks/s, 12 parts: synth bass (prog 38, 440 notes), drums (ch 9, 525), overdriven guitar
(29, doubled on ch 2 [FM+GM] and ch 7 [GM only]), choir (52), synth strings (51), synth bass echo (38), metal pad (95),
reverse cymbal (119, no FM patch → silent on AdLib), lead synth brass (62) + an FM-only brass offset copy (62, ch 12).

### HMP layout (`HMIMIDIP013195`) **[V]** unless marked
```
0x000 char[14]  "HMIMIDIP013195"   (older files: "HMIMIDIP" + zeros, header 0x308 bytes instead of 0x388) [I]
0x020 u32       file length without the 13 trailing zero bytes (19056; file is 19069)
0x030 u32       number of tracks (13; track 0 is empty: just FF 2F)
0x034 u32       192   - not needed for timing [G: ticks per quarter of the authoring tool; D2X's hmp2mid
                        uses division 0xC0 with tempo 0x188000 µs, i.e. the same ≈120 ticks/s]
0x038 u32       120   = tick rate in Hz [V: max track length 6866 ticks / 120 = 57.2 s = header field 0x3C (57)]
0x03C u32       song length in seconds (57)
0x040 u32[16]   per-track priority (0 for track 0, 9 for the others) [I]
0x080 u32[32][5] per-track device list, 0-terminated: 0xA002 = OPL FM, 0xA000 = General MIDI
                (track 6 = GM only, track 12 = FM only)
0x388           tracks, back to back:
                  u32 track index, u32 chunk length (incl. this 12-byte header), u32 MIDI channel
                  data = { delta, event }*  until FF 2F 00
delta: HMP varint - 7 bits per byte, least significant group FIRST; the LAST byte has bit 7 SET
       (e.g. 0x8D = 13, 0x05 0x81 = 5 + (1<<7) = 133). Opposite of the SMF convention.
events: plain MIDI channel messages, running status allowed; FF meta (only FF 2F seen); F0 sysex not seen.
```
All 13 tracks end exactly at their chunk length; chunk lengths tile the file **[V]**. Controllers used: 1, 7, 10, 91, 93.

### HMI layout (`HMI-MIDISONG061595`) **[V]** for the fields used, others [?]
```
0x000 char[18] "HMI-MIDISONG061595"
0x0D4 u16      120 = tick rate in Hz (WildMIDI convention: bpm 120 with 60 ticks/quarter; same song length as HMP)
0x0E4 u16      track count (13)
0x0E8 u32      offset of the track offset table (0x172)       0x0F4 u32  0x1A6 (end of that table) [?]
0x0D2 u16 0x1E0, 0x0D6 u16 0x1DA, 0x0DC u16 0x1E3: small offsets into 0x1A6..0x1EB (branch/loop tables?) [?]
0x172 u32[n]   absolute offset of each track
track: 0x00 "HMI-MIDITRACK"   0x47 u16 track index   0x57 u32 header length = offset of the event data
       0x77 u16 9 (priority?)  0x79 u16 MIDI channel  0x99 u16[≤8] device list (0xA002 FM, 0xA000 GM,
       0xA00A GUS; 0-terminated - matches the "[FGU]" name prefixes)   0xB0.. FF 01 len "name"
data:  first delta, then { event, delta }*  until FF 2F
delta: standard SMF VLQ (big-endian groups, continuation bit set on all but the last byte)
note-on 9n kk vv is followed by a VLQ DURATION in ticks; there are no note-off messages
FE xx: HMI private events - FE 10: skip byte[4]+9 bytes; FE 15: skip 8; other FE: skip 4 (from WildMIDI; none
       occur in TEST.HMI). Controller 0x69 (105) = 1 at tick 0 on channel 0 of every track (HMI-specific) [?]
```
All 13 tracks parse to their next track offset with 0 bytes left over (the last has 16 trailing bytes) **[V]**.

`toStandardMidi(song, {device})` writes SMF type 1, division 60, tempo 500000 µs (= 120 ticks/s), a conductor track
plus one MTrk per HMI track (names kept, HMI private events dropped). Checked by re-walking the SMF and with Python
`mido`: type 1, 60 tpb, 14 tracks, 1949 (HMP) / 1961 (HMI) notes, length 57.22 / 57.19 s **[V]**.

## 3. Instrument banks

**[V]** `MELODIC.BNK` and `DRUM.BNK`.

Ad Lib Inc. **.BNK** format (not HMI's raw register layout): 5404 = 28 + 128×12 + 128×30.
```
header: u8 verMajor 0, u8 verMinor 0, char[6] "ADLIB-", u16 numUsed 127, u16 numInstruments 127,
        u32 nameOffset 0x1C, u32 dataOffset 0x61C, u8 pad[8]
names (12 bytes × 128):  u16 dataIndex (= record index), u8 flag, char[9] name
data  (30 bytes × 128):  u8 percussive (always 0), u8 voice (0),
        modulator[13], carrier[13]: ksl, mult, feedback, attack, sustainLevel, egType(1 = sustaining),
                                     decay, release, totalLevel, am, vib, ksr, connection
        u8 modWaveform, u8 carWaveform   (0-3, OPL2 waveforms)
```
* The banks are custom-made for the test song: MELODIC has 10 real patches (29 TCOVRDGT, 38 SYNBASS1, 48 STRINGS,
  49 SLOWSTR, 51 SYNSTR2, 52 CHOIR, 62 SYNBRAS1, 93 METALPAD, 95 SWEEPPAD, 103 STARTHEM), all others "Blank"
  (TL 63). DRUM is indexed by GM key: 36 Kick, 38 Snare, 42 clshat97, 45/47/48 Toms, 46 Opnhat96, 49/52/55/57 Crashcym.
* DRUM name-record `flag` = the MIDI note the patch is sounded at (Kick 35, Snare 60, Toms 48/51/54, hats 97/96 -
  matching the names "clshat97"/"Opnhat96"); MELODIC flag is 10 everywhere (unused?) **[I]**.
* Feedback/connection: the carrier's copy of `connection` is always the complement of the modulator's (256/256
  records) and the carrier's `feedback` byte is junk (6 or 62). We use the modulator bytes with connection 0 = FM,
  1 = additive **[I]**: every melodic patch then is FM with modulator TL 8-39 vs carrier TL 0-9 (the usual FM
  balance); only the three Tom patches become additive. (AdPlug's ROL/BNK reader inverts AdLib's `fm` flag; with
  that reading all melodic patches would be additive, which does not fit the TLs.)
* Song notes without a patch on FM: ch 5 prog 119 (3 notes), drum keys 69 (40 hits) and 43 (1) → silent on AdLib, as
  in the original driver presumably **[I]**.

## 4. Player and FM synth

`src/audio/fm-synth.js`, `src/audio/midi-player.js`.
Pure-JS 2-operator FM renderer at the OPL2 rate 49716 Hz, mono; `MidiPlayer.load()` renders the whole song in
0.5 s chunks (yielding to the event loop; ≈0.7 s CPU for the 58 s song in Node, ≈1.3 s wall-clock in headless Chrome) into one AudioBuffer;
play/pause/seek are buffer-source offsets; `activeNotes(t)` / `activeByChannel(t)` / `onnotes` expose the
sounding notes from the score for a piano roll; `notes` is the full note list.

Implemented: OPL2 MULT table, 4 waveforms on a 1024-entry sine table, phase modulation ±4 cycles at full modulator
level, feedback (prev+cur)·2^(fb−7) cycles, FM/additive, envelopes (exponential attack, dB-linear decay/release with
data-sheet times 2826 ms / 39280 ms at rate 1, KSR, SL 3 dB steps, EG type), TL 0.75 dB, KSL, AM 1 dB @ 3.7 Hz,
VIB 7 cents @ 6.1 Hz, 9-voice limit with stealing, program change, CC7/11/64/121/123, RPN 0 bend range, pitch bend,
velocity (GM 40·log10 curve), drums on ch 10 from DRUM.BNK at the bank's pitch. Track filter: only tracks whose device
list contains 0xA002 (the AdLib arrangement) by default.

Fidelity limits **[G]**: not bit-exact (no log-sin/exp tables, no 10-bit phase/13-bit output quantisation, no EG
counter granularity); HMI's own volume curve, voice-stealing priorities, AM/VIB depth (0xBD) and OPL3 stereo
panning (the configured MIDI device is SB16 = OPL3, ID 0xA009) are unknown - output is mono like an OPL2; no
rhythm-mode percussion (drums are 2-op melodic voices, which is what a 2-op DRUM.BNK implies); the 9-voice limit
steals ≈1350 voices over the song (max. 12 simultaneous score notes), mostly release tails.

Browser check (sound viewer, headless Chrome): the in-browser render of TEST.HMI (FM arrangement) has peak 0.599
(−4.4 dBFS), RMS 0.111 (−19.1 dBFS), 0 NaN, 0 clipped samples; TEST.HMP peak 0.630, RMS 0.113; the AudioContext clock
advances with the player position. Verified by rendering in Node (`tools/audio/render-song.mjs`): single-note F0 = expected ±1 % for all 6 used
programs (e.g. SYNBASS1 A2 110.7 Hz, SYNBRAS1 C4 261.7 Hz, STARTHEM C5 523.3 Hz); full song: peak 0.63 (no clipping),
RMS −30…−16 dBFS per second over the whole song, spectrogram shows harmonic notes, chords and drum transients.

## 5. Driver and config files
| File | What | Status |
|---|---|---|
| `HMIDRV.386` | HMI SOS **digital** driver library. The u32 at offset 0 is 0x33 in all three .386 libraries — **not** a record count (an earlier note said "count 51"). Records start at 0x2C with a 32-byte NUL-padded `name.com`; +36 u32 code length, +40 u32 device ID, then the driver code, whose first bytes hold the description ("HMI DMA Driver For Gravis Ultrasound", copyright, ^Z, device name "Gravis UltraSound 8 Mono"). A scan for the `name.com` headers finds **108** records / 90 device IDs (e.g. `gus8m.com` 0xE023, `sb168m.com` + `sw168m.com` 0xE015 = SB16 8-bit mono); 11 `tr*.com` records (IDs 0x1000–0x100D) carry no description. Drivers for SB / SB Pro / SB16 (8/16 bit, mono/stereo, record), ESS, Soundscape, GUS/GUS Max, InterWave, MS Sound System, Pro Audio Spectrum, Adlib Gold, Roland RAP-10, WaveJammer, Tempo, Yamaha, NV, Sound Source, internal speaker | [V] strings + name/length/ID fields; the remaining header fields [?] |
| `HMIMDRV.386` | HMI SOS **MIDI** driver library, same container, 8 records: fmmidi (OPL2, 0xA002), fmmidi3 (OPL3, 0xA009), awemidi (AWE32, 0xA008), nvmpu (0xA000), mpu401 (0xA001), mt32 (0xA004), gusmidi (0xA00A), intspkr (PC speaker, 0xA006); copyright 1993/1994/1996 Human Machine Interfaces | [V] |
| `HMIDET.386` | HMI SOS hardware **detection** drivers (same container, 89 records) | [V] |
| `HMISET.CFG` | read by NITRO.EXE at start-up, rewritten by the setup on the hard disk. The **CD copy is a template**: `[DIGITAL]` "No Digital Device", IRQ −1, DMA −1, port/ID 0xFFFFFFFF; `[MIDI]` "No MIDI Device", port/ID 0xFFFFFFFF. A configured install has e.g. `[DIGITAL]` Sound Blaster 16/AWE32, IRQ 7, DMA 1, port 0x220, ID 0xE015; `[MIDI]` Sound Blaster 16 (OPL3), port 0x388, ID 0xA009 | [V] |
| `SSETP.EXE/.INI`, `SETUP.INI` | "HMI Sound Operating System Setup Utility", (C) 1995 HMI; INI lists 20 digital and 14 MIDI devices with IDs (0xE000 SB … 0xE040 InterWave; 0xA001 MPU-401, 0xA002 OPL2, 0xA004 MT-32, 0xA008 AWE32, 0xA009 OPL3, 0xA00A GUS), test files test.raw / test.hmi / melodic.bnk / drum.bnk | [V] |
| `RM.DRV` | 16-bit real-mode code (starts `push bx/cx/dx/si/di/bp`) loaded by NITRO.EXE (string next to the HMI config strings); contains the strings of Peter Jones' 1993 "CD information reader" (MSCDEX queries) → the real-mode CD/MSCDEX helper, not an audio driver; see cd-audio.md / exe.md | [I] |

HMI SOS version **[I]**: SOS 4.x (1995-96): signatures `HMI-MIDISONG061595` (HMI song format of 15 Jun 1995) and
`HMI-DIGIPATCH102395` in NITRO.EXE, `HMIMIDIP013195` (31 Jan 1995) HMP, driver copyrights up to 1996, `.386`
driver libraries (SOS 4 style). No explicit version string was found.

## Unknowns
* Exact HMI FM driver behaviour (volume curve, voice priority/stealing, AM/VIB depth, OPL3 panning).
* HMI header fields 0xD2/0xD6/0xDC/0xF4 and controller 0x69; HMP field 0x34 (192).
* The meaning of MELODIC.BNK's name flag (10); what MENU.RAW was meant for; TEST.RAW's rate in the setup tool
  (assumed 11025).
