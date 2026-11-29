#!/usr/bin/env python3
"""Generate src/data/gamedata.json from NITRO.EXE tables + game files + hand-verified notes.

Usage:  python3 tools/exe/gen_gamedata.py [GAME_DIR] [OUT_JSON]
Defaults: game/NITRO  and  src/data/gamedata.json (paths relative to the project root).

Every table read from the EXE is addressed by its linear address in the flat LE image built by
le.py (object 1 code @0x10000, object 2 data @0x50000, object 3 data @0x80000). See
docs/findings/exe.md for the evidence behind each field.
"""
import os, sys, json, struct, hashlib, re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
from le import load  # noqa: E402

GAME = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'game', 'NITRO')
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'src', 'data', 'gamedata.json')
EXE = os.path.join(GAME, 'NITRO.EXE')
r = load(EXE)
m = r.mem

LANGS = ['en', 'fr', 'de', 'it', 'es']          # order used by every 5-pointer table in the EXE
LANG_CFG = {'en': 'E', 'fr': 'F', 'de': 'G', 'it': 'I', 'es': 'S'}
SHOP_TXT = {'en': 'SHOPENG.TXT', 'fr': 'SHOPFRE.TXT', 'de': 'SHOPGER.TXT', 'it': 'SHOPITA.TXT', 'es': 'SHOPSPA.TXT'}


def u8(a): return m[a]
def u16(a): return struct.unpack_from('<H', m, a)[0]
def u32(a): return struct.unpack_from('<I', m, a)[0]
def i32(a): return struct.unpack_from('<i', m, a)[0]


def cstr(a):
    if not a:
        return None
    e = m.find(b'\0', a)
    return m[a:e].decode('cp437')


def path_of(exe_path):
    """'sprites\\car03.sp_' -> 'SPRITES/CAR03.SP_' (on-disk spelling)."""
    return exe_path.replace('\\', '/').upper() if exe_path else None


def exists(p):
    return p is not None and os.path.exists(os.path.join(GAME, p))


# ---------------------------------------------------------------- menus (obj2 0x52443..0x52ac0)
def value_list(a):
    """{u16 x, u16 count, u16 ?, char* items[count]}"""
    if not a:
        return None
    n = u16(a + 2)
    if n == 0 or n > 64:
        return None
    return [(cstr(u32(a + 6 + 4 * k)) or '').rstrip() for k in range(n)]


def menu_item(a):
    """0x32-byte item: char* label[5]; u16 a; u16 cur; u16 b; valuelist* values[5]; u16 c; u16 d"""
    labels = {LANGS[k]: (cstr(u32(a + 4 * k)) or '').rstrip() for k in range(5)}
    vals = {}
    for k in range(5):
        vl = value_list(u32(a + 0x1a + 4 * k))
        if vl:
            vals[LANGS[k]] = vl
    return {'addr': '0x%x' % a, 'label': labels, 'values': vals or None}


SCREENS = []
for pic_ptr_at in (0x52943, 0x5297f, 0x529bb, 0x529f7, 0x52a33, 0x52a6f):
    s = pic_ptr_at - 0xc
    n = u16(s)
    items = [menu_item(u32(pic_ptr_at + 8 + 4 * k)) for k in range(n)]
    SCREENS.append({'addr': '0x%x' % s, 'picture': path_of(cstr(u32(pic_ptr_at))),
                    'font': path_of(cstr(u32(pic_ptr_at + 4))), 'items': items})

