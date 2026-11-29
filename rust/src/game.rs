//! Race: asset loading, car physics, AI racing lines and rendering into an RGBA framebuffer.
//! Physics/world rules follow docs/findings/tracks.md and exe.md (DATA layers, surfaces, masks,
//! checkpoints, start grid, racing-line schedule).

use crate::cd::{Cd, Miss};
use crate::fmt::{self, ExeTables, Font, Iff, SpriteSet};
use crate::{atan2, cos, sin};
use core::f64::consts::PI;

pub const W: usize = 640;
pub const H: usize = 480;
const SCROLL_W: usize = 320; // scrolling viewport (shown at 2x)
const SCROLL_H: usize = 240;
const GRID_W: usize = 160;

// DATA layer offsets within the 96000-byte grid
const L_SPRITE: usize = 0;
const L_SURFACE: usize = 1;
const L_LEVEL: usize = 2;
const L_WALL: usize = 3;
const LAYER: usize = GRID_W * 120; // 19200

// laps per track (exe.md §3)
const LAPS: [i32; 30] = [
    6, 4, 6, 8, 6, 6, 15, 6, 6, 8, 8, 6, 5, 8, 6, 6, 6, 6, 5, 6, 6, 6, 6, 7, 6, 6, 7, 6, 6, 4,
];
// per-track race CD code (exe.md §3); CD audio track = code + 1
const CD_CODE: [i32; 30] = [
    14, 6, 2, 12, 12, 15, 6, 1, 11, 2, 5, 8, 8, 2, 6, 11, 14, 15, 9, 7, 1, 7, 11, 12, 9, 15, 14, 1, 5, 8,
];
const TRACKS_WITH_CAR_BANKS: [u32; 14] = [3, 4, 8, 9, 12, 13, 15, 16, 17, 19, 20, 24, 26, 29];

// Race SFX bank (SFX/*.RAW, 8-bit unsigned mono @ 11025 Hz; exe.md §5). IDs are our own ordering.
const SFX_FILES: [&str; 23] = [
    "LIGHT1", "LIGHT2", "CARCOLLT", "BARRIER2", "BACKHIT", "PICKUPM", "PICKUPN", "NITRO",
    "SKID", "BRAKES", "ON_SNOW", "ON_WASTE", "DRILL", "BRK_SNOW",
    "POS1", "POS2", "POS3", "POS4", "POS5", "POS6", "POS7", "POS8", "WARNING",
];
const SFX_LIGHT1: u8 = 0;
const SFX_LIGHT2: u8 = 1;
const SFX_CARCOLLT: u8 = 2;
const SFX_BARRIER2: u8 = 3;
const SFX_PICKUPM: u8 = 5;
const SFX_PICKUPN: u8 = 6;
const SFX_DRILL: u8 = 12;
const SFX_POS1: u8 = 14;
// continuous-loop bits returned by sfx_loops(): skid, brakes, on_snow, on_waste
const LOOP_SKID: u32 = 1;
const LOOP_BRAKES: u32 = 2;
const LOOP_ON_SNOW: u32 = 4;
const LOOP_ON_WASTE: u32 = 8;

// built-in start grid copy (track.js GRID) used when the EXE isn't available
const GRID: [[(u16, u16, u8); 8]; 30] = include!("grid.in");

#[derive(Clone, Copy, PartialEq)]
pub enum Phase { Loading = 0, Countdown = 1, Racing = 2, Finished = 3 }

struct Wp { x: i32, y: i32, speed: i32 }

pub struct Car {
    x: f64, y: f64,
    dir: f64,        // heading in step units [0,32); 0 = south, clockwise
    speed: f64,      // px/s (can be slightly negative for reverse)
    livery: usize,
    level: u8,       // 0 ground, 1 upper
    cp: u8,          // next expected checkpoint value, starts 0xF6
    lap: i32,
    sector: i32,     // layer-3 lap sector (0..) for ranking
    is_player: bool,
    ctrl: u8,        // which human input drives this car (0 = P1, 1 = P2); unused for AI
    slot: usize,
    // AI
    line: usize,
    wp: usize,
    ai_lap: usize,
    finished: bool,
    place: i32,
    stuck: f64,
    escape: f64,
    nitro: f64,      // remaining nitro-boost time (s)
    pit: f64,        // >0 while serviced in a pit stall (player only)
    pit_cd: f64,     // cooldown so leaving a stall doesn't re-trigger
    damage: f64,     // accumulated damage 0..1 (slows the car; repaired in the pits)
    finish_order: i32, // 1.. in the order cars took the flag (0 = still racing)
    finish_ms: f64,    // race clock when this car finished (<0 = no time)
    best_lap_ms: f64,  // fastest completed lap (<0 = none)
    lap_t0: f64,       // race clock at the start of the current lap
}

struct Pickup {
    x: f64, y: f64,
    kind: u8,        // 0 = nitro (red), 1 = money (blue)
    active: bool,
    respawn: f64,
}

// An animated scenery object from CROWDnn.SP_ (spectators / flags / machinery), placed
// track-side. Placement isn't decoded in the originals, so positions are an approximation
// (offset off the racing line, like the pickups) — documented in README.
struct CrowdObj {
    x: f64, y: f64,
    run_start: usize, // first frame of this object's animation run
    run_len: usize,   // frames in the run (1 = static)
    phase: usize,     // per-object animation offset
}

// PICTURES/*.LB_ screens the engine renders for the game's own menu/ending art.
const SCREEN_FILES: [&str; 12] = [
    "MAIN", "TITLE", "RACE_P", "OVER_P", "CONGRATU", "EASY", "GAMEOVER", "SHOP", "OPTIONS", "NAMES", "CONTROL", "SINGLE",
];

// ANIMS/*.AN_ DeluxePaint clips (GAMEWON ending + the shop upgrade previews). Order = anim id.
// Sprite sets drawn on the menu screens: livery portraits for the placings, then the six shop
// panel files (buttons 0-11, four 201x139 level pictures 12-15, YES/NO 16-19; sprites.md).
const SCREEN_SPRITES: [&str; 7] = ["RACEP", "PITCREW", "MECHANIC", "ENGINE", "BRAKES", "TYRE", "DONE"];
const ANIM_FILES: [&str; 24] = [
    "GAMEWON", "DONE", "CONTROL", "TITLE",
    "PITCREW1", "PITCREW2", "PITCREW3", "PITCREW4",
    "MECHANI1", "MECHANI2", "MECHANI3", "MECHANI4",
    "ENGINE1", "ENGINE2", "ENGINE3", "ENGINE4",
    "BRAKES1", "BRAKES2", "BRAKES3", "BRAKES4",
    "TYRE1", "TYRE2", "TYRE3", "TYRE4",
];

pub struct Game {
    pub fb: Vec<u8>,          // output framebuffer JS reads (view_w x view_h)
    scene: Vec<u8>,          // full 640x480 scene rendered each frame
    pub view_w: usize,
    pub view_h: usize,
    view_mode: u8,           // 0 = whole track, 1 = scrolling (player-centred zoom)
    cam_x: i32,
    cam_y: i32,
    // shared, loaded once
    exe: Option<ExeTables>,
    cardd: Option<SpriteSet>,
    carbank: Option<SpriteSet>,
    carbank_v: usize, // CARnn variants = frames/256 (0 if no bank)
    motion_rot: [f64; 8], // MOTION slot rotation (rad) applied to movement on layer-0 zones 1..4
    pickups_sp: Option<SpriteSet>, // shared PICKUPS.SP_
    pitmen: Option<SpriteSet>,     // shared PITMEN.SP_ (pit crew)
    traf: Option<SpriteSet>,       // per-track start-light gantry TRAFnn.SP_
    crowd: Option<SpriteSet>,      // per-track animated scenery CROWDnn.SP_
    crowd_objs: Vec<CrowdObj>,     // placed crowd/scenery objects for the current track
    menu_font: Option<Font>,       // FONTS/MENU.FN_ for the menu/ending screens
    std_font: Option<Font>,        // FONTS/STANDARD.FN_ (small; controls/names screens)
    shop_font: Option<Font>,       // FONTS/SHOP.FN_ (placings + shop screens)
    screen_sp: Vec<Option<SpriteSet>>, // sprites drawn on the menu screens, by SCREEN_SPRITES index
    race_ms: f64,                  // race clock (ms since GO)
    finish_seq: i32,               // cars that have taken the flag so far
    ai_speed: f64,                 // AI top-speed/accel multiplier set by difficulty
    // the game's own menu/ending screen rendered into an RGBA buffer JS reads
    pub screen: Vec<u8>,
    pub screen_w: u32,
    pub screen_h: u32,
    screen_pal: [u8; 768],
    // LPF animation playback (GAMEWON ending + shop upgrade clips)
    anim: Option<fmt::Anim>,
    anim_fb: Vec<u8>,          // w*h palette indices (persistent, deltas accumulate)
    pub anim_rgba: Vec<u8>,    // current frame as RGBA (JS reads this)
    anim_rec: usize,           // next record index to decode
    anim_frame: i32,           // current displayed frame (-1 = none yet)
    anim_id: i32,              // currently loaded ANIM_FILES index (-1 = none)
    pub sfx_data: Vec<Vec<u8>>,        // raw PCM for each SFX id (shared, loaded once)
    pub sfx_events: Vec<u8>,           // one-shot sound ids queued this tick (drained by JS)
    pub sfx_loops: u32,                // continuous-loop bitmask for the player
    sfx_cd: [f64; 4],              // cooldowns: 0=collision 1=barrier 2/3 reserved
    last_place: i32,
    last_light: i32,
    ingame: Option<Font>,
    // current track
    pub loaded_track: u32,
    bg: Option<Iff>,
    mask: Option<Vec<u8>>,
    data: Option<Vec<u8>>,
    paths: Vec<Vec<Wp>>,
    palette: [u8; 768],
    bg_rgba: Vec<u8>,
    cycles: Vec<fmt::Crng>, // active colour-cycle ranges on this track
    has_cycle: bool,
    cp_centroid: [(f64, f64); 10], // checkpoints 0xF6..0xFF
    // loading staging (raw decoded files kept until finalize)
    s_bg: Option<Vec<u8>>,
    s_mask: Option<Vec<u8>>,
    s_data: Option<Vec<u8>>,
    s_paths: Vec<Option<Vec<u8>>>,
    s_motion: Vec<Option<Vec<u8>>>,
    // preview
    pub preview: Vec<u8>,
    pub preview_w: u32,
    pub preview_h: u32,
    prev_track: u32,

    // race state
    pub cars: Vec<Car>,
    pickups: Vec<Pickup>,
    pub pickup_money: i64, // money the player has collected this race (blue pickups)
    skid: Vec<u8>,         // persistent skid-mark intensity, W*H
    cp_finish: (f64, f64), // finish-line centroid (for the start-light gantry)
    anim_time: f64,
    pub phase: Phase,
    pub laps: i32,
    pub music_code: i32,
    countdown: f64,
    finish_counter: i32,
    cur_track: u32,
    player_idx: usize,
    player2_idx: usize,  // second local player (split-screen); == player_idx when single
    num_players: u8,
    // shop
    pub shop_text: Vec<u8>, // LANGUAGE/SHOPxxx.TXT, raw CP437 (20 CRLF lines)
    // player upgrade multipliers (applied in update_car)
    up_speed: f64,
    up_accel: f64,
    up_brake: f64,
    up_grip: f64,
}

type GR = Result<bool, ()>; // Ok(true)=ready, Ok(false)=miss, Err=fatal

