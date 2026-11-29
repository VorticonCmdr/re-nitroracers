//! Nitro Racers (1997) — in-browser reimplementation.
//!
//! Reads the original game data live - the CD image (game/CD/NITRO.bin: ISO9660 walked here) or a
//! folder holding the CD's files (see cd.rs) - and does LZSS + IFF/sprite/font/trackdata/path
//! decoding, plus car physics, AI and rendering, all in Rust/wasm.
//! Ground truth: docs/findings/*.md and the JS decoders in src/formats, src/cd.

use std::collections::BTreeMap;

mod cd;
mod fmt;
mod game;

use cd::Cd;
use game::Game;

// ---- pure-Rust trig (wasm32-unknown-unknown has no libm; keeps the module self-contained) ----
use core::f64::consts::PI;

pub(crate) fn sin(x: f64) -> f64 {
    // range-reduce to [-PI, PI]
    let mut y = x % (2.0 * PI);
    if y > PI { y -= 2.0 * PI; }
    if y < -PI { y += 2.0 * PI; }
    // Taylor to x^9 (accurate to ~1e-4 over [-PI,PI])
    let x2 = y * y;
    y * (1.0 - x2 / 6.0 * (1.0 - x2 / 20.0 * (1.0 - x2 / 42.0 * (1.0 - x2 / 72.0))))
}
pub(crate) fn cos(x: f64) -> f64 { sin(x + PI / 2.0) }

fn atan_unit(z: f64) -> f64 {
    // |z| <= 1 polynomial approximation of atan
    let z2 = z * z;
    z * (0.9998660 + z2 * (-0.3302995 + z2 * (0.1801410 + z2 * (-0.0851330 + z2 * 0.0208351))))
}
pub(crate) fn atan2(y: f64, x: f64) -> f64 {
    if x == 0.0 && y == 0.0 { return 0.0; }
    let ax = x.abs();
    let ay = y.abs();
    let a = if ax >= ay { atan_unit(ay / ax) } else { PI / 2.0 - atan_unit(ax / ay) };
    let a = if x < 0.0 { PI - a } else { a };
    if y < 0.0 { -a } else { a }
}

/// Everything lives in one global, single-threaded (wasm) state.
pub struct State {
    pub cd: Cd,
    pub game: Game,
    /// scratch buffer handed to JS for providing fetched bytes / reading results
    pub scratch: Vec<u8>,
    /// second buffer for the path that goes with a cd_provide_file call
    pub path_buf: Vec<u8>,
}

static mut STATE: Option<State> = None;

pub(crate) fn st() -> &'static mut State {
    unsafe {
        let s = &mut *core::ptr::addr_of_mut!(STATE);
        if s.is_none() {
            *s = Some(State {
                cd: Cd::new(),
                game: Game::new(),
                scratch: Vec::new(),
                path_buf: Vec::new(),
            });
        }
        s.as_mut().unwrap()
    }
}

// ---------------------------------------------------------------- memory ABI
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let s = st();
    s.scratch = vec![0u8; len];
    s.scratch.as_mut_ptr()
}

/// Pointer/len of the scratch buffer (JS writes fetched CD bytes here, then calls cd_provide_scratch).
#[no_mangle]
pub extern "C" fn scratch_ptr() -> *mut u8 { st().scratch.as_mut_ptr() }
#[no_mangle]
pub extern "C" fn scratch_len() -> usize { st().scratch.len() }

// ---------------------------------------------------------------- CD I/O ABI
/// JS asks what byte range is currently needed (set after a read miss).
#[no_mangle]
pub extern "C" fn cd_pending_off() -> u32 { st().cd.pending.map(|(o, _)| o).unwrap_or(0) }
#[no_mangle]
pub extern "C" fn cd_pending_len() -> u32 { st().cd.pending.map(|(_, l)| l).unwrap_or(0) }

/// JS supplies raw bytes for an aligned CD range (off/len multiples of 2352).
#[no_mangle]
pub extern "C" fn cd_provide(off: u32, ptr: *const u8, len: u32) {
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
    st().cd.provide(off, bytes);
}

/// Switch the data source: 0 = raw CD image (byte ranges), 1 = folder (whole files by path).
#[no_mangle]
pub extern "C" fn cd_set_folder(on: u32) { st().cd.folder = on != 0; }