# ---------------------------------------------------------------- per-track tables
laps = [int(cstr(u32(0x52acc + 4 * t))) for t in range(30)]            # ASCII "06" etc.
cd_code = [u32(0x52cc9 + 4 * t) for t in range(30)]                     # int 0x80 argument
tint = [[u32(0x52d41 + 16 * t + 4 * k) for k in range(4)] for t in range(30)]
# order matches the value lists of the ARCADE TRACK (0x528d3 -> 0x52f63) and MANAGEMENT TRACK (0x52905 -> 0x52f21) menu items
arcade = [u32(0x52fe1 + 4 * k) for k in range(15)]
management = [u32(0x52fa5 + 4 * k) for k in range(15)]
track_lbm = [cstr(u32(0x8553c + 4 * t)) for t in range(30)]
mask_lbm = [cstr(u32(0x855b4 + 4 * t)) for t in range(30)]
data_da = [cstr(u32(0x8562c + 4 * t)) for t in range(30)]
car_sp = [cstr(u32(0x856a4 + 4 * t)) for t in range(30)]
paths = [[cstr(u32(0x8580c + 4 * (p * 30 + t))) for p in range(8)] for t in range(30)]
grds = [[cstr(u32(0x85bcc + 4 * (p * 30 + t))) for p in range(8)] for t in range(30)]
crowd = [cstr(u32(0x89e30 + 4 * t)) for t in range(30)]

# Track names as printed on the PREnn.LB_ preview pictures (read visually; not stored as text anywhere).
NAMES = ['Spooky', 'Alcatraz', 'U Benz', 'Double Barrel', 'Arizona', 'Ultra 2000', 'Ring Piece',
         'Jagged Edge', 'Chernobyl', 'Palm Beach', 'Kabutz', 'Collossus', 'Snowdrift', 'F1 Circuit',
         'Crossroads', 'Psychodelia', 'Down Town', 'Ultra 5000', 'Old McDonald', 'Scrap Yard', 'Mud Bath',
         'Daisy Derby', 'Lucky Clover', 'Bombay Mix', 'New Forest', 'Yellowstone', 'Big Top', 'Rodeo',
         'Chosugoi', 'Ice Baby']
NAME_UNCERTAIN = {11: 'first letter could be C or K in the stylised font', 29: 'first letter could be C or G'}
# Theme = guess from the track image / name only.
THEMES = ['haunted, dark', 'prison yard', 'tarmac U-bends with bridge', 'stadium oval with ramp', 'desert canyon',
          'futuristic neon', 'ring circuit with flyover', 'concrete and rock', 'nuclear plant', 'night, palm trees',
          'sand/desert', 'ancient ruins with giant statue', 'snow', 'grass F1-style circuit', 'mixed tarmac/dirt',
          'stunt circuit with arrows', 'city at night', 'futuristic neon', 'farm, mud', 'junkyard', 'mud/dirt',
          'dirt and grass', 'stadium, clover layout', 'dirt arena', 'pine forest', 'park/dirt with jumps',
          'circus tent', 'rodeo dirt arena', 'wooden boardwalk', 'ice/snow']


def file_size(p):
    f = os.path.join(GAME, p)
    return os.path.getsize(f) if os.path.exists(f) else None


tracks = []
for t in range(30):
    n = t + 1
    pths = []
    for p in range(8):
        pp = path_of(paths[t][p])
        sz = file_size(pp)
        pths.append({'index': p, 'file': pp, 'empty': sz == 8, 'motion': path_of(grds[t][p])})
    mode = 'arcade' if n in arcade else 'management'
    order = (arcade if mode == 'arcade' else management).index(n) + 1
    tracks.append({
        'number': n,
        'name': NAMES[t],
        'nameSource': 'text drawn on PICTURES/PRE%02d.LB_' % n,
        'nameNote': NAME_UNCERTAIN.get(n),
        'theme': THEMES[t],
        'themeEvidence': 'guess (from track image / name)',
        'mode': mode,
        'modeOrder': order,
        'laps': laps[t],
        'cdCode': cd_code[t],
        'cdAudioTrackGuess': cd_code[t] + 1,
        'spritePaletteTint': {'r': tint[t][0], 'g': tint[t][1], 'b': tint[t][2], 'shade': tint[t][3]},
        'files': {
            'background': path_of(track_lbm[t]),
            'mask': path_of(mask_lbm[t]),
            'data': path_of(data_da[t]),
            'preview': 'PICTURES/PRE%02d.LB_' % n,
            'startLights': 'SPRITES/TRAF%02d.SP_' % n,
            'crowd': path_of(crowd[t]),
            'rampCarSprites': path_of(car_sp[t]),
            'paths': pths,
        },
    })