// read+lz a file into an Option staging slot; miss -> return Ok(false); not found -> Err
macro_rules! stage_lz {
    ($self:ident, $cd:ident, $slot:expr, $path:expr) => {
        if $slot.is_none() {
            match $cd.read_lz($path) {
                Ok(Some(b)) => $slot = Some(b),
                Ok(None) => return Err(()),
                Err(Miss) => return Ok(false),
            }
        }
    };
}

impl Game {
    pub fn new() -> Self {
        Game {
            fb: vec![0u8; W * H * 4],
            scene: vec![0u8; W * H * 4],
            view_w: W, view_h: H, view_mode: 0, cam_x: 0, cam_y: 0,
            exe: None, cardd: None, carbank: None, carbank_v: 0, motion_rot: [0.0; 8],
            pickups_sp: None, pitmen: None, traf: None,
            crowd: None, crowd_objs: Vec::new(), menu_font: None, std_font: None, shop_font: None, screen_sp: (0..SCREEN_SPRITES.len()).map(|_| None).collect(), race_ms: 0.0, finish_seq: 0, ai_speed: 1.0,
            screen: vec![0u8; 0], screen_w: 0, screen_h: 0, screen_pal: [0u8; 768],
            anim: None, anim_fb: Vec::new(), anim_rgba: Vec::new(), anim_rec: 0, anim_frame: -1, anim_id: -1,
            sfx_data: Vec::new(), sfx_events: Vec::new(), sfx_loops: 0, sfx_cd: [0.0; 4],
            last_place: 0, last_light: 0, ingame: None,
            loaded_track: 0,
            bg: None, mask: None, data: None, paths: Vec::new(),
            palette: [0u8; 768], bg_rgba: vec![0u8; W * H * 4],
            cycles: Vec::new(), has_cycle: false,
            cp_centroid: [(0.0, 0.0); 10],
            s_bg: None, s_mask: None, s_data: None, s_paths: vec![None; 8], s_motion: vec![None; 8],
            preview: vec![0u8; 0], preview_w: 0, preview_h: 0, prev_track: 0,
            cars: Vec::new(), pickups: Vec::new(), pickup_money: 0,
            skid: vec![0u8; W * H], cp_finish: (0.0, 0.0), anim_time: 0.0,
            phase: Phase::Loading, laps: 6, music_code: 0,
            countdown: 0.0, finish_counter: 0, cur_track: 0, player_idx: 0, player2_idx: 0, num_players: 1,
            shop_text: Vec::new(),
            up_speed: 1.0, up_accel: 1.0, up_brake: 1.0, up_grip: 1.0,
        }
    }

    /// Load the shop description text (LANGUAGE/SHOP<lang>.TXT) into shop_text. lang: 0=EN,1=FR,2=DE,3=IT,4=ES.
    pub fn load_shop_text(&mut self, cd: &mut Cd, lang: u32) -> GR {
        let file = ["SHOPENG", "SHOPFRE", "SHOPGER", "SHOPITA", "SHOPSPA"][(lang as usize).min(4)];
        match cd.read_file(&format!("LANGUAGE/{}.TXT", file)) {
            Ok(Some(b)) => { self.shop_text = b; Ok(true) }
            Ok(None) => Err(()),
            Err(Miss) => Ok(false),
        }
    }

    /// Apply the player's upgrade levels (0..4 each) as physics multipliers. Pit crew has no
    /// pit-stop effect here, so it folds into a small acceleration bonus. (Exact upgrade→physics
    /// mapping is an open question in the findings; these are a documented interpretation.)
    pub fn set_upgrades(&mut self, engine: u32, mechanic: u32, brakes: u32, tyres: u32, pitcrew: u32) {
        let l = |v: u32| v.min(4) as f64;
        self.up_speed = 1.0 + 0.06 * l(engine);
        self.up_accel = 1.0 + 0.08 * l(mechanic) + 0.03 * l(pitcrew);
        self.up_brake = 1.0 + 0.10 * l(brakes);
        self.up_grip = 1.0 + 0.06 * l(tyres);
    }

    /// Difficulty 0=Easy, 1=Normal, 2=Hard: scales the AI cars' top speed/acceleration.
    /// (The exact original AI scaling isn't decoded; these are a documented interpretation.)
    pub fn set_difficulty(&mut self, d: u32) {
        self.ai_speed = match d { 0 => 0.82, 2 => 1.14, _ => 1.0 };
    }

    fn id(n: u32) -> String { format!("{:02}", n) }

    // ---- shared assets ----
    fn ensure_shared(&mut self, cd: &mut Cd, track: u32) -> GR {
        if self.exe.is_none() {
            match cd.read_file("NITRO.EXE") {
                Ok(Some(b)) => self.exe = fmt::read_exe_tables(&b),
                Ok(None) => {}
                Err(Miss) => return Ok(false),
            }
        }
        if self.cardd.is_none() {
            match cd.read_lz("SPRITES/CARDD.SP_") {
                Ok(Some(b)) => self.cardd = fmt::parse_sprites(b),
                Ok(None) => return Err(()),
                Err(Miss) => return Ok(false),
            }
        }
        if self.ingame.is_none() {
            match cd.read_lz("FONTS/INGAME.FN_") {
                Ok(Some(b)) => self.ingame = fmt::parse_font(b),
                Ok(None) => return Err(()),
                Err(Miss) => return Ok(false),
            }
        }
        if self.menu_font.is_none() {
            match cd.read_lz("FONTS/MENU.FN_") {
                Ok(Some(b)) => self.menu_font = fmt::parse_font(b),
                Ok(None) => {}
                Err(Miss) => return Ok(false),
            }
        }
        if self.pickups_sp.is_none() {
            match cd.read_lz("SPRITES/PICKUPS.SP_") {
                Ok(Some(b)) => self.pickups_sp = fmt::parse_sprites(b),
                Ok(None) => {}
                Err(Miss) => return Ok(false),
            }
        }
        if self.pitmen.is_none() {
            match cd.read_lz("SPRITES/PITMEN.SP_") {
                Ok(Some(b)) => self.pitmen = fmt::parse_sprites(b),
                Ok(None) => {}
                Err(Miss) => return Ok(false),
            }
        }
        if self.sfx_data.is_empty() {
            let mut data = Vec::with_capacity(SFX_FILES.len());
            for name in SFX_FILES.iter() {
                match cd.read_file(&format!("SFX/{}.RAW", name)) {
                    Ok(Some(b)) => data.push(b),
                    Ok(None) => data.push(Vec::new()),
                    Err(Miss) => return Ok(false),
                }
            }
            self.sfx_data = data;
        }
        // per-track start-light gantry
        if self.traf.is_none() {
            match cd.read_lz(&format!("SPRITES/TRAF{}.SP_", Self::id(track))) {
                Ok(Some(b)) => self.traf = fmt::parse_sprites(b),
                Ok(None) => self.traf = None,
                Err(Miss) => return Ok(false),
            }
        }
        // per-track animated scenery (spectators, flags, machinery)
        if self.crowd.is_none() {
            match cd.read_lz(&format!("SPRITES/CROWD{}.SP_", Self::id(track))) {
                Ok(Some(b)) => self.crowd = fmt::parse_sprites(b),
                Ok(None) => self.crowd = None,
                Err(Miss) => return Ok(false),
            }
        }
        // per-track car bank (tilted cars) if present
        if TRACKS_WITH_CAR_BANKS.contains(&track) {
            if self.carbank.is_none() || self.cur_track != track {
                match cd.read_lz(&format!("SPRITES/CAR{}.SP_", Self::id(track))) {
                    Ok(Some(b)) => self.carbank = fmt::parse_sprites(b),
                    Ok(None) => self.carbank = None,
                    Err(Miss) => return Ok(false),
                }
            }
        } else {
            self.carbank = None;
        }
        self.carbank_v = self.carbank.as_ref().map(|c| c.frames.len() / 256).unwrap_or(0);
        Ok(true)
    }

    pub fn load(&mut self, cd: &mut Cd, track: u32) -> GR {
        if self.loaded_track == track {
            return Ok(true);
        }
        if self.cur_track != track {
            // new track: reset staging
            self.s_bg = None; self.s_mask = None; self.s_data = None;
            self.s_paths = vec![None; 8];
            self.s_motion = vec![None; 8];
            self.bg = None; self.mask = None; self.data = None; self.paths.clear();
            self.carbank = None; self.traf = None; self.crowd = None;
            self.cur_track = track;
        }
        match self.ensure_shared(cd, track)? {
            true => {}
            false => return Ok(false),
        }
        let id = Self::id(track);
        {
            let mut s = self.s_bg.take();
            stage_lz!(self, cd, s, &format!("TRACKS/TRACK{}.LB_", id));
            self.s_bg = s;
        }
        {
            let mut s = self.s_mask.take();
            stage_lz!(self, cd, s, &format!("MASKS/TRACK{}M.LB_", id));
            self.s_mask = s;
        }
        {
            let mut s = self.s_data.take();
            stage_lz!(self, cd, s, &format!("DATA/TRACK{}.DA_", id));
            self.s_data = s;
        }
        for k in 0..8 {
            if self.s_paths[k].is_none() {
                match cd.read_lz(&format!("PATHS/P_{}_0{}.BI_", id, k)) {
                    Ok(Some(b)) => self.s_paths[k] = Some(b),
                    Ok(None) => self.s_paths[k] = Some(Vec::new()),
                    Err(Miss) => return Ok(false),
                }
            }
        }
        // MOTION override tables (plain-ASCII GRD, not LZSS) for the overridden slots
        for slot in 0..8 {
            if self.s_motion[slot].is_none() {
                match motion_override(track, slot) {
                    Some(name) => match cd.read_file(&format!("MOTION/{}.GRD", name)) {
                        Ok(Some(b)) => self.s_motion[slot] = Some(b),
                        Ok(None) => self.s_motion[slot] = Some(Vec::new()),
                        Err(Miss) => return Ok(false),
                    },
                    None => self.s_motion[slot] = Some(Vec::new()),
                }
            }
        }
        self.finalize(track);
        self.loaded_track = track;
        Ok(true)
    }

    fn finalize(&mut self, track: u32) {
        let bg = fmt::decode_iff(self.s_bg.as_ref().unwrap()).expect("bg iff");
        // mask: IFF -> indexed pixels (one byte per pixel)
        let mask_iff = fmt::decode_iff(self.s_mask.as_ref().unwrap()).expect("mask iff");
        let mask = mask_iff.pixels;
        let data = self.s_data.take().unwrap();
        // paths
        self.paths.clear();
        for k in 0..8 {
            let raw = self.s_paths[k].take().unwrap_or_default();
            self.paths.push(decode_path(&raw));
        }
        // MOTION slot rotations (each override GRD is DEFAULT rotated by a constant angle)
        self.motion_rot = [0.0; 8];
        for slot in 0..8 {
            if let Some(raw) = self.s_motion[slot].take() {
                if let Some((x0, y0)) = grd_first_vector(&raw) {
                    self.motion_rot[slot] = atan2(-x0, y0);
                }
            }
        }
        // palette with per-track tint
        let mut pal = bg.palette;
        let tint = self.exe.as_ref().map(|e| e.tint[(track - 1) as usize]).unwrap_or([100, 100, 100, 50]);
        apply_tint(&mut pal, tint);
        self.palette = pal;
        // precompute background rgba
        for i in 0..W * H {
            let c = bg.pixels[i] as usize * 3;
            let o = i * 4;
            self.bg_rgba[o] = pal[c];
            self.bg_rgba[o + 1] = pal[c + 1];
            self.bg_rgba[o + 2] = pal[c + 2];
            self.bg_rgba[o + 3] = 255;
        }
        // checkpoint centroids from layer 1
        let mut sum = [(0f64, 0f64, 0f64); 10];
        let surf = &data[L_SURFACE * LAYER..L_SURFACE * LAYER + LAYER];
        for cy in 0..120 {
            for cx in 0..GRID_W {
                let v = surf[cy * GRID_W + cx];
                if (0xF6..=0xFF).contains(&v) {
                    let idx = (v - 0xF6) as usize;
                    sum[idx].0 += (cx * 4 + 2) as f64;
                    sum[idx].1 += (cy * 4 + 2) as f64;
                    sum[idx].2 += 1.0;
                }
            }
        }
        for i in 0..10 {
            if sum[i].2 > 0.0 {
                self.cp_centroid[i] = (sum[i].0 / sum[i].2, sum[i].1 / sum[i].2);
            }
        }
        self.cp_finish = self.cp_centroid[9]; // 0xFF start/finish line
        // colour-cycle ranges (DPaint CRNG): keep only the active, non-trivial ones
        self.cycles = bg.crng.iter()
            .filter(|c| c.active && c.rate > 0 && c.high > c.low)
            .cloned().collect();
        self.has_cycle = !self.cycles.is_empty();
        self.bg = Some(bg);
        self.mask = Some(mask);
        self.data = Some(data);
        self.music_code = CD_CODE[(track - 1) as usize];
        self.place_crowds();
    }

