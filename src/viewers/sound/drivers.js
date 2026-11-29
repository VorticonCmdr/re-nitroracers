// HMI Sound Operating System support files: driver libraries (*.386), HMISET.CFG, RM.DRV.
// Small explanatory viewer: what the file is, which drivers it contains (scanned at runtime), and which
// ones the shipped configuration selects.
const DRIVER_FILES = {
  'HMIDRV.386': { kind: 'digital', title: 'HMI SOS digital audio drivers', body: 'Library of protected-mode drivers for sample playback (the .RAW sound effects). The setup writes the chosen device ID to HMISET.CFG; NITRO.EXE loads the matching driver from here at start-up.' },
  'HMIMDRV.386': { kind: 'midi', title: 'HMI SOS MIDI drivers', body: 'Library of MIDI drivers (OPL2/OPL3 FM, AWE32, MPU-401, MT-32, UltraSound, PC speaker). NITRO.EXE initialises the MIDI system with MELODIC.BNK / DRUM.BNK but never plays a song — its music is CD audio.' },
  'HMIDET.386': { kind: 'detect', title: 'HMI SOS hardware detection drivers', body: 'Probe routines used by the setup utility to auto-detect the installed sound card, port, IRQ and DMA.' },
};

/** Scan a driver library for its records: name "*.com\0", device id at +40, description and device name. */
export function scanDrivers(bytes) {
  const out = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin = (o, n) => { let s = ''; for (let i = 0; i < n && o + i < bytes.length; i++) s += String.fromCharCode(bytes[o + i]); return s; };
  for (let o = 0; o + 48 < bytes.length; o++) {
    // ".com\0"
    if (bytes[o] !== 0x2e || bytes[o + 1] !== 0x63 || bytes[o + 2] !== 0x6f || bytes[o + 3] !== 0x6d || bytes[o + 4] !== 0) continue;
    let s = o; while (s > 0 && s > o - 9 && /[a-z0-9_]/.test(String.fromCharCode(bytes[s - 1]))) s--;
    if (o - s < 2) continue;
    const name = latin(s, o + 4 - s);
    const id = dv.getUint32(s + 40, true);
    const size = dv.getUint32(s + 36, true);
    const text = latin(s + 48, 600);
    const desc = /(HMI [^\r\n\0]{4,80})/.exec(text)?.[1]?.trim() || '';
    const dev = /\x1a([\x20-\x7e]{2,60})\0/.exec(text)?.[1]?.trim() || '';
    out.push({ offset: s, name, id, size, desc, device: dev });
  }
  return out;
}

export function parseCfg(text) {
  const out = {};
  let sec = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*\[(.+)\]/.exec(line);
    if (m) { sec = m[1].trim(); out[sec] = {}; continue; }
    const kv = /^\s*([^=;]+?)\s*=\s*(.*?)\s*$/.exec(line);
    if (kv && sec) out[sec][kv[1]] = kv[2];
  }
  return out;
}

async function configuredIds(ctx) {
  const a = ctx.data.get('HMISET.CFG');
  if (!a) return {};
  const { text } = await ctx.data.readText(a);
  const cfg = parseCfg(text);
  const id = (v) => { const n = parseInt(v, 16); return Number.isFinite(n) && n !== 0xffffffff ? n : null; };
  return { digital: id(cfg.DIGITAL?.DeviceID), midi: id(cfg.MIDI?.DeviceID), cfg };
}

