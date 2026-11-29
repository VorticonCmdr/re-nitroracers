// Grid thumbnails: SFX → mini waveform, songs → mini piano roll, banks → patch map.
import { loadSfx, soundPeaks, sfxMeta, categoryInfo, cssColor, loadSong, loadBanks, bankUsage } from './shared.js';

const W = 320, H = 240;
const canvas = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };

export async function sfxThumb(asset, ctx) {
  const snd = await loadSfx(ctx, asset);
  const c = canvas(), g = c.getContext('2d');
  const meta = sfxMeta(asset.name);
  const col = cssColor(categoryInfo(meta.category).color);
  const n = 106, bw = W / n;
  const { peak, rms } = soundPeaks(snd, n);
  const mid = H / 2;
  for (let i = 0; i < n; i++) {
    const ph = Math.max(1, Math.pow(peak[i], 0.75) * (H * 0.4));
    const rh = Math.max(1, Math.pow(rms[i], 0.75) * (H * 0.4));
    g.globalAlpha = 0.35; g.fillStyle = col; g.fillRect(i * bw + 0.5, mid - ph, bw - 1, ph * 2);
    g.globalAlpha = 1; g.fillRect(i * bw + 0.5, mid - rh, bw - 1, rh * 2);
  }
  if (meta.set === 'unused') { g.globalAlpha = 0.9; g.fillStyle = cssColor('var(--yellow)'); g.fillRect(0, H - 6, W, 6); }
  return c;
}

export async function songThumb(asset, ctx) {
  const song = await loadSong(ctx, asset.path);
  const { songNotes } = await import('../../formats/hmp.js');
  const notes = songNotes(song, { device: 0xa002 });
  const c = canvas(), g = c.getContext('2d');
  const pitched = notes.filter((n) => n.channel !== 9);
  const lo = Math.min(...pitched.map((n) => n.note)) - 1, hi = Math.max(...pitched.map((n) => n.note)) + 1;
  const dur = song.duration, drumH = 34;
  const rh = (H - drumH - 12) / (hi - lo + 1);
  for (const n of notes) {
    g.fillStyle = `hsl(${(n.track * 137.5 + 18) % 360} 72% 62%)`;
    g.globalAlpha = 0.45 + 0.55 * (n.velocity / 127);
    const x = (n.start / dur) * W, w = Math.max(1, ((n.end - n.start) / dur) * W);
    if (n.channel === 9) g.fillRect(x, H - drumH + ((n.note * 7) % (drumH - 6)), 1.5, 3);
    else g.fillRect(x, 6 + (hi - n.note) * rh, w, Math.max(1.5, rh - 0.5));
  }
  return c;
}

export async function bankThumb(asset, ctx) {
  const [banks, usage] = await Promise.all([loadBanks(ctx), bankUsage(ctx)]);
  const drum = asset.base.toUpperCase() === 'DRUM';
  const bank = drum ? banks.drum : banks.melodic;
  const use = drum ? usage.drums : usage.programs;
  const c = canvas(), g = c.getContext('2d');
  const cols = 16, rows = 8, pad = 12, gap = 3;
  const cw = (W - pad * 2 - gap * (cols - 1)) / cols, ch = (H - pad * 2 - gap * (rows - 1)) / rows;
  const accent = cssColor('var(--accent)'), fg = cssColor('var(--fg-2)'), faint = cssColor('var(--bg-4)');
  for (let i = 0; i < 128; i++) {
    const p = bank.instruments[i];
    const x = pad + (i % cols) * (cw + gap), y = pad + Math.floor(i / cols) * (ch + gap);
    g.fillStyle = !p || p.blank ? faint : use.has(i) ? accent : fg;
    g.globalAlpha = !p || p.blank ? 0.6 : 1;
    g.beginPath(); g.roundRect ? g.roundRect(x, y, cw, ch, 3) : g.rect(x, y, cw, ch); g.fill();
  }
  return c;
}