    /// Place each animation run of CROWDnn.SP_ as a track-side scenery object. The original
    /// placement table isn't decoded, so (like the pickups) objects are spread around the
    /// longest racing line and pushed sideways off the drivable surface — a documented
    /// approximation. Each run (a maximal group of same-sized consecutive frames) is one object.
    fn place_crowds(&mut self) {
        self.crowd_objs.clear();
        let sp = match &self.crowd { Some(s) => s, None => return };
        let data = match &self.data { Some(d) => d.clone(), None => return };
        // maximal runs of equal-sized consecutive frames = scenery objects / animation cycles
        let mut runs: Vec<(usize, usize)> = Vec::new();
        let frames = &sp.frames;
        let mut i = 0usize;
        while i < frames.len() {
            let (w, h) = (frames[i].w, frames[i].h);
            let mut j = i + 1;
            while j < frames.len() && frames[j].w == w && frames[j].h == h { j += 1; }
            runs.push((i, j - i));
            i = j;
        }
        if runs.is_empty() { return; }
        // longest racing line as the placement spine
        let best = self.paths.iter().enumerate().max_by_key(|(_, p)| p.len()).map(|(i, _)| i);
        let path = match best { Some(b) if self.paths[b].len() >= 8 => &self.paths[b], _ => return };
        let n = runs.len();
        for (k, &(start, len)) in runs.iter().enumerate() {
            let pi = k * path.len() / n;
            let wp = &path[pi];
            let nx = &path[(pi + 3) % path.len()];
            // tangent along the line, then its perpendicular (both unit-ish)
            let (dx, dy) = ((nx.x - wp.x) as f64, (nx.y - wp.y) as f64);
            let tl = (dx * dx + dy * dy).sqrt().max(1.0);
            let (perp_x, perp_y) = (-dy / tl, dx / tl);
            // step outward along +/- perpendicular until off the drivable surface (barrier passed)
            let mut placed: Option<(f64, f64)> = None;
            'side: for sign in [1.0f64, -1.0] {
                let mut dist = 14.0;
                while dist <= 46.0 {
                    let px = wp.x as f64 + perp_x * sign * dist;
                    let py = wp.y as f64 + perp_y * sign * dist;
                    if px < 8.0 || py < 8.0 || px >= (W - 8) as f64 || py >= (H - 8) as f64 { break; }
                    let surf = sample(&data, L_SURFACE, px, py);
                    let is_road = (1..=15).contains(&surf) || (0xF6..=0xFF).contains(&surf);
                    if !is_road {
                        placed = Some((px, py));
                        break 'side;
                    }
                    dist += 6.0;
                }
            }
            if let Some((x, y)) = placed {
                self.crowd_objs.push(CrowdObj { x, y, run_start: start, run_len: len, phase: k });
            }
        }
    }

    pub fn load_preview(&mut self, cd: &mut Cd, track: u32) -> GR {
        if self.prev_track == track && self.preview_w > 0 {
            return Ok(true);
        }
        let path = format!("PICTURES/PRE{}.LB_", Self::id(track));
        let raw = match cd.read_lz(&path) {
            Ok(Some(b)) => b,
            Ok(None) => return Err(()),
            Err(Miss) => return Ok(false),
        };
        if let Some(iff) = fmt::decode_iff(&raw) {
            self.preview = vec![0u8; iff.w * iff.h * 4];
            for i in 0..iff.w * iff.h {
                let c = iff.pixels[i] as usize * 3;
                let o = i * 4;
                self.preview[o] = iff.palette[c];
                self.preview[o + 1] = iff.palette[c + 1];
                self.preview[o + 2] = iff.palette[c + 2];
                self.preview[o + 3] = 255;
            }
            self.preview_w = iff.w as u32;
            self.preview_h = iff.h as u32;
            self.prev_track = track;
            Ok(true)
        } else {
            Err(())
        }
    }

    // ------------------------------------------- the game's own menu / ending screens
    /// Decode one of the original PICTURES/*.LB_ menu-or-ending screens into `screen` (RGBA),
    /// keeping its palette so text can be drawn over it with the matching MENU font.
    /// `id` indexes SCREEN_FILES. Same pull/replay protocol as load_track.
    pub fn load_screen(&mut self, cd: &mut Cd, id: u32) -> GR {
        if self.menu_font.is_none() {
            match cd.read_lz("FONTS/MENU.FN_") {
                Ok(Some(b)) => self.menu_font = fmt::parse_font(b),
                Ok(None) => {}
                Err(Miss) => return Ok(false),
            }
        }
        if self.std_font.is_none() {
            match cd.read_lz("FONTS/STANDARD.FN_") {
                Ok(Some(b)) => self.std_font = fmt::parse_font(b),
                Ok(None) => {}
                Err(Miss) => return Ok(false),
            }
        }
        if self.shop_font.is_none() {
            match cd.read_lz("FONTS/SHOP.FN_") {
                Ok(Some(b)) => self.shop_font = fmt::parse_font(b),
                Ok(None) => {}
                Err(Miss) => return Ok(false),
            }
        }
        // the placings screens draw RACEP.SP_ portraits; have them ready with the picture
        if (id == 2 || id == 3) && !self.load_screen_sprites(cd, 0)? { return Ok(false); }
        let name = match SCREEN_FILES.get(id as usize) { Some(n) => *n, None => return Err(()) };
        let raw = match cd.read_lz(&format!("PICTURES/{}.LB_", name)) {
            Ok(Some(b)) => b,
            Ok(None) => return Err(()),
            Err(Miss) => return Ok(false),
        };
        let iff = match fmt::decode_iff(&raw) { Some(i) => i, None => return Err(()) };
        self.screen_pal = iff.palette;
        self.screen = vec![0u8; iff.w * iff.h * 4];
        for i in 0..iff.w * iff.h {
            let c = iff.pixels[i] as usize * 3;
            let o = i * 4;
            self.screen[o] = iff.palette[c];
            self.screen[o + 1] = iff.palette[c + 1];
            self.screen[o + 2] = iff.palette[c + 2];
            self.screen[o + 3] = 255;
        }
        self.screen_w = iff.w as u32;
        self.screen_h = iff.h as u32;
        Ok(true)
    }

    /// Draw the ASCII string currently in `scratch` onto `screen` at (x,y) with the MENU font.
    /// MENU glyph pixels are value 1 (face) and 2 (outline); `color` picks the face/outline:
    /// 0 = white/black, 1 = amber/black (the title colour), 2 = cyan/navy (highlight "YOU").
    /// Centring: if `centre` != 0 the string is centred horizontally on x.
    pub fn draw_screen_text(&mut self, text: &[u8], x: i32, y: i32, color: u32, centre: u32, which: u32) {
        if which == 2 { self.draw_shop_text(text, x, y, color, centre); return; }
        let font = match if which == 1 { &self.std_font } else { &self.menu_font } { Some(f) => f, None => return };
        let (face, outline): ([u8; 3], [u8; 3]) = match color {
            1 => ([255, 176, 44], [20, 10, 4]),
            2 => ([73, 176, 255], [6, 14, 34]),
            _ => ([240, 242, 245], [12, 12, 16]),
        };
        // layout: advance = glyph width, upper-case ASCII a-z only (fonts.md)
        let mut total = 0i32;
        for &b in text {
            let code = if (b'a'..=b'z').contains(&b) { b - 32 } else { b };
            total += font.by_code.get(code as usize).and_then(|g| g.as_ref())
                .map(|g| g.w as i32).unwrap_or(font.space_width);
        }
        let mut pen_x = if centre != 0 { x - total / 2 } else { x };
        let sw = self.screen_w as i32;
        let sh = self.screen_h as i32;
        for &b in text {
            let code = if (b'a'..=b'z').contains(&b) { b - 32 } else { b };
            let g = match font.by_code.get(code as usize).and_then(|g| g.as_ref()) {
                Some(g) => g,
                None => { pen_x += font.space_width; continue; }
            };
            let top = y + font.line_height / 2 - g.hot_y;
            for j in 0..g.h {
                for ii in 0..g.w {
                    let v = font.data[g.off + j * g.w + ii];
                    if v == 0 { continue; }
                    let col = if v == 2 { outline } else { face };
                    let px = pen_x + ii as i32;
                    let py = top + j as i32;
                    if px < 0 || py < 0 || px >= sw || py >= sh { continue; }
                    let o = (py as usize * self.screen_w as usize + px as usize) * 4;
                    self.screen[o] = col[0];
                    self.screen[o + 1] = col[1];
                    self.screen[o + 2] = col[2];
                    self.screen[o + 3] = 255;
                }
            }
            pen_x += g.w as i32;
        }
    }

    /// SHOP.FN_ text exactly as the game's routine 0x14284 draws it: (x,y) is the glyph's
    /// top-left, the advance is the glyph width (or the font's space width for a missing
    /// glyph), pixel 0 is transparent and any other pixel v is palette index v + base in the
    /// screen picture's own palette. The placings screens set base 0xEF (`color` 0); a
    /// non-zero `color` is used directly as the base. Bytes are taken as-is (no upper-casing).
    fn draw_shop_text(&mut self, text: &[u8], x: i32, y: i32, color: u32, centre: u32) {
        let font = match &self.shop_font { Some(f) => f, None => return };
        let base = if color == 0 { 0xEFusize } else { color as usize };
        let glyph = |b: u8| font.by_code.get(b as usize).and_then(|g| g.as_ref());
        let total: i32 = text.iter().map(|&b| glyph(b).map(|g| g.w as i32).unwrap_or(font.space_width)).sum();
        let mut pen_x = if centre != 0 { x - total / 2 } else { x };
        let (sw, sh) = (self.screen_w as i32, self.screen_h as i32);
        for &b in text {
            let g = match glyph(b) { Some(g) => g, None => { pen_x += font.space_width; continue; } };
            for j in 0..g.h {
                for ii in 0..g.w {
                    let v = font.data[g.off + j * g.w + ii] as usize;
                    if v == 0 { continue; }
                    let (px, py) = (pen_x + ii as i32, y + j as i32);
                    if px < 0 || py < 0 || px >= sw || py >= sh { continue; }
                    let c = ((v + base) & 0xFF) * 3;
                    let o = (py as usize * self.screen_w as usize + px as usize) * 4;
                    self.screen[o] = self.screen_pal[c];
                    self.screen[o + 1] = self.screen_pal[c + 1];
                    self.screen[o + 2] = self.screen_pal[c + 2];
                    self.screen[o + 3] = 255;
                }
            }
            pen_x += g.w as i32;
        }
    }

    /// Width in pixels of `text` in the given screen font (0 MENU, 1 STANDARD, 2 SHOP).
    pub fn screen_text_width(&self, text: &[u8], which: u32) -> i32 {
        let font = match match which { 1 => &self.std_font, 2 => &self.shop_font, _ => &self.menu_font } { Some(f) => f, None => return 0 };
        text.iter().map(|&b| {
            let code = if which != 2 && (b'a'..=b'z').contains(&b) { b - 32 } else { b };
            font.by_code.get(code as usize).and_then(|g| g.as_ref()).map(|g| g.w as i32).unwrap_or(font.space_width)
        }).sum()
    }

    /// Make sprite set `set` (SCREEN_SPRITES index) available to draw_screen_sprite.
    /// Same pull/replay protocol as load_track: Ok(false) = CD bytes pending, call again.
    pub fn load_screen_sprites(&mut self, cd: &mut Cd, set: u32) -> GR {
        let i = set as usize;
        let name = match SCREEN_SPRITES.get(i) { Some(n) => *n, None => return Err(()) };
        if self.screen_sp[i].is_some() { return Ok(true); }
        match cd.read_lz(&format!("SPRITES/{}.SP_", name)) {
            Ok(Some(b)) => { self.screen_sp[i] = fmt::parse_sprites(b); Ok(true) }
            Ok(None) => Err(()),
            Err(Miss) => Ok(false),
        }
    }

    /// Blit frame `frame` of sprite set `set` onto the screen with its top-left at (x,y), in the
    /// screen picture's palette, as the game does via 0x10469 (no hot-spot, index 0 transparent).
    pub fn draw_screen_sprite(&mut self, set: u32, frame: u32, x: i32, y: i32) {
        let sp = match self.screen_sp.get(set as usize).and_then(|s| s.as_ref()) { Some(s) => s, None => return };
        let f = match sp.frames.get(frame as usize) { Some(f) => f, None => return };
        let (sw, sh) = (self.screen_w as i32, self.screen_h as i32);
        for j in 0..f.h {
            for ii in 0..f.w {
                let v = sp.data[f.off + j * f.w + ii] as usize;
                if v == 0 { continue; }
                let (px, py) = (x + ii as i32, y + j as i32);
                if px < 0 || py < 0 || px >= sw || py >= sh { continue; }
                let o = (py as usize * self.screen_w as usize + px as usize) * 4;
                self.screen[o] = self.screen_pal[v * 3];
                self.screen[o + 1] = self.screen_pal[v * 3 + 1];
                self.screen[o + 2] = self.screen_pal[v * 3 + 2];
                self.screen[o + 3] = 255;
            }
        }
    }

    // ------------------------------------------- LPF animations (GAMEWON / shop clips)
    /// Load ANIMS/<name>.AN_ (by ANIM_FILES index) ready to play. Same protocol as load_track.
    pub fn load_anim(&mut self, cd: &mut Cd, id: u32) -> GR {
        if self.anim_id == id as i32 && self.anim.is_some() {
            self.anim_reset();
            return Ok(true);
        }
        let name = match ANIM_FILES.get(id as usize) { Some(n) => *n, None => return Err(()) };
        let raw = match cd.read_lz(&format!("ANIMS/{}.AN_", name)) {
            Ok(Some(b)) => b,
            Ok(None) => return Err(()),
            Err(Miss) => return Ok(false),
        };
        let anim = match fmt::parse_lpf(raw) { Some(a) => a, None => return Err(()) };
        self.anim_fb = vec![0u8; anim.w * anim.h];
        self.anim_rgba = vec![0u8; anim.w * anim.h * 4];
        self.anim = Some(anim);
        self.anim_rec = 0;
        self.anim_frame = -1;
        self.anim_id = id as i32;
        Ok(true)
    }

    pub fn anim_reset(&mut self) {
        for b in self.anim_fb.iter_mut() { *b = 0; }
        self.anim_rec = 0;
        self.anim_frame = -1;
    }

    /// Decode the next frame into anim_fb (+ anim_rgba). Wraps to frame 0 after the last. -1 if none.
    pub fn anim_next(&mut self) -> i32 {
        let anim = match &self.anim { Some(a) => a, None => return -1 };
        if self.anim_rec >= anim.frames {
            // loop: redraw record 0 onto a cleared buffer (the game re-opens the file)
            for b in self.anim_fb.iter_mut() { *b = 0; }
            self.anim_rec = 0;
            self.anim_frame = -1;
        }
        let (off, len) = anim.records[self.anim_rec];
        fmt::apply_rsd(&anim.bytes, off, len, &mut self.anim_fb);
        self.anim_rec += 1;
        self.anim_frame += 1;
        // convert to RGBA with the anim's own palette
        let pal = &anim.palette;
        for i in 0..self.anim_fb.len() {
            let c = self.anim_fb[i] as usize * 3;
            let o = i * 4;
            self.anim_rgba[o] = pal[c];
            self.anim_rgba[o + 1] = pal[c + 1];
            self.anim_rgba[o + 2] = pal[c + 2];
            self.anim_rgba[o + 3] = 255;
        }
        self.anim_frame
    }

    /// Composite the current anim frame into `screen` at (x,y), index 0 transparent (for GAMEWON
    /// inside the CONGRATULATIONS window).
    pub fn overlay_anim_on_screen(&mut self, x: i32, y: i32, transparent: u32, clip_w: u32, clip_h: u32) {
        let anim = match &self.anim { Some(a) => a, None => return };
        // clip_w/clip_h limit how much of the anim (from its top-left) is drawn (0 = all)
        let aw = if clip_w == 0 { anim.w } else { (clip_w as usize).min(anim.w) };
        let ah = if clip_h == 0 { anim.h } else { (clip_h as usize).min(anim.h) };
        let src_w = anim.w;
        let pal = anim.palette;
        let sw = self.screen_w as i32;
        let sh = self.screen_h as i32;
        for j in 0..ah {
            for i in 0..aw {
                let v = self.anim_fb[j * src_w + i];
                if v == 0 && transparent != 0 { continue; }
                let px = x + i as i32;
                let py = y + j as i32;
                if px < 0 || py < 0 || px >= sw || py >= sh { continue; }
                let o = (py as usize * self.screen_w as usize + px as usize) * 4;
                let c = v as usize * 3;
                self.screen[o] = pal[c];
                self.screen[o + 1] = pal[c + 1];
                self.screen[o + 2] = pal[c + 2];
                self.screen[o + 3] = 255;
            }
        }
    }

    pub fn anim_w(&self) -> u32 { self.anim.as_ref().map(|a| a.w as u32).unwrap_or(0) }
    pub fn anim_h(&self) -> u32 { self.anim.as_ref().map(|a| a.h as u32).unwrap_or(0) }
    pub fn anim_frames(&self) -> u32 { self.anim.as_ref().map(|a| a.frames as u32).unwrap_or(0) }
    pub fn anim_fps(&self) -> u32 { self.anim.as_ref().map(|a| a.fps as u32).unwrap_or(10) }

    // ------------------------------------------------------------ race setup
    pub fn start_race(&mut self, player_slot: u32, laps_override: i32, p2_slot: i32) {
        let track = self.loaded_track;
        if track == 0 {
            return;
        }
        let grid = self.exe.as_ref().map(|e| e.grids[(track - 1) as usize]).unwrap_or(GRID[(track - 1) as usize]);
        self.cars.clear();
        let player_slot = player_slot.min(7) as usize;
        // second local player (split-screen): a distinct grid slot, else none
        let p2 = if p2_slot >= 0 && (p2_slot as usize) != player_slot { Some((p2_slot as usize).min(7)) } else { None };
        for slot in 0..8 {
            let (gx, gy, gh) = grid[slot];
            let is_p1 = slot == player_slot;
            let is_p2 = p2 == Some(slot);
            self.cars.push(Car {
                x: gx as f64, y: gy as f64,
                dir: gh as f64, speed: 0.0,
                livery: slot, level: 0, cp: 0xF6, lap: 0, sector: 0,
                is_player: is_p1 || is_p2, ctrl: if is_p2 { 1 } else { 0 }, slot,
                line: self.pick_line(0, slot), wp: 0, ai_lap: 0,
                finished: false, place: 0, stuck: 0.0, escape: 0.0, nitro: 0.0, pit: 0.0, pit_cd: 0.0, damage: 0.0,
                finish_order: 0, finish_ms: -1.0, best_lap_ms: -1.0, lap_t0: 0.0,
            });
        }
        self.player_idx = player_slot;
        self.player2_idx = p2.unwrap_or(player_slot);
        self.num_players = if p2.is_some() { 2 } else { 1 };
        self.laps = if laps_override > 0 { laps_override } else { LAPS[(track - 1) as usize] };
        self.phase = Phase::Countdown;
        self.countdown = 3.9;
        self.finish_counter = 0;
        self.race_ms = 0.0;
        self.finish_seq = 0;
        self.anim_time = 0.0;
        self.pickup_money = 0;
        self.sfx_events.clear();
        self.sfx_loops = 0;
        self.sfx_cd = [0.0; 4];
        self.last_place = 0;
        self.last_light = 4;
        for v in self.skid.iter_mut() { *v = 0; }
        self.place_pickups();
    }

    fn emit(&mut self, id: u8) {
        if self.sfx_events.len() < 24 { self.sfx_events.push(id); }
    }

    /// Scatter pickups along the main racing line (alternating nitro/money). The original game's
    /// pickup positions were never decoded, so this is an on-track approximation.
    fn place_pickups(&mut self) {
        self.pickups.clear();
        // pick the longest non-empty line to spread pickups around the lap
        let mut best = 0usize;
        let mut bestlen = 0usize;
        for (i, p) in self.paths.iter().enumerate() {
            if p.len() > bestlen { bestlen = p.len(); best = i; }
        }
        let path = &self.paths[best];
        if path.len() < 4 { return; }
        let count = 10.min(path.len());
        for k in 0..count {
            let wp = &path[k * path.len() / count];
            self.pickups.push(Pickup {
                x: wp.x as f64, y: wp.y as f64,
                kind: (k % 2) as u8, // alternate nitro / money
                active: true, respawn: 0.0,
            });
        }
    }

    fn pick_line(&self, lap: usize, slot: usize) -> usize {
        // schedule from EXE if available, else first non-empty line
        let line = self.exe.as_ref()
            .map(|e| e.schedule[(self.cur_track.max(1) - 1) as usize][slot][lap % 8] as usize)
            .unwrap_or(0);
        if line < self.paths.len() && !self.paths[line].is_empty() {
            return line;
        }
        // fallback: first non-empty line
        for (i, p) in self.paths.iter().enumerate() {
            if !p.is_empty() {
                return i;
            }
        }
        0
    }

    pub fn tick(&mut self, dt_ms: f64, input1: u32, input2: u32) {
        let dt = (dt_ms / 1000.0).clamp(0.0, 0.05);
        match self.phase {
            Phase::Countdown => {
                self.countdown -= dt;
                self.anim_time += dt;
                // start-light beeps: LIGHT1 at 3/2/1, LIGHT2 on GO
                let lv = self.countdown.ceil() as i32;
                if lv < self.last_light && (1..=3).contains(&lv) {
                    self.emit(SFX_LIGHT1);
                }
                self.last_light = lv;
                if self.countdown <= 0.0 {
                    self.phase = Phase::Racing;
                    self.emit(SFX_LIGHT2);
                }
            }
            Phase::Racing => {
                for c in self.sfx_cd.iter_mut() { *c = (*c - dt).max(0.0); }
                self.sfx_loops = 0;
                self.race_ms += dt * 1000.0;
                let n = self.cars.len();
                // AI controls
                for i in 0..n {
                    let (steer, throttle) = if self.cars[i].is_player {
                        let input = if self.cars[i].ctrl == 1 { input2 } else { input1 };
                        let left = input & 4 != 0;
                        let right = input & 8 != 0;
                        let up = input & 1 != 0;
                        let down = input & 2 != 0;
                        let s = (right as i32 - left as i32) as f64;
                        let t = (up as i32 - down as i32) as f64;
                        (s, t)
                    } else {
                        self.ai_control(i, dt)
                    };
                    self.update_car(i, steer, throttle, dt);
                }
                self.resolve_collisions();
                self.update_pickups(dt);
                self.anim_time += dt;
                self.update_places();
                // position callout when the player's place changes (POS1..POS8)
                let pl = self.cars[self.player_idx].place;
                if pl != self.last_place && (1..=8).contains(&pl) {
                    if self.last_place != 0 { self.emit(SFX_POS1 + (pl - 1) as u8); }
                    self.last_place = pl;
                }
                // end when every human player has finished
                let done = self.cars[self.player_idx].finished
                    && (self.num_players < 2 || self.cars[self.player2_idx].finished);
                if done {
                    self.finish_counter += 1;
                    if self.finish_counter > 60 {
                        self.phase = Phase::Finished;
                    }
                }
            }
            _ => {}
        }
    }

    fn ai_control(&mut self, i: usize, dt: f64) -> (f64, f64) {
        let plen = self.paths[self.cars[i].line].len();
        if plen == 0 {
            return (0.0, 0.6);
        }
        // escape maneuver when wedged: reverse and steer hard, and skip the stubborn waypoint
        if self.cars[i].stuck > 0.6 && self.cars[i].escape <= 0.0 {
            self.cars[i].escape = 0.9;
            self.cars[i].stuck = 0.0;
            self.cars[i].wp = (self.cars[i].wp + 1) % plen;
        }
        if self.cars[i].escape > 0.0 {
            self.cars[i].escape -= dt;
            return (1.0, -0.8); // back up while turning
        }
        let (px, py) = (self.cars[i].x, self.cars[i].y);
        // Advance the waypoint when the car passes its plane (dot test) or gets close. This is
        // strictly local/sequential, so it follows self-crossing tracks without skipping across
        // an intersection. Advance at most a couple per frame to absorb dense clusters.
        for _ in 0..3 {
            let line = self.cars[i].line;
            let plen = self.paths[line].len().max(1);
            let wpi = self.cars[i].wp % plen;
            let cur = &self.paths[line][wpi];
            let prev = &self.paths[line][(wpi + plen - 1) % plen];
            let seg_x = (cur.x - prev.x) as f64;
            let seg_y = (cur.y - prev.y) as f64;
            let to_x = px - cur.x as f64;
            let to_y = py - cur.y as f64;
            let dist = (to_x * to_x + to_y * to_y).sqrt();
            let passed = seg_x * to_x + seg_y * to_y > 0.0; // car is beyond this waypoint's plane
            if !(dist < 36.0 || (passed && dist < 110.0)) { break; }
            let nwp = self.cars[i].wp + 1;
            if nwp >= plen {
                self.cars[i].wp = 0;
                self.cars[i].ai_lap += 1;
                let lap = self.cars[i].ai_lap;
                let slot = self.cars[i].slot;
                self.cars[i].line = self.pick_line(lap, slot);
            } else {
                self.cars[i].wp = nwp;
            }
        }
        let car = &self.cars[i];
        let wp = &self.paths[car.line][car.wp % self.paths[car.line].len().max(1)];
        let dx = wp.x as f64 - px;
        let dy = wp.y as f64 - py;
        let want = (atan2(-dx, dy) / (PI / 16.0) + 32.0) % 32.0;
        let mut diff = want - car.dir;
        while diff > 16.0 { diff -= 32.0; }
        while diff < -16.0 { diff += 32.0; }
        let steer = (diff * 0.6).clamp(-1.0, 1.0);
        let turn_slow = 1.0 - (diff.abs() / 16.0).min(0.6);
        // difficulty scales how fast the AI drives, but the boost fades out in sharp corners
        // (turn_slow small) so hard AI doesn't overshoot tight layouts like Crossroads.
        let diff_boost = 1.0 + (self.ai_speed - 1.0) * turn_slow;
        let target = (wp.speed as f64 / 100.0) * BASE_TOP * turn_slow * diff_boost;
        let throttle = if car.speed < target * 0.98 { 1.0 } else if car.speed > target * 1.1 { -0.5 } else { 0.25 };
        (steer, throttle)
    }

    fn update_car(&mut self, i: usize, steer: f64, throttle: f64, dt: f64) {
        // pit stop (player only): held in the stall, then released with nitro refuelled
        self.cars[i].pit_cd = (self.cars[i].pit_cd - dt).max(0.0);
        if self.cars[i].pit > 0.0 {
            self.cars[i].pit -= dt;
            self.cars[i].speed = 0.0;
            if self.cars[i].pit <= 0.0 {
                self.cars[i].nitro = NITRO_TIME; // serviced: full nitro
                self.cars[i].damage = 0.0;       // and fully repaired
                self.cars[i].pit_cd = 2.5;
            }
            return;
        }
        if self.cars[i].is_player && self.cars[i].pit_cd <= 0.0 && self.cars[i].speed.abs() < 55.0 {
            let data = self.data.as_ref().unwrap();
            let s = sample(data, L_SURFACE, self.cars[i].x, self.cars[i].y);
            if (0x80..=0x83).contains(&s) {
                self.cars[i].pit = PIT_TIME;
                if self.sfx_events.len() < 24 { self.sfx_events.push(SFX_DRILL); }
                return;
            }
        }
        if self.cars[i].finished {
            // coast to a stop
            self.cars[i].speed *= 1.0 - 2.0 * dt;
        }
        self.cars[i].nitro = (self.cars[i].nitro - dt).max(0.0);
        // damage slowly self-heals (keeps opponents competitive without pitting); the pits repair fully
        self.cars[i].damage = (self.cars[i].damage - DMG_REGEN * dt).max(0.0);
        let boost = if self.cars[i].nitro > 0.0 { NITRO_BOOST } else { 1.0 };
        let dmg_mul = 1.0 - self.cars[i].damage * DMG_PENALTY; // 1.0 (ok) .. 0.55 (wrecked)
        // player shop upgrades (multipliers; 1.0 for AI)
        let (us, ua, ub, ug) = if self.cars[i].is_player {
            (self.up_speed, self.up_accel, self.up_brake, self.up_grip)
        } else { (self.ai_speed, self.ai_speed, 1.0, 1.0) }; // AI strength scaled by difficulty
        let data = self.data.as_ref().unwrap();
        let (cx, cy) = (self.cars[i].x, self.cars[i].y);
        // surface under centre (layer 1)
        let surf_v = sample(data, L_SURFACE, cx, cy);
        let (p0, _p1, _p2, p3) = surface_params(surf_v);
        let cap = BASE_TOP * us * boost * dmg_mul * (p3 as f64 / 100.0).max(0.15);
        let grip = 0.5 + (p0 as f64 / 64.0); // crude accel/turn scaling by surface
        // MOTION override: on a tilted-car zone (layer 0 = 1..4) the car moves along the
        // ramp's axis (the per-slot GRD = DEFAULT rotated by a constant angle).
        let l0 = sample(data, L_SPRITE, cx, cy);
        let motion_rot = if (1..=4).contains(&l0) { self.motion_rot[l0 as usize] } else { 0.0 };

        let car = &mut self.cars[i];
        // throttle
        if throttle > 0.0 {
            car.speed += ACCEL * ua * boost * dmg_mul * grip.min(1.3) * throttle * dt;
        } else if throttle < 0.0 {
            car.speed += BRAKE * ub * throttle * dt; // throttle negative -> decelerate / reverse
        } else {
            // engine braking
            car.speed -= car.speed.signum() * (ACCEL * 0.35) * dt;
        }
        // drag
        car.speed -= car.speed * DRAG * dt;
        if car.speed > cap { car.speed -= (car.speed - cap) * 6.0 * dt; }
        car.speed = car.speed.clamp(-BASE_TOP * 0.25, cap);
        // steering: scaled by speed, but with a low-speed authority floor so a car can
        // always pivot off a wall it has stalled against.
        let sp_fac = (car.speed.abs() / 70.0).clamp(0.0, 1.0);
        let authority = (0.32 + 0.68 * sp_fac) * ug;
        car.dir += steer * TURN * authority * dt * (0.7 + grip.min(1.0) * 0.6);
        car.dir = (car.dir % 32.0 + 32.0) % 32.0;

        // movement
        let a = car.dir * PI / 16.0 + motion_rot;
        let vx = -sin(a);
        let vy = cos(a);
        let step = car.speed * dt;
        let nx = car.x + vx * step;
        let ny = car.y + vy * step;
        let level = car.level;
        let is_ai = !car.is_player;
        let was_player = car.is_player;
        let pre_speed = car.speed.abs();

        // collision: try full move, then slide along X or Y, else stay (corner).
        let moved;
        if !wall_at(data, nx, ny, level, is_ai) {
            self.cars[i].x = nx;
            self.cars[i].y = ny;
            moved = true;
        } else if !wall_at(data, nx, cy, level, is_ai) {
            self.cars[i].x = nx;
            self.cars[i].speed *= 0.85; // graze
            moved = true;
        } else if !wall_at(data, cx, ny, level, is_ai) {
            self.cars[i].y = ny;
            self.cars[i].speed *= 0.85;
            moved = true;
        } else {
            self.cars[i].speed *= 0.4; // head-on into a corner
            moved = false;
            // barrier damage, proportional to impact speed
            if pre_speed > 40.0 {
                self.cars[i].damage = (self.cars[i].damage + (pre_speed / BASE_TOP) * 0.08).min(1.0);
            }
            if was_player && pre_speed > 90.0 && self.sfx_cd[1] <= 0.0 {
                if self.sfx_events.len() < 24 { self.sfx_events.push(SFX_BARRIER2); }
                self.sfx_cd[1] = 0.45;
            }
        }
        // stuck tracking (for AI recovery)
        if moved && self.cars[i].speed.abs() > 25.0 {
            self.cars[i].stuck = 0.0;
        } else {
            self.cars[i].stuck += dt;
        }
        // clamp to field
        self.cars[i].x = self.cars[i].x.clamp(2.0, (W - 3) as f64);
        self.cars[i].y = self.cars[i].y.clamp(2.0, (H - 3) as f64);

        let (fx, fy) = (self.cars[i].x, self.cars[i].y);
        // March the movement segment so thin (4px) checkpoint/finish bars are never tunnelled.
        let dist = ((fx - cx).powi(2) + (fy - cy).powi(2)).sqrt();
        let steps = (dist / 2.0).ceil().max(1.0) as i32;
        for s in 1..=steps {
            let f = s as f64 / steps as f64;
            let px = cx + (fx - cx) * f;
            let py = cy + (fy - cy) * f;
            // level (layer 2)
            let lv = sample(data, L_LEVEL, px, py);
            if lv == 0 { self.cars[i].level = 0; }
            else if lv == 3 { /* keep */ }
            else { self.cars[i].level = 1; }
            // lap sector (layer 3)
            let wv = sample(data, L_WALL, px, py);
            if (0x11..=0x3b).contains(&wv) {
                self.cars[i].sector = (wv - 0x11) as i32;
            } else if wv == 0x10 {
                self.cars[i].sector = 0;
            }
            // checkpoints / finish (layer 1)
            let tv = sample(data, L_SURFACE, px, py);
            let car = &mut self.cars[i];
            if (0xF6..=0xFE).contains(&tv) && tv == car.cp {
                car.cp = tv + 1;
            } else if tv == 0xFF && car.cp == 0xFF {
                car.cp = 0xF6;
                car.lap += 1;
                car.sector = 0;
                if !car.finished {
                    let lap_ms = self.race_ms - car.lap_t0;
                    if car.best_lap_ms < 0.0 || lap_ms < car.best_lap_ms { car.best_lap_ms = lap_ms; }
                    car.lap_t0 = self.race_ms;
                }
                if car.lap >= self.laps && !car.finished {
                    car.finished = true;
                    self.finish_seq += 1;
                    car.finish_order = self.finish_seq;
                    car.finish_ms = self.race_ms;
                }
            }
        }
        // continuous-loop SFX flags for the player (skid / brakes / surface)
        if was_player {
            let c = &self.cars[i];
            if c.level == 0 && c.speed.abs() > 110.0 && steer.abs() > 0.55 { self.sfx_loops |= LOOP_SKID; }
            if throttle < -0.5 && c.speed > 55.0 { self.sfx_loops |= LOOP_BRAKES; }
            if surf_v == 5 || surf_v == 13 { self.sfx_loops |= LOOP_ON_SNOW; }
            if surf_v == 12 { self.sfx_loops |= LOOP_ON_WASTE; }
        }
        // skid marks on hard cornering / braking at speed (ground level only)
        let c = &self.cars[i];
        if c.level == 0 && c.speed.abs() > 115.0 && (steer.abs() > 0.55 || throttle < -0.6) {
            mark_skid(&mut self.skid, c.x, c.y);
        }
    }

    fn resolve_collisions(&mut self) {
        let n = self.cars.len();
        let data = self.data.as_ref().unwrap();
        for i in 0..n {
            for j in (i + 1)..n {
                if self.cars[i].level != self.cars[j].level { continue; }
                let dx = self.cars[j].x - self.cars[i].x;
                let dy = self.cars[j].y - self.cars[i].y;
                let d2 = dx * dx + dy * dy;
                let r = COLL_R * 2.0;
                if d2 >= r * r || d2 < 1e-4 { continue; }
                let d = d2.sqrt();
                let nx = dx / d;
                let ny = dy / d;
                // positional separation only (capped); no continuous speed scrub, which would
                // wedge packed cars. A small scrub applies once per deep, head-on overlap.
                let push = ((r - d) * 0.5).min(2.0);
                let (il, jl) = (self.cars[i].level, self.cars[j].level);
                let (iai, jai) = (!self.cars[i].is_player, !self.cars[j].is_player);
                let (ix, iy) = (self.cars[i].x - nx * push, self.cars[i].y - ny * push);
                let (jx, jy) = (self.cars[j].x + nx * push, self.cars[j].y + ny * push);
                if !wall_at(data, ix, iy, il, iai) { self.cars[i].x = ix; self.cars[i].y = iy; }
                if !wall_at(data, jx, jy, jl, jai) { self.cars[j].x = jx; self.cars[j].y = jy; }
                // light bump on a hard overlap (not every grazing frame)
                if r - d > COLL_R {
                    self.cars[i].speed *= 0.97;
                    self.cars[j].speed *= 0.97;
                    // contact damage, scaled by how fast the two are closing
                    let rel = (self.cars[i].speed.abs() + self.cars[j].speed.abs()) / (2.0 * BASE_TOP);
                    let dmg = (0.015 + rel * 0.05).min(0.08);
                    self.cars[i].damage = (self.cars[i].damage + dmg).min(1.0);
                    self.cars[j].damage = (self.cars[j].damage + dmg).min(1.0);
                    if (self.cars[i].is_player || self.cars[j].is_player) && self.sfx_cd[0] <= 0.0 {
                        if self.sfx_events.len() < 24 { self.sfx_events.push(SFX_CARCOLLT); }
                        self.sfx_cd[0] = 0.3;
                    }
                }
            }
        }
    }

    fn update_pickups(&mut self, dt: f64) {
        let np = self.pickups.len();
        let nc = self.cars.len();
        for p in 0..np {
            if !self.pickups[p].active {
                self.pickups[p].respawn -= dt;
                if self.pickups[p].respawn <= 0.0 { self.pickups[p].active = true; }
                continue;
            }
            for c in 0..nc {
                if self.cars[c].level != 0 { continue; }
                let dx = self.cars[c].x - self.pickups[p].x;
                let dy = self.cars[c].y - self.pickups[p].y;
                if dx * dx + dy * dy < 14.0 * 14.0 {
                    let is_player = self.cars[c].is_player;
                    if self.pickups[p].kind == 0 {
                        self.cars[c].nitro = NITRO_TIME; // red: nitro boost
                        if is_player && self.sfx_events.len() < 24 { self.sfx_events.push(SFX_PICKUPN); }
                    } else {
                        if is_player {
                            self.pickup_money += PICKUP_CASH; // blue: money (player only)
                            if self.sfx_events.len() < 24 { self.sfx_events.push(SFX_PICKUPM); }
                        }
                    }
                    self.pickups[p].active = false;
                    self.pickups[p].respawn = 6.0;
                    break;
                }
            }
        }
    }

    /// Rank the field 1..N with no ties: cars that have taken the flag keep their finishing
    /// order; the rest are ordered by lap/sector/checkpoint progress, and cars level on
    /// progress keep the order they already had (whoever got there first stays ahead).
    fn update_places(&mut self) {
        let n = self.cars.len();
        let prog = |c: &Car| -> i64 {
            let cpi = if c.cp == 0xF6 { 0 } else { (c.cp - 0xF6) as i64 };
            c.lap as i64 * 10000 + (c.sector as i64) * 100 + cpi
        };
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by_key(|&i| {
            let c = &self.cars[i];
            let prev = if c.place > 0 { c.place } else { i as i32 + 1 };
            if c.finish_order > 0 { (0i32, c.finish_order as i64, 0i32, i) }
            else { (1i32, -prog(c), prev, i) }
        });
        for (rank, &i) in order.iter().enumerate() {
            self.cars[i].place = rank as i32 + 1;
        }
    }

    pub fn player_lap(&self) -> i32 {
        self.cars.get(self.player_idx).map(|c| (c.lap + 1).min(self.laps)).unwrap_or(1)
    }
    pub fn player_place(&self) -> i32 {
        self.cars.get(self.player_idx).map(|c| c.place).unwrap_or(1)
    }
    pub fn num_players(&self) -> u32 { self.num_players as u32 }
    // player-2 HUD (split screen); fall back to player 1 when single
    pub fn p2_lap(&self) -> i32 {
        self.cars.get(self.player2_idx).map(|c| (c.lap + 1).min(self.laps)).unwrap_or(1)
    }
    pub fn p2_place(&self) -> i32 { self.cars.get(self.player2_idx).map(|c| c.place).unwrap_or(1) }
    pub fn p2_speed(&self) -> i32 { self.cars.get(self.player2_idx).map(|c| (c.speed.abs() * 0.7) as i32).unwrap_or(0) }
    pub fn p2_nitro(&self) -> i32 { self.cars.get(self.player2_idx).map(|c| (c.nitro / NITRO_TIME * 100.0) as i32).unwrap_or(0) }
    pub fn p2_damage(&self) -> i32 { self.cars.get(self.player2_idx).map(|c| (c.damage * 100.0) as i32).unwrap_or(0) }
    pub fn p2_pit(&self) -> i32 { self.cars.get(self.player2_idx).map(|c| (c.pit > 0.0) as i32).unwrap_or(0) }
    pub fn car_place(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.place).unwrap_or(0) }
    pub fn car_slot(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.slot as i32).unwrap_or(0) }
    pub fn car_is_player(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.is_player as i32).unwrap_or(0) }
    pub fn car_lap(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.lap).unwrap_or(0) }
    /// Race time in ms for a car that took the flag, -1 otherwise ("NO TIME").
    pub fn car_time_ms(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.finish_ms as i32).unwrap_or(-1) }
    /// Fastest completed lap in ms, -1 if the car never completed one.
    pub fn car_best_lap_ms(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.best_lap_ms as i32).unwrap_or(-1) }
    pub fn car_livery(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.livery as i32).unwrap_or(0) }
    pub fn car_x(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.x as i32).unwrap_or(0) }
    pub fn car_y(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.y as i32).unwrap_or(0) }
    pub fn car_cp(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.cp as i32).unwrap_or(0) }
    pub fn car_sector(&self, i: usize) -> i32 { self.cars.get(i).map(|c| c.sector).unwrap_or(0) }

    // ------------------------------------------------------------ rendering
    pub fn render(&mut self) {
        if self.bg.is_none() {
            return;
        }
        // background (recomputed when a colour-cycle range is active, else cached)
        if self.has_cycle {
            self.render_bg_cycled();
        } else {
            self.scene.copy_from_slice(&self.bg_rgba);
        }
        self.draw_skid();
        self.draw_crowds();
        self.draw_pickups();
        // draw cars sorted by y (painter's order), each with a soft shadow
        let mut order: Vec<usize> = (0..self.cars.len()).collect();
        order.sort_by(|&a, &b| self.cars[a].y.partial_cmp(&self.cars[b].y).unwrap());
        for &idx in &order {
            if self.cars[idx].level == 0 { self.draw_shadow(idx); }
        }
        for &idx in &order {
            if self.cars[idx].damage > 0.35 { self.draw_smoke(idx); }
        }
        for idx in order {
            self.draw_car(idx);
        }
        // pit crew around the player while servicing
        let p = self.player_idx;
        if self.cars.get(p).map(|c| c.pit > 0.0).unwrap_or(false) {
            let (px, py) = (self.cars[p].x, self.cars[p].y);
            self.draw_crew(px, py);
        }
        if self.phase == Phase::Countdown {
            self.draw_start_lights();
        }
        self.compose();
    }

    /// Copy the 640x480 scene into the output framebuffer: whole-track (1:1) or a player-centred
    /// 320x240 crop (the canvas scales it up 2x for the scrolling view).
    fn compose(&mut self) {
        if self.view_mode == 2 {
            // split screen: two full-width 640x240 panes (P1 top, P2 bottom), each a
            // vertical crop of the scene centred on that player's car.
            self.view_w = W;
            self.view_h = H;
            self.cam_x = 0;
            self.cam_y = 0;
            let pane_h = H / 2; // 240
            for (pane, idx) in [self.player_idx, self.player2_idx].into_iter().enumerate() {
                let py = self.cars.get(idx).map(|c| c.y).unwrap_or((H / 2) as f64);
                let cam_y = (py - pane_h as f64 / 2.0).clamp(0.0, (H - pane_h) as f64) as usize;
                for row in 0..pane_h {
                    let src = ((cam_y + row) * W) * 4;
                    let dst = ((pane * pane_h + row) * W) * 4;
                    self.fb[dst..dst + W * 4].copy_from_slice(&self.scene[src..src + W * 4]);
                }
            }
            // thin divider between the two panes
            for row in (pane_h - 1)..=pane_h {
                let o = row * W * 4;
                for x in 0..W { self.fb[o + x * 4] = 20; self.fb[o + x * 4 + 1] = 20; self.fb[o + x * 4 + 2] = 24; }
            }
        } else if self.view_mode == 1 {
            self.view_w = SCROLL_W;
            self.view_h = SCROLL_H;
            let px = self.cars.get(self.player_idx).map(|c| c.x).unwrap_or((W / 2) as f64);
            let py = self.cars.get(self.player_idx).map(|c| c.y).unwrap_or((H / 2) as f64);
            let cam_x = (px - SCROLL_W as f64 / 2.0).clamp(0.0, (W - SCROLL_W) as f64) as usize;
            let cam_y = (py - SCROLL_H as f64 / 2.0).clamp(0.0, (H - SCROLL_H) as f64) as usize;
            self.cam_x = cam_x as i32;
            self.cam_y = cam_y as i32;
            for row in 0..SCROLL_H {
                let src = ((cam_y + row) * W + cam_x) * 4;
                let dst = row * SCROLL_W * 4;
                self.fb[dst..dst + SCROLL_W * 4].copy_from_slice(&self.scene[src..src + SCROLL_W * 4]);
            }
        } else {
            self.view_w = W;
            self.view_h = H;
            self.cam_x = 0;
            self.cam_y = 0;
            self.fb.copy_from_slice(&self.scene);
        }
    }

    pub fn set_view_mode(&mut self, mode: u32) { self.view_mode = (mode.min(2)) as u8; }

    fn draw_crew(&mut self, cx: f64, cy: f64) {
        let sp = match &self.pitmen { Some(s) => s, None => return };
        let pal = self.palette;
        let data = &sp.data;
        let n = sp.frames.len().min(4);
        // a few crew members around the car, animated
        for k in 0..n {
            let frame = &sp.frames[(k + (self.anim_time * 8.0) as usize) % sp.frames.len()];
            let ang = k as f64 / n as f64 * core::f64::consts::TAU;
            let ox = cx + cos(ang) * 14.0;
            let oy = cy + sin(ang) * 10.0;
            let px0 = ox as i32 - frame.hot_x;
            let py0 = oy as i32 - frame.hot_y;
            for j in 0..frame.h {
                for ii in 0..frame.w {
                    let v = data[frame.off + j * frame.w + ii];
                    if v == 0 { continue; }
                    let px = px0 + ii as i32;
                    let py = py0 + j as i32;
                    if px < 0 || py < 0 || px >= W as i32 || py >= H as i32 { continue; }
                    let o = (py as usize * W + px as usize) * 4;
                    let c = v as usize * 3;
                    self.scene[o] = pal[c];
                    self.scene[o + 1] = pal[c + 1];
                    self.scene[o + 2] = pal[c + 2];
                    self.scene[o + 3] = 255;
                }
            }
        }
    }

    /// Rebuild the framebuffer from the background indices with colour cycling applied.
    fn render_bg_cycled(&mut self) {
        let base = self.palette;
        let mut pal = base;
        for r in &self.cycles {
            let n = (r.high - r.low + 1) as i64;
            if n <= 1 { continue; }
            let fps = r.rate as f64 * 60.0 / 16384.0;
            let mut shift = (self.anim_time * fps) as i64 % n;
            if r.reverse { shift = (n - shift) % n; }
            for i in 0..n {
                let src = r.low as usize + (((i - shift).rem_euclid(n)) as usize);
                let dst = r.low as usize + i as usize;
                pal[dst * 3] = base[src * 3];
                pal[dst * 3 + 1] = base[src * 3 + 1];
                pal[dst * 3 + 2] = base[src * 3 + 2];
            }
        }
        let bg = self.bg.as_ref().unwrap();
        for i in 0..W * H {
            let c = bg.pixels[i] as usize * 3;
            let o = i * 4;
            self.scene[o] = pal[c];
            self.scene[o + 1] = pal[c + 1];
            self.scene[o + 2] = pal[c + 2];
            self.scene[o + 3] = 255;
        }
    }

    /// Blend the persistent skid buffer onto the framebuffer (darkens the road).
    fn draw_skid(&mut self) {
        for i in 0..W * H {
            let s = self.skid[i];
            if s == 0 { continue; }
            let a = s as u32;
            let o = i * 4;
            for k in 0..3 {
                let v = self.scene[o + k] as u32;
                self.scene[o + k] = (v * (255 - a) / 255) as u8; // multiply toward black
            }
        }
    }

    /// Trailing smoke puffs behind a damaged car (darker/denser with more damage).
    fn draw_smoke(&mut self, i: usize) {
        let car = &self.cars[i];
        let dmg = car.damage;
        let a = car.dir * PI / 16.0;
        let (bx, by) = (sin(a), -cos(a)); // backward direction
        let cx = car.x;
        let cy = car.y;
        let puffs = 3;
        for k in 0..puffs {
            // each puff drifts backward and grows over its lifetime
            let phase = ((self.anim_time * 2.2 + k as f64 * 0.37 + i as f64 * 0.11) % 1.0).abs();
            let dist = 5.0 + phase * 22.0;
            let px = cx + bx * dist;
            let py = cy + by * dist;
            let rad = (2.0 + phase * 6.0) as i32;
            let alpha = (dmg * (1.0 - phase) * 0.6).clamp(0.0, 0.8);
            if alpha < 0.03 { continue; }
            let tone = (70.0 + dmg * 30.0) as u32; // lighter smoke at high damage
            for dy in -rad..=rad {
                for dx in -rad..=rad {
                    if dx * dx + dy * dy > rad * rad { continue; }
                    let sx = px as i32 + dx;
                    let sy = py as i32 + dy;
                    if sx < 0 || sy < 0 || sx >= W as i32 || sy >= H as i32 { continue; }
                    let o = (sy as usize * W + sx as usize) * 4;
                    for ch in 0..3 {
                        let bg = self.scene[o + ch] as f64;
                        self.scene[o + ch] = (bg * (1.0 - alpha) + tone as f64 * alpha) as u8;
                    }
                }
            }
        }
    }

    fn draw_shadow(&mut self, i: usize) {
        let (cx, cy) = (self.cars[i].x as i32 + 2, self.cars[i].y as i32 + 3);
        let rx = 9i32;
        let ry = 6i32;
        for dy in -ry..=ry {
            for dx in -rx..=rx {
                if (dx * dx * ry * ry + dy * dy * rx * rx) > rx * rx * ry * ry { continue; }
                let px = cx + dx;
                let py = cy + dy;
                if px < 0 || py < 0 || px >= W as i32 || py >= H as i32 { continue; }
                let o = (py as usize * W + px as usize) * 4;
                for k in 0..3 {
                    self.scene[o + k] = (self.scene[o + k] as u32 * 60 / 100) as u8;
                }
            }
        }
    }

    fn draw_crowds(&mut self) {
        let sp = match &self.crowd { Some(s) => s, None => return };
        let pal = self.palette;
        // snapshot (frame index, x, y) to avoid borrowing self while writing the scene
        let items: Vec<(usize, i32, i32)> = self.crowd_objs.iter().map(|o| {
            let f = if o.run_len > 1 {
                o.run_start + ((self.anim_time * 7.0) as usize + o.phase) % o.run_len
            } else { o.run_start };
            (f, o.x as i32, o.y as i32)
        }).collect();
        let data = &sp.data;
        for (fidx, cx, cy) in items {
            let frame = match sp.frames.get(fidx) { Some(f) => f, None => continue };
            let px0 = cx - frame.hot_x;
            let py0 = cy - frame.hot_y;
            for j in 0..frame.h {
                for ii in 0..frame.w {
                    let v = data[frame.off + j * frame.w + ii];
                    if v == 0 { continue; }
                    let px = px0 + ii as i32;
                    let py = py0 + j as i32;
                    if px < 0 || py < 0 || px >= W as i32 || py >= H as i32 { continue; }
                    let o = (py as usize * W + px as usize) * 4;
                    let c = v as usize * 3;
                    self.scene[o] = pal[c];
                    self.scene[o + 1] = pal[c + 1];
                    self.scene[o + 2] = pal[c + 2];
                    self.scene[o + 3] = 255;
                }
            }
        }
    }

    fn draw_pickups(&mut self) {
        let sp = match &self.pickups_sp { Some(s) => s, None => return };
        let pal = self.palette;
        let frame_base = ((self.anim_time * 14.0) as usize) % 24; // spin animation
        // snapshot pickup draw info to avoid borrow conflicts
        let items: Vec<(f64, f64, usize)> = self.pickups.iter()
            .filter(|p| p.active)
            .map(|p| (p.x, p.y, if p.kind == 0 { 24 + frame_base } else { frame_base }))
            .collect();
        for (x, y, fidx) in items {
            let frame = match sp.frames.get(fidx) { Some(f) => f, None => continue };
            let data = &sp.data;
            let px0 = x as i32 - frame.hot_x;
            let py0 = y as i32 - frame.hot_y;
            for j in 0..frame.h {
                for ii in 0..frame.w {
                    let v = data[frame.off + j * frame.w + ii];
                    if v == 0 { continue; }
                    let px = px0 + ii as i32;
                    let py = py0 + j as i32;
                    if px < 0 || py < 0 || px >= W as i32 || py >= H as i32 { continue; }
                    let o = (py as usize * W + px as usize) * 4;
                    let c = v as usize * 3;
                    self.scene[o] = pal[c];
                    self.scene[o + 1] = pal[c + 1];
                    self.scene[o + 2] = pal[c + 2];
                    self.scene[o + 3] = 255;
                }
            }
        }
    }

    fn draw_start_lights(&mut self) {
        let sp = match &self.traf { Some(s) => s, None => return };
        let frame = match sp.frames.first() { Some(f) => f, None => return };
        let pal = self.palette;
        let data = &sp.data;
        let px0 = self.cp_finish.0 as i32 - frame.hot_x;
        let py0 = self.cp_finish.1 as i32 - frame.hot_y - 24; // lift the gantry above the line
        for j in 0..frame.h {
            for ii in 0..frame.w {
                let v = data[frame.off + j * frame.w + ii];
                if v == 0 { continue; }
                let px = px0 + ii as i32;
                let py = py0 + j as i32;
                if px < 0 || py < 0 || px >= W as i32 || py >= H as i32 { continue; }
                let o = (py as usize * W + px as usize) * 4;
                let c = v as usize * 3;
                self.scene[o] = pal[c];
                self.scene[o + 1] = pal[c + 1];
                self.scene[o + 2] = pal[c + 2];
                self.scene[o + 3] = 255;
            }
        }
    }

    pub fn countdown_val(&self) -> i32 {
        if self.phase == Phase::Countdown { self.countdown.ceil() as i32 } else { -1 }
    }
    pub fn player_speed(&self) -> i32 {
        self.cars.get(self.player_idx).map(|c| (c.speed.abs() * 0.7) as i32).unwrap_or(0)
    }
    pub fn player_nitro(&self) -> i32 {
        self.cars.get(self.player_idx).map(|c| (c.nitro / NITRO_TIME * 100.0) as i32).unwrap_or(0)
    }
    pub fn player_pit(&self) -> i32 {
        self.cars.get(self.player_idx).map(|c| (c.pit > 0.0) as i32).unwrap_or(0)
    }
    pub fn player_damage(&self) -> i32 {
        self.cars.get(self.player_idx).map(|c| (c.damage * 100.0) as i32).unwrap_or(0)
    }

    fn draw_car(&mut self, i: usize) {
        let car = &self.cars[i];
        let hstep = ((car.dir + 0.5) as i32 & 31) as usize;
        let (stored, mirror) = if hstep <= 16 { (hstep, false) } else { (32 - hstep, true) };
        // layer-0 value under the car selects the sprite set/frame (tracks.md §4 layer 0)
        let l0 = self.data.as_ref().map(|d| sample(d, L_SPRITE, car.x, car.y)).unwrap_or(0);
        // choose sprite set + frame
        let (use_bank, frame_idx) = if (1..=4).contains(&l0) && self.carbank_v > 0 {
            // CARnn: 8 models x V variants x 32 headings; frame = model*V*32 + (v-1)*32 + heading
            let v = l0 as usize;
            (true, car.livery * self.carbank_v * 32 + (v - 1) * 32 + stored)
        } else if l0 == 0x10 || l0 == 0x11 {
            // CARDD suspension-bounce sets 0x8D.. / 0xCD.., +32 on an 8px checkerboard
            let xc = car.x as i32;
            let yc = car.y as i32;
            let checker = if (xc & 8) ^ (yc & 8) != 0 { 32 } else { 0 };
            let b = if l0 == 0x10 { 0x8D } else { 0xCD };
            (false, car.livery * 269 + b + stored + checker)
        } else {
            (false, car.livery * 269 + 0x7C + stored)
        };
        let set = if use_bank { self.carbank.as_ref() } else { self.cardd.as_ref() };
        let set = match set { Some(s) => s, None => return };
        let frame = match set.frames.get(frame_idx) { Some(f) => f, None => return };
        let fw = frame.w;
        let fh = frame.h;
        let px0 = car.x as i32 - frame.hot_x;
        let py0 = car.y as i32 - frame.hot_y;
        let data = set.data.clone(); // small frame; cheap enough (avoid borrow conflict)
        let base = frame.off;
        let mask = self.mask.as_ref().unwrap();
        let pal = self.palette;
        let level = car.level;
        for j in 0..fh {
            for i2 in 0..fw {
                let sx = if mirror { fw - 1 - i2 } else { i2 };
                let v = data[base + j * fw + sx];
                if v == 0 { continue; }
                let px = px0 + i2 as i32;
                let py = py0 + j as i32;
                if px < 0 || py < 0 || px >= W as i32 || py >= H as i32 { continue; }
                let m = mask[py as usize * W + px as usize];
                // mask occlusion rules (tracks.md §3)
                let (draw, shade) = if level == 0 {
                    if m == 32 || m >= 128 { (false, false) }
                    else if (1..=127).contains(&m) { (true, true) }
                    else { (true, false) }
                } else {
                    if m == 255 { (false, false) }
                    else if (1..=127).contains(&m) || m == 32 { (true, true) }
                    else { (true, false) }
                };
                if !draw { continue; }
                let c = if shade { v.wrapping_add(64) } else { v } as usize;
                let o = (py as usize * W + px as usize) * 4;
                self.scene[o] = pal[c * 3];
                self.scene[o + 1] = pal[c * 3 + 1];
                self.scene[o + 2] = pal[c * 3 + 2];
                self.scene[o + 3] = 255;
            }
        }
    }

    pub fn dbg(&self, which: u32) -> u32 {
        match which {
            0 => self.bg.as_ref().map(|b| b.w as u32).unwrap_or(0),
            1 => self.bg.as_ref().map(|b| b.h as u32).unwrap_or(0),
            2 => self.cardd.as_ref().map(|c| c.frames.len() as u32).unwrap_or(0),
            3 => self.data.as_ref().map(|d| d.len() as u32).unwrap_or(0),
            4 => self.paths.iter().filter(|p| !p.is_empty()).count() as u32,
            5 => self.ingame.as_ref().map(|f| f.by_code.iter().filter(|g| g.is_some()).count() as u32).unwrap_or(0),
            6 => self.exe.is_some() as u32,
            7 => self.mask.as_ref().map(|m| m.len() as u32).unwrap_or(0),
            8 => self.carbank_v as u32,
            9 => self.pickups.iter().filter(|p| p.active).count() as u32,
            10 => self.cars.iter().filter(|c| c.nitro > 0.0).count() as u32,
            11 => self.cycles.len() as u32,
            12 => (self.cars.iter().map(|c| c.damage).fold(0.0_f64, f64::max) * 100.0) as u32,
            13 => self.cars.iter().filter(|c| c.damage > 0.35).count() as u32,
            14 => self.crowd_objs.len() as u32,
            15 => self.crowd.as_ref().map(|c| c.frames.len() as u32).unwrap_or(0),
            16 => (self.ai_speed * 1000.0) as u32,
            20..=27 => (self.motion_rot[(which - 20) as usize] * 57.2958 + 10000.0) as u32, // degrees + 10000
            _ => 0,
        }
    }
}