/// Folder mode: the path wanted by the last miss (upper case, '/' separated; not NUL terminated).
#[no_mangle]
pub extern "C" fn cd_pending_path_ptr() -> *const u8 {
    st().cd.pending_path.as_ref().map(|p| p.as_ptr()).unwrap_or(core::ptr::null())
}
#[no_mangle]
pub extern "C" fn cd_pending_path_len() -> u32 { st().cd.pending_path.as_ref().map(|p| p.len() as u32).unwrap_or(0) }

/// Folder mode: buffer JS writes a path into before cd_provide_file (separate from the data scratch).
#[no_mangle]
pub extern "C" fn cd_path_buf(len: usize) -> *mut u8 {
    let s = st();
    s.path_buf = vec![0u8; len];
    s.path_buf.as_mut_ptr()
}

/// Folder mode: JS supplies the whole file for the path in the path buffer; found = 0 means it does not exist.
#[no_mangle]
pub extern "C" fn cd_provide_file(ptr: *const u8, len: u32, found: u32) {
    let s = st();
    let path = String::from_utf8_lossy(&s.path_buf).into_owned();
    if found != 0 {
        let bytes = if len == 0 { &[][..] } else { unsafe { std::slice::from_raw_parts(ptr, len as usize) } };
        s.cd.provide_file(&path, Some(bytes));
    } else {
        s.cd.provide_file(&path, None);
    }
}

// ---------------------------------------------------------------- track load
/// Load everything for a track (1..30). 0 = ready, 1 = need bytes (fetch pending range, call again), 2 = error.
#[no_mangle]
pub extern "C" fn load_track(track: u32) -> i32 {
    let s = st();
    match s.game.load(&mut s.cd, track) {
        Ok(true) => 0,
        Ok(false) => 1, // miss, pending set
        Err(_) => 2,
    }
}

/// Load a track preview picture (PREnn.LB_) into the preview buffer. Same protocol as load_track.
#[no_mangle]
pub extern "C" fn load_preview(track: u32) -> i32 {
    let s = st();
    match s.game.load_preview(&mut s.cd, track) {
        Ok(true) => 0,
        Ok(false) => 1,
        Err(_) => 2,
    }
}
#[no_mangle]
pub extern "C" fn preview_ptr() -> *const u8 { st().game.preview.as_ptr() }
#[no_mangle]
pub extern "C" fn preview_w() -> u32 { st().game.preview_w }
#[no_mangle]
pub extern "C" fn preview_h() -> u32 { st().game.preview_h }

// ------------------------------------------------- menu / ending screen ABI
/// Decode one of the game's own screens (SCREEN_FILES index). Same protocol as load_track.
#[no_mangle]
pub extern "C" fn load_screen(id: u32) -> i32 {
    let s = st();
    match s.game.load_screen(&mut s.cd, id) {
        Ok(true) => 0,
        Ok(false) => 1,
        Err(_) => 2,
    }
}
#[no_mangle]
pub extern "C" fn screen_ptr() -> *const u8 { st().game.screen.as_ptr() }
#[no_mangle]
pub extern "C" fn screen_w() -> u32 { st().game.screen_w }
#[no_mangle]
pub extern "C" fn screen_h() -> u32 { st().game.screen_h }
/// Draw the ASCII string currently in `scratch` onto the loaded screen with the MENU font.
#[no_mangle]
pub extern "C" fn screen_text(x: i32, y: i32, color: u32, centre: u32, font: u32) {
    let s = st();
    let text = s.scratch.clone();
    s.game.draw_screen_text(&text, x, y, color, centre, font);
}
/// Pixel width of the string in `scratch` in screen font `font` (0 MENU, 1 STANDARD, 2 SHOP).
#[no_mangle]
pub extern "C" fn screen_text_width(font: u32) -> i32 { let s = st(); s.game.screen_text_width(&s.scratch, font) }
/// Load sprite set `set` (0 RACEP, 1-6 the shop panel files). 0 ok, 1 CD bytes pending, 2 error.
#[no_mangle]
pub extern "C" fn load_screen_sprites(set: u32) -> i32 {
    let s = st();
    match s.game.load_screen_sprites(&mut s.cd, set) { Ok(true) => 0, Ok(false) => 1, Err(_) => 2 }
}
/// Draw frame `frame` of sprite set `set` on the current screen, top-left at (x,y).
#[no_mangle]
pub extern "C" fn screen_sprite(set: u32, frame: u32, x: i32, y: i32) { st().game.draw_screen_sprite(set, frame, x, y); }