export async function renderDrivers(container, asset, ctx) {
  const { h, formatInt, formatBytes, hex } = ctx.ui;
  const ids = await configuredIds(ctx);
  if (ctx.disposed) return;
  const page = h('div.drv');
  container.append(page);
  const head = (title, body, eyebrow) => h('div.drv-head', h('div.snd-eyebrow', eyebrow), h('h2.snd-title', title), h('p.drv-body', body));

  if (DRIVER_FILES[asset.name]) {
    const info = DRIVER_FILES[asset.name];
    const bytes = (await ctx.data.readAsset(asset)).bytes;
    if (ctx.disposed) return;
    const drivers = scanDrivers(bytes);
    const sel = info.kind === 'midi' ? ids.midi : ids.digital;
    const q = h('input.sb-search', { type: 'search', placeholder: 'Filter drivers…', 'aria-label': 'Filter drivers' });
    const tbody = h('tbody');
    const paint = () => {
      const f = q.value.trim().toLowerCase();
      tbody.replaceChildren(...drivers.filter((d) => !f || `${d.name} ${d.device} ${d.desc} ${d.id.toString(16)}`.toLowerCase().includes(f)).map((d) => h('tr', { class: d.id === sel && info.kind !== 'detect' ? 'cur' : '' },
        h('td.mono', d.name), h('td.mono', `0x${hex(d.id, 4)}`), h('td', d.device || h('span.dim', '—')), h('td.dim', d.desc), h('td.mono.num', formatInt(d.size)), h('td.mono.dim.num', `0x${hex(d.offset, 5)}`))));
    };
    q.addEventListener('input', paint);
    paint();
    const uniqueIds = new Set(drivers.map((d) => d.id)).size;
    page.append(
      head(info.title, info.body, `${asset.name} · ${formatBytes(asset.size)} · Human Machine Interfaces, 1992–1996`),
      h('div.drv-bar', h('span.mono', `${drivers.length} driver records · ${uniqueIds} device IDs`),
        info.kind === 'detect' ? null : sel ? h('span.snd-chip.chip-good', `configured: 0x${hex(sel, 4)} (${ids.cfg?.[info.kind === 'midi' ? 'MIDI' : 'DIGITAL']?.DeviceName?.trim()})`)
          : h('a.snd-chip', { href: ctx.routes.asset('HMISET.CFG'), attrs: { 'data-tip': 'The HMISET.CFG on the CD is the unconfigured template; the setup writes the chosen device ID at install time' } }, 'HMISET.CFG on the CD: no device selected'),
        h('div.spacer'), h('div.sb-search-wrap', q)),
      h('div.drv-table-wrap', h('table.drv-table', h('thead', h('tr', ['Driver', 'Device ID', 'Device', 'Description', 'Code bytes', 'Offset'].map((t) => h('th', t)))), tbody)),
      h('p.snd-note.dim', 'Records found at runtime by scanning for the “name.com” headers (device ID at +40, code length at +36). The u32 at offset 0 is 0x33 in all three libraries — not a record count. See ', h('a.link', { href: ctx.docs.route('findings/audio.md') }, 'findings/audio.md'), ' §5.'));
    return;
  }

  if (asset.name === 'HMISET.CFG') {
    const libs = {};
    for (const n of ['HMIDRV.386', 'HMIMDRV.386']) { const a = ctx.data.get(n); if (a) libs[n] = scanDrivers((await ctx.data.readAsset(a)).bytes); }
    if (ctx.disposed) return;
    const card = (title, sec, lib, id) => {
      const drv = (libs[lib] || []).filter((d) => d.id === id);
      return h('div.snd-panel',
        h('div.snd-panel-head', h('span.snd-panel-title', title)),
        h('dl.snd-kv', Object.entries(sec || {}).flatMap(([k, v]) => [h('dt', k), h('dd.mono', v.trim())]),
          h('dt', 'Driver'), id == null
            ? h('dd', h('span.tone-warn', 'none selected'), h('span.dim', ' — template value (−1 / 0xFFFFFFFF)'))
            : h('dd', drv.length ? drv.map((d, i) => [i ? ', ' : '', h('span.mono', d.name)]) : h('span.dim', 'not found'), drv[0] ? h('span.dim', ` — ${drv[0].desc}`) : null, ' in ', h('a.link', { href: ctx.routes.asset(lib) }, lib))));
    };
    page.append(
      head('HMI sound configuration', 'Read by NITRO.EXE at start-up to initialise HMI SOS: Digital = the sound-effects device, MIDI = the FM/MIDI device (only used for bank loading — the game plays no MIDI music). The setup utility (SSETP.EXE) rewrites this file on the hard disk when you pick a sound card.', 'HMISET.CFG'),
      ids.digital == null && ids.midi == null ? h('div.song-banner', h('div', h('strong', 'Unconfigured template. '), 'The copy on the CD selects no device (name “No … Device”, IRQ/DMA −1, port and ID 0xFFFFFFFF); an installed game has the user’s card here, e.g. Sound Blaster 16 (0xE015) + OPL3 FM (0xA009).')) : null,
      h('div.drv-cards', card('Digital audio (sound effects)', ids.cfg?.DIGITAL, 'HMIDRV.386', ids.digital), card('MIDI', ids.cfg?.MIDI, 'HMIMDRV.386', ids.midi)),
      h('p.snd-note.dim', 'Mixing is 8-bit mono (SSETP.INI: Stereo = No, 16Bit = No). The SFX are played at 11 025 Hz (race/menu) or 22 050 Hz (shop) — see the ', h('a.link', { href: ctx.routes.category('sounds') }, 'soundboard'), '.'));
    return;
  }

  // RM.DRV
  page.append(
    head('Real-mode CD helper', 'Despite the name this is not a sound driver: 16-bit real-mode code (it starts with push bx/cx/dx/si/di/bp) loaded by NITRO.EXE next to the HMI configuration strings. It contains the strings of Peter Jones’ 1993 “CD information reader” (MSCDEX queries) — the helper the game uses to talk to the CD-ROM driver for CD-audio playback.', `RM.DRV · ${formatBytes(asset.size)}`),
    h('p.snd-note.dim', 'Open the Hex or Text tab to browse the code and strings. Details: ', h('a.link', { href: ctx.docs.route('findings/cd-audio.md') }, 'findings/cd-audio.md'), ' and ', h('a.link', { href: ctx.docs.route('findings/exe.md') }, 'findings/exe.md'), '.'));
}