// ------------------------------------------------------------ helpers / physics constants
const BASE_TOP: f64 = 265.0;   // px/s at 100% surface
const ACCEL: f64 = 230.0;      // px/s^2
const BRAKE: f64 = 520.0;
const DRAG: f64 = 0.55;
const TURN: f64 = 9.0;         // heading steps / s at full speed
const COLL_R: f64 = 8.0;       // car collision radius (px)
const NITRO_BOOST: f64 = 1.5;  // speed/accel multiplier while boosting
const NITRO_TIME: f64 = 2.2;   // boost duration (s) from a red pickup
const PICKUP_CASH: i64 = 5000; // money per blue pickup
const PIT_TIME: f64 = 2.3;     // pit-stop service time (s)
const DMG_PENALTY: f64 = 0.45; // speed/accel loss at full damage
const DMG_REGEN: f64 = 0.035;  // passive damage recovery per second

/// Darken a small patch of the persistent skid buffer at (x, y).
fn mark_skid(skid: &mut [u8], x: f64, y: f64) {
    let cx = x as i32;
    let cy = y as i32;
    for dy in -1..=1 {
        for dx in -1..=1 {
            let px = cx + dx;
            let py = cy + dy;
            if px < 0 || py < 0 || px >= W as i32 || py >= H as i32 { continue; }
            let o = py as usize * W + px as usize;
            skid[o] = skid[o].saturating_add(40);
        }
    }
}