// ------------------------------------------------- LPF animation ABI
/// Load ANIMS/<name>.AN_ by ANIM_FILES index. Same protocol as load_track.
#[no_mangle]
pub extern "C" fn load_anim(id: u32) -> i32 {
    let s = st();
    match s.game.load_anim(&mut s.cd, id) {
        Ok(true) => 0,
        Ok(false) => 1,
        Err(_) => 2,
    }
}
#[no_mangle]
pub extern "C" fn anim_next() -> i32 { st().game.anim_next() }
#[no_mangle]
pub extern "C" fn anim_reset() { st().game.anim_reset(); }
#[no_mangle]
pub extern "C" fn anim_rgba_ptr() -> *const u8 { st().game.anim_rgba.as_ptr() }
#[no_mangle]
pub extern "C" fn anim_w() -> u32 { st().game.anim_w() }
#[no_mangle]
pub extern "C" fn anim_h() -> u32 { st().game.anim_h() }
#[no_mangle]
pub extern "C" fn anim_frames() -> u32 { st().game.anim_frames() }
#[no_mangle]
pub extern "C" fn anim_fps() -> u32 { st().game.anim_fps() }
/// Composite the current anim frame into the loaded screen at (x,y), index 0 transparent.
#[no_mangle]
pub extern "C" fn overlay_anim_on_screen(x: i32, y: i32, transparent: u32, clip_w: u32, clip_h: u32) { st().game.overlay_anim_on_screen(x, y, transparent, clip_w, clip_h); }

// ---------------------------------------------------------------- race ABI
#[no_mangle]
pub extern "C" fn start_race(player_slot: u32, laps_override: i32, p2_slot: i32) {
    st().game.start_race(player_slot, laps_override, p2_slot);
}
#[no_mangle]
pub extern "C" fn tick(dt_ms: f64, input1: u32, input2: u32) { st().game.tick(dt_ms, input1, input2); }
#[no_mangle]
pub extern "C" fn render() { st().game.render(); }
#[no_mangle]
pub extern "C" fn fb_ptr() -> *const u8 { st().game.fb.as_ptr() }
#[no_mangle]
pub extern "C" fn fb_w() -> u32 { st().game.view_w as u32 }
#[no_mangle]
pub extern "C" fn fb_h() -> u32 { st().game.view_h as u32 }
#[no_mangle]
pub extern "C" fn set_view_mode(mode: u32) { st().game.set_view_mode(mode); }