# ---------------------------------------------------------------- shop
cats = ['pitcrew', 'mechanic', 'engine', 'brakes', 'tyres']
anims = [cstr(u32(0x51f4b + 4 * k)) for k in range(24)]
sprites = [cstr(u32(0x51fab + 4 * k)) for k in range(6)]
prices = [u32(0x51fd3 + 4 * k) for k in range(20)]
shoptxt = {}
for lang, fn in SHOP_TXT.items():
    raw = open(os.path.join(GAME, 'LANGUAGE', fn), 'rb').read().decode('cp437')
    lines = [re.sub(r' {2,}', ' ', l).strip() for l in raw.split('\r\n') if l.strip()]
    shoptxt[lang] = lines
shop = {
    'picture': 'PICTURES/SHOP.LB_', 'font': 'FONTS/SHOP.FN_', 'cdCode': 4,
    'doneAnim': path_of(anims[20]), 'doneSprite': path_of(sprites[5]),
    'categories': []}
for c, name in enumerate(cats):
    levels = []
    for lv in range(4):
        levels.append({'level': lv + 1, 'price': prices[c * 4 + lv], 'anim': path_of(anims[c * 4 + lv]),
                       'description': {lang: shoptxt[lang][c * 4 + lv] if len(shoptxt[lang]) > c * 4 + lv else None
                                       for lang in LANGS}})
    shop['categories'].append({'id': name, 'iconSprite': path_of(sprites[c]), 'levels': levels})

# ---------------------------------------------------------------- championship
points = [u32(0x52bad + 4 * k) for k in range(8)]
prize = [u32(0x52bcd + 4 * k) for k in range(8)]

# ---------------------------------------------------------------- SFX
def sfx_bank(a):
    out = []
    while True:
        p, slot = struct.unpack_from('<IB', m, a)
        if p == 0:
            break
        out.append((path_of(cstr(p)), slot))
        a += 5
    return out


menu_bank = sfx_bank(0x55670)
race_bank = sfx_bank(0x55684)
shop_bank = sfx_bank(0x55706)
LABEL = {
    'SFX/SELECT.RAW': 'menu: select/confirm', 'SFX/OPTION.RAW': 'menu: change option', 'SFX/DONE.RAW': 'menu/shop: done',
    'SFX/LIGHT1.RAW': 'race start lights (red light beep, loaded into 2 slots)', 'SFX/LIGHT2.RAW': 'race start lights (go)',
    'SFX/DRILL.RAW': 'pit stop: air wrench (played repeatedly during a stop)', 'SFX/ROLL.RAW': 'race: rolling/tyre noise (inferred)',
    'SFX/CARCOLLT.RAW': 'race: car-to-car collision', 'SFX/BACKHIT.RAW': 'race: rear-end hit',
    'SFX/BARRIER2.RAW': 'race: hitting a barrier', 'SFX/NITRO.RAW': 'race: nitro boost',
    'SFX/ON_SNOW.RAW': 'race: driving on snow', 'SFX/ON_WASTE.RAW': 'race: driving on waste/rough ground',
    'SFX/BRAKES.RAW': 'race: braking', 'SFX/BRK_SNOW.RAW': 'race: braking on snow', 'SFX/SKID.RAW': 'race: skid',
    'SFX/PICKUPM.RAW': 'race: money pick-up (blue)', 'SFX/PICKUPN.RAW': 'race: nitro pick-up (red)',
    'SFX/WARNING.RAW': 'race: warning (played 3x in race-end/lap logic, inferred)',
    'SFX/TYRE1.RAW': 'shop: tyres level-1 animation', 'SFX/TYRE2.RAW': 'shop: tyres level-2 animation',
    'SFX/TYRE3.RAW': 'shop: tyres level-3 animation', 'SFX/TYRE4.RAW': 'shop: tyres level-4 animation',
    'SFX/PASSBY.RAW': 'shop: brakes level-1 animation, frame 1', 'SFX/HEAVBRK.RAW': 'shop: brakes level-1 frame 13 / level-2 frame 16',
    'SFX/CARTOON.RAW': 'shop: brakes level-2 animation, frame 1', 'SFX/PARTS.RAW': 'shop: brakes level-2 animation, frame 29',
    'SFX/SHRT1.RAW': 'shop: brakes level-3 animation, frame 10', 'SFX/SHRT2.RAW': 'shop: brakes level-4 animation, frame 11',
    'SFX/LRGSHAT.RAW': 'shop: brakes level-4 animation, frame 13 (large shatter)', 'SFX/OOOEEE.RAW': 'shop: brakes level-4 animation, frame 15',
    'SFX/ENGINE1.RAW': 'shop: engine level-1 animation, frame 1', 'SFX/ENGINE2.RAW': 'shop: engine animation (level 2, inferred)',
    'SFX/ENGINE3.RAW': 'shop: engine animation (level 3, inferred)', 'SFX/ENGINE4.RAW': 'shop: engine animation (level 4, inferred)',
    'SFX/FRRRP.RAW': 'shop: engine level-1 animation, frame 19', 'SFX/SQUEAK3.RAW': 'shop: mechanic level-1 animation, frames 13/18',
    'SFX/SQUEAK2.RAW': 'shop: mechanic level-1 animation, frame 23', 'SFX/SPANNER.RAW': 'shop: mechanic level-2 frames 5/10, level-4 frame 5',
    'SFX/SPANNER2.RAW': 'shop: mechanic level-3 animation, frame 13', 'SFX/RATCHET.RAW': 'shop: mechanic level-4 animation, frame 1',
    'SFX/SNORE.RAW': 'shop: pit crew level-1 animation (the slow crew snoring)', 'SFX/DR_SHRT1.RAW': 'shop: pit crew level-2/3 animation, frame 1',
    'SFX/TAKE.RAW': 'shop: pit crew level-4 animation, frames 16/21', 'SFX/SUPER.RAW': 'shop: pit crew level-4 animation, frames 1/18/28',
    'SFX/THUD.RAW': 'shop: pit crew level-4 animation, frames 36/40',
}
for k in range(1, 9):
    LABEL['SFX/POS%d.RAW' % k] = 'race: position %d (pos1..pos8 loaded as consecutive slots; inferred: announcer/jingle for finishing place)' % k