fn sample(data: &[u8], layer: usize, x: f64, y: f64) -> u8 {
    if x < 0.0 || y < 0.0 || x >= W as f64 || y >= H as f64 { return 0; }
    let cx = (x as usize) >> 2;
    let cy = (y as usize) >> 2;
    data[layer * LAYER + cy * GRID_W + cx]
}

// layer-3 wall test: bit0 blocks ground, bit1 blocks upper; 4..7 = AI-only; 3 = both
fn wall_at(data: &[u8], x: f64, y: f64, level: u8, is_ai: bool) -> bool {
    let v = sample(data, L_WALL, x, y);
    if v < 8 {
        let level_bit = if level == 0 { 1 } else { 2 };
        let ai_only = v & 4 != 0;
        if ai_only && !is_ai { return false; }
        let base = v & 3;
        return base & level_bit != 0;
    }
    false
}

// surface params (p0,p1,p2,p3) from the EXE table baked in (tracks.md §4 layer 1)
fn surface_params(v: u8) -> (u8, u8, u8, u8) {
    const S: [[u8; 5]; 15] = [
        [12, 6, 1, 65, 0], [12, 6, 1, 50, 5], [12, 6, 1, 20, 20], [16, 4, 1, 50, 0],
        [12, 5, 1, 70, 0], [10, 4, 0, 80, 0], [6, 4, 0, 90, 0], [8, 4, 0, 80, 0],
        [6, 4, 0, 80, 0], [2, 3, 0, 80, 0], [4, 4, 0, 75, 0], [64, 5, 0, 54, 27],
        [6, 6, 1, 40, 0], [1, 4, 0, 60, 0], [32, 4, 1, 80, 0],
    ];
    if v >= 1 && v <= 15 {
        let s = S[(v - 1) as usize];
        (s[0], s[1], s[2], s[3])
    } else {
        (8, 4, 0, 100) // default: treat non-surface cells as fast road
    }
}