// race status getters for the HTML shell
#[no_mangle]
pub extern "C" fn race_phase() -> i32 { st().game.phase as i32 }
#[no_mangle]
pub extern "C" fn player_lap() -> i32 { st().game.player_lap() }
#[no_mangle]
pub extern "C" fn total_laps() -> i32 { st().game.laps as i32 }
#[no_mangle]
pub extern "C" fn player_place() -> i32 { st().game.player_place() }
#[no_mangle]
pub extern "C" fn num_players() -> u32 { st().game.num_players() }
#[no_mangle]
pub extern "C" fn p2_lap() -> i32 { st().game.p2_lap() }
#[no_mangle]
pub extern "C" fn p2_place() -> i32 { st().game.p2_place() }
#[no_mangle]
pub extern "C" fn p2_speed() -> i32 { st().game.p2_speed() }
#[no_mangle]
pub extern "C" fn p2_nitro() -> i32 { st().game.p2_nitro() }
#[no_mangle]
pub extern "C" fn p2_damage() -> i32 { st().game.p2_damage() }
#[no_mangle]
pub extern "C" fn p2_pit() -> i32 { st().game.p2_pit() }
#[no_mangle]
pub extern "C" fn car_count() -> i32 { st().game.cars.len() as i32 }
#[no_mangle]
pub extern "C" fn car_place(i: u32) -> i32 { st().game.car_place(i as usize) }
#[no_mangle]
pub extern "C" fn car_slot(i: u32) -> i32 { st().game.car_slot(i as usize) }
#[no_mangle]
pub extern "C" fn car_is_player(i: u32) -> i32 { st().game.car_is_player(i as usize) }
#[no_mangle]
pub extern "C" fn car_lap(i: u32) -> i32 { st().game.car_lap(i as usize) }
#[no_mangle]
pub extern "C" fn car_time_ms(i: u32) -> i32 { st().game.car_time_ms(i as usize) }
#[no_mangle]
pub extern "C" fn car_best_lap_ms(i: u32) -> i32 { st().game.car_best_lap_ms(i as usize) }
#[no_mangle]
pub extern "C" fn car_livery(i: u32) -> i32 { st().game.car_livery(i as usize) }
#[no_mangle]
pub extern "C" fn car_x(i: u32) -> i32 { st().game.car_x(i as usize) }
#[no_mangle]
pub extern "C" fn car_y(i: u32) -> i32 { st().game.car_y(i as usize) }
#[no_mangle]
pub extern "C" fn car_cp(i: u32) -> i32 { st().game.car_cp(i as usize) }
#[no_mangle]
pub extern "C" fn car_sector(i: u32) -> i32 { st().game.car_sector(i as usize) }
#[no_mangle]
pub extern "C" fn cd_music_code() -> i32 { st().game.music_code }
// ---------------------------------------------------------------- shop ABI
#[no_mangle]
pub extern "C" fn load_shop_text(lang: u32) -> i32 {
    let s = st();
    match s.game.load_shop_text(&mut s.cd, lang) {
        Ok(true) => 0,
        Ok(false) => 1,
        Err(_) => 2,
    }
}
#[no_mangle]
pub extern "C" fn shop_text_ptr() -> *const u8 { st().game.shop_text.as_ptr() }
#[no_mangle]
pub extern "C" fn shop_text_len() -> usize { st().game.shop_text.len() }
#[no_mangle]
pub extern "C" fn set_upgrades(engine: u32, mechanic: u32, brakes: u32, tyres: u32, pitcrew: u32) {
    st().game.set_upgrades(engine, mechanic, brakes, tyres, pitcrew);
}
#[no_mangle]
pub extern "C" fn set_difficulty(d: u32) { st().game.set_difficulty(d); }

#[no_mangle]
pub extern "C" fn countdown_val() -> i32 { st().game.countdown_val() }
#[no_mangle]
pub extern "C" fn player_speed() -> i32 { st().game.player_speed() }
#[no_mangle]
pub extern "C" fn player_nitro() -> i32 { st().game.player_nitro() }
#[no_mangle]
pub extern "C" fn player_pickup_money() -> i32 { st().game.pickup_money as i32 }
#[no_mangle]
pub extern "C" fn player_pit() -> i32 { st().game.player_pit() }
#[no_mangle]
pub extern "C" fn player_damage() -> i32 { st().game.player_damage() }

// ---------------------------------------------------------------- SFX ABI
#[no_mangle]
pub extern "C" fn sfx_count() -> i32 { st().game.sfx_data.len() as i32 }
#[no_mangle]
pub extern "C" fn sfx_ptr(id: u32) -> *const u8 {
    st().game.sfx_data.get(id as usize).map(|v| v.as_ptr()).unwrap_or(core::ptr::null())
}
#[no_mangle]
pub extern "C" fn sfx_len(id: u32) -> usize {
    st().game.sfx_data.get(id as usize).map(|v| v.len()).unwrap_or(0)
}
/// Pop the next queued one-shot sound id, or -1 if the queue is empty.
#[no_mangle]
pub extern "C" fn sfx_poll() -> i32 {
    st().game.sfx_events.pop().map(|v| v as i32).unwrap_or(-1)
}
/// Bitmask of continuous-loop sounds active for the player (1=skid 2=brakes 4=on_snow 8=on_waste).
#[no_mangle]
pub extern "C" fn sfx_loops() -> u32 { st().game.sfx_loops }

// test/diagnostic getters (used by the node harness)
#[no_mangle]
pub extern "C" fn dbg_u32(which: u32) -> u32 { st().game.dbg(which) }

/// A tiny BTreeMap helper used by several modules (cache keyed by sector LBA).
pub(crate) type SecMap = BTreeMap<u32, Box<[u8; 2352]>>;

#[no_mangle]
pub extern "C" fn dbg_finish() { st().game.phase = game::Phase::Finished; }