RATE = {}
for f, _ in menu_bank + race_bank:
    RATE[f] = 11025
for f, _ in shop_bank:
    RATE[f] = 22050
sfx = []
for fn in sorted(os.listdir(os.path.join(GAME, 'SFX'))):
    p = 'SFX/' + fn.upper()
    bank = 'menu' if p in dict(menu_bank) else 'race' if p in dict(race_bank) else 'shop' if p in dict(shop_bank) else None
    slot = (dict(menu_bank).get(p) if bank == 'menu' else dict(race_bank).get(p) if bank == 'race'
            else dict(shop_bank).get(p) if bank == 'shop' else None)
    sfx.append({'file': p, 'referenced': bank is not None, 'bank': bank, 'slot': slot,
                'sampleRate': RATE.get(p, 11025), 'sampleRateEvidence': 'play call constant' if bank else 'default (unreferenced file)',
                'format': 'unsigned 8-bit mono PCM, no header',
                'label': LABEL.get(p, 'unused by NITRO.EXE' if bank is None else None)})

# ---------------------------------------------------------------- surfaces (DATA plane 1, values 1..15)
surfaces = [{'code': k + 1, 'params': list(m[0x51024 + 5 * k:0x51029 + 5 * k])} for k in range(15)]

# ---------------------------------------------------------------- strings
misc = {}
for a in (0x5b299, 0x5b2ba, 0x5b2e5, 0x5b2ed, 0x5b3db, 0x5b3eb, 0x5b3f7, 0x5b404, 0x5b410, 0x5b416, 0x5b41c,
          0x5b432, 0x5b444, 0x5b770, 0x5b786, 0x5b799, 0x5b7af, 0x5b7c7, 0x5b831, 0x5b848, 0x5b7e2, 0x5b7f8,
          0x5b80a, 0x5b823, 0x5baa7, 0x5babb, 0x5b672, 0x5b677, 0x5b693, 0x5b1e8, 0x5b1f5, 0x5b201, 0x5b20d,
          0x5b216, 0x5b221, 0x5b22a):
    misc['0x%x' % a] = cstr(a)