fn apply_tint(pal: &mut [u8; 768], tint: [u8; 4]) {
    let (rp, gp, bp, sh) = (tint[0] as u32, tint[1] as u32, tint[2] as u32, tint[3] as u32);
    // work in 6-bit like the DAC; entries 128..191 tinted, 192..255 = shade copy
    let scale6 = |v8: u8, pct: u32| -> u8 {
        let v6 = (v8 >> 2) as u32;
        let t = (v6 * pct / 100).min(63);
        ((t << 2) | (t >> 4)) as u8
    };
    let src: Vec<[u8; 3]> = (128..192).map(|i| [pal[i * 3], pal[i * 3 + 1], pal[i * 3 + 2]]).collect();
    for (k, s) in src.iter().enumerate() {
        let i = 128 + k;
        pal[i * 3] = scale6(s[0], rp);
        pal[i * 3 + 1] = scale6(s[1], gp);
        pal[i * 3 + 2] = scale6(s[2], bp);
        let j = 192 + k;
        pal[j * 3] = scale6(s[0], rp * sh / 100);
        pal[j * 3 + 1] = scale6(s[1], gp * sh / 100);
        pal[j * 3 + 2] = scale6(s[2], bp * sh / 100);
    }
}

/// MOTION override file for (track, slot), else None = DEFAULT.GRD (track.js MOTION_OVERRIDES).
fn motion_override(track: u32, slot: usize) -> Option<&'static str> {
    match (track, slot) {
        (4, 1) | (4, 2) => Some("T04_01"), (4, 3) | (4, 4) => Some("T04_03"),
        (9, 2) | (9, 3) => Some("T09_03"), (9, 4) => Some("T09_04"),
        (13, 1) => Some("T13_01"),
        (24, 2) => Some("T24_25"), (24, 3) => Some("T24_12"),
        (26, 1) | (26, 2) | (26, 3) | (26, 4) => Some("T26_03"),
        (29, 1) | (29, 2) => Some("T29_01"), (29, 3) => Some("T29_03"), (29, 4) => Some("T29_04"),
        _ => None,
    }
}

/// First (x, y) vector from a MOTION/*.GRD (plain ASCII numbers, comma/tab/space separated).
fn grd_first_vector(raw: &[u8]) -> Option<(f64, f64)> {
    let mut nums = [0f64; 2];
    let mut n = 0usize;
    let mut cur = String::new();
    let flush = |cur: &mut String, nums: &mut [f64; 2], n: &mut usize| {
        if !cur.is_empty() {
            if let Ok(v) = cur.parse::<f64>() {
                if *n < 2 { nums[*n] = v; *n += 1; }
            }
            cur.clear();
        }
    };
    for &b in raw {
        let c = b as char;
        if c.is_ascii_digit() || c == '.' || c == '-' || c == '+' {
            cur.push(c);
        } else {
            flush(&mut cur, &mut nums, &mut n);
            if n >= 2 { break; }
        }
    }
    flush(&mut cur, &mut nums, &mut n);
    if n >= 2 { Some((nums[0], nums[1])) } else { None }
}

fn decode_path(raw: &[u8]) -> Vec<Wp> {
    let mut out = Vec::new();
    let mut o = 0usize;
    while o + 8 <= raw.len() {
        let x = i16::from_le_bytes([raw[o], raw[o + 1]]) as i32;
        let y = i16::from_le_bytes([raw[o + 2], raw[o + 3]]) as i32;
        let speed = i16::from_le_bytes([raw[o + 4], raw[o + 5]]) as i32;
        if x == -1 { break; }
        out.push(Wp { x, y, speed });
        o += 8;
    }
    out
}