positions = [cstr(0x5b4b6 + 5 * k).strip() for k in range(8)]

exe_md5 = hashlib.md5(open(EXE, 'rb').read()).hexdigest()
data = {
    '$comment': 'Generated by tools/exe/gen_gamedata.py from NITRO.EXE tables; evidence in docs/findings/exe.md. null = unknown.',
    'source': {'exe': 'NITRO.EXE', 'md5': exe_md5, 'size': os.path.getsize(EXE)},
    'languages': [{'id': l, 'cfgLetter': LANG_CFG[l], 'shopText': 'LANGUAGE/' + SHOP_TXT[l]} for l in LANGS],
    'modes': {
        'linkMode': ['SINGLE', 'NETWORK'],
        'gameMode': [
            {'id': 'arcade', 'label': 'ARCADE', 'tracks': arcade,
             'notes': 'single races; track picked from the ARCADE TRACK list'},
            {'id': 'management', 'label': 'MANAGEMENT', 'tracks': management,
             'notes': 'championship: points + prize money per finishing place, shop between races'}],
        'difficulty': ['EASY', 'NORMAL', 'HARD'],
        'viewMode': ['SCROLLING', 'SPLIT', 'WHOLE TRACK'],
        'players': {'menuValues': [1, 2, 3], 'note': 'value list holds strings 1..8 but its count field is 3 (count presumably raised for network play: guess)'},
        'localPlayers': 3,
        'controllers': ['KEYBOARD', 'JOYSTICK 1', 'JOYSTICK 2'],
        'network': 'IPX, socket number option (default 2408)',
        'cheat': {'keys': 'N I T R O X typed on a splash screen', 'effect': 'shop sets money to 500000 (verified in code)'}},
    'menus': SCREENS,
    'screens': [
        {'id': 'legal', 'picture': 'PICTURES/LEGAL.LB_', 'cdCode': 10},
        {'id': '3do-logo', 'picture': 'PICTURES/3DOLOGO.LB_', 'cdCode': 10},
        {'id': 'torc-logo', 'picture': 'PICTURES/TORCLOGO.LB_', 'cdCode': 10},
        {'id': 'main-menu', 'picture': 'PICTURES/MAIN.LB_', 'font': 'FONTS/MENU.FN_', 'sfx': ['SFX/SELECT.RAW', 'SFX/OPTION.RAW', 'SFX/DONE.RAW']},
        {'id': 'options', 'picture': 'PICTURES/OPTIONS.LB_', 'font': 'FONTS/MENU.FN_'},
        {'id': 'network-options', 'picture': 'PICTURES/NET.LB_', 'font': 'FONTS/MENU.FN_'},
        {'id': 'game-setup-single', 'picture': 'PICTURES/SINGLE.LB_', 'font': 'FONTS/MENU.FN_'},
        {'id': 'game-setup-network', 'picture': 'PICTURES/MULTINET.LB_', 'font': 'FONTS/MENU.FN_'},
        {'id': 'controllers', 'picture': 'PICTURES/CONTROL.LB_', 'anim': 'ANIMS/CONTROL.AN_', 'sprites': 'SPRITES/CONTROL.SP_', 'font': 'FONTS/STANDARD.FN_'},
        {'id': 'player-names', 'picture': 'PICTURES/NAMES.LB_', 'sprites': 'SPRITES/NAMES.SP_', 'font': 'FONTS/MENU.FN_'},
        {'id': 'shop', 'picture': 'PICTURES/SHOP.LB_', 'font': 'FONTS/SHOP.FN_', 'cdCode': 4,
         'anims': [path_of(a) for a in anims[:21]], 'sprites': [path_of(s) for s in sprites]},
        {'id': 'race-loading', 'picture': 'PICTURES/PRE%02d.LB_', 'notes': 'per-track preview shown while the race loads'},
        {'id': 'race', 'picture': 'TRACKS/TRACK%02d.LB_', 'font': 'FONTS/INGAME.FN_',
         'sprites': ['SPRITES/CARDD.SP_', 'SPRITES/CAR%02d.SP_ (some tracks)', 'SPRITES/CROWD%02d.SP_', 'SPRITES/PITMEN.SP_', 'SPRITES/PICKUPS.SP_', 'SPRITES/TRAF%02d.SP_'],
         'data': ['MASKS/TRACK%02dM.LB_', 'DATA/TRACK%02d.DA_', 'PATHS/P_%02d_0n.BI_', 'MOTION/*.GRD', 'CAR2CAR.DA_'],
         'cdCode': 'per track (tracks[].cdCode)'},
        {'id': 'network-wait', 'picture': 'PICTURES/NETPIC.LB_', 'sprites': 'SPRITES/RACEP.SP_', 'font': 'FONTS/MENU.FN_'},
        {'id': 'race-placings', 'picture': 'PICTURES/RACE_P.LB_', 'sprites': 'SPRITES/RACEP.SP_', 'font': 'FONTS/SHOP.FN_', 'cdCode': 4},
        {'id': 'overall-placings', 'picture': 'PICTURES/OVER_P.LB_', 'sprites': 'SPRITES/RACEP.SP_', 'font': 'FONTS/SHOP.FN_'},
        {'id': 'game-over', 'picture': 'PICTURES/GAMEOVER.LB_', 'cdCode': 3},
        {'id': 'credits', 'pictures': ['PICTURES/CREDITS1.LB_', 'PICTURES/CREDITS2.LB_', 'PICTURES/CREDITS3.LB_', 'PICTURES/CREDITS4.LB_']},
        {'id': 'no-ending', 'picture': 'PICTURES/EASY.LB_', 'font': 'FONTS/MENU.FN_',
         'notes': 'shown when the championship is finished but not 1st, or on EASY'},
        {'id': 'game-won', 'picture': 'PICTURES/CONGRATU.LB_', 'anim': 'ANIMS/GAMEWON.AN_', 'font': 'FONTS/MENU.FN_', 'cdCode': 13},
    ],
    'cdAudio': {'mechanism': 'int 0x80 with EAX = code (0x80 init with drive letter in ECX, 0x81 stop, 0x82 ?, 0x85 set volume)',
                'codeToCdTrack': 'guess: CD track = code + 1 (CD track 1 is data and code 1 is used for races)'},
    'tracks': tracks,
    'cars': {
        'sprites': 'SPRITES/CARDD.SP_',
        'models': 8,
        'framesPerModel': 269,
        'notes': '8 car models x 269 frames; 32 headings (0-16 stored, 17-31 drawn mirrored) in several sets. '
                 'Per-track SPRITES/CARnn.SP_ hold 8 models x V variants x 32 headings (V = frames/256) '
                 'used where DATA plane 0 holds a variant number 1..V (ramps/slopes).',
        'names': None, 'stats': None},
    'shop': shop,
    'championship': {'pointsByPlace': points, 'prizeMoneyByPlace': prize, 'currency': 'pounds (README)'},
    'surfaces': surfaces,
    'sfx': sfx,
    'strings': {
        'menus': 'see menus[].items[].label / values (5 languages)',
        'positions': positions,
        'english': misc},
    'unreferencedFiles': ['ANIMS/TITLE.AN_', 'PICTURES/TITLE.LB_', 'PICTURES/NEARLY.LB_', 'FONTS/INFO.FN_',
                          'MOTION/T29_.GRD', 'SPRITES/HANDLING.SP_', 'SFX/AMBER.RAW', 'SFX/BRAKES2.RAW',
                          'SFX/CAMERA.RAW', 'SFX/DR_SHRT2.RAW', 'SFX/SKIDSNOW.RAW', 'MENU.RAW', 'TEST.HMP', 'TEST.HMI', 'TEST.RAW'],
    'referencedMissing': ['SFX/CD_ROM.DRV (string left inside the embedded real-mode CD helper; never opened)'],
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w') as f:
    json.dump(data, f, indent=1, ensure_ascii=False)
print('wrote', OUT)
