// Sound plug-in: SFX soundboard + detail (waveform, spectrogram, rate/pitch/loop, export), the HMI test song
// (FM render, piano roll, mute/solo, .mid export), the AdLib instrument banks (patch anatomy + audition
// keyboard) and the HMI SOS driver/config files. Heavy modules are loaded lazily inside render/thumbnail.
import { defineViewer, defineCollection } from '../registry.js';
import { sfxMeta } from '../../formats/sfx-meta.js';
import { animLinks } from './links.js';
import './sound.css';

const isSfx = (a) => a.source === 'iso' && a.ext === 'RAW' && !a.cdOnly;
const isSong = (a) => a.source === 'iso' && (a.ext === 'HMP' || a.ext === 'HMI') && !a.cdOnly;
const isBank = (a) => a.source === 'iso' && a.ext === 'BNK' && !a.cdOnly;
let GAMEDATA = null; // warmed by render() so the sync related() hook can use shop-animation labels
const warm = (ctx) => { if (!GAMEDATA) ctx.gamedata().then((g) => { GAMEDATA = g; }).catch(() => {}); };

export default [
  defineViewer({
    id: 'sfx',
    title: 'Sound',
    match: (a) => (isSfx(a) ? 80 : 0),
    async render(container, asset, ctx) {
      warm(ctx);
      const { renderSfx } = await import('./sfx.js');
      return renderSfx(container, asset, ctx);
    },
    async thumbnail(asset, ctx) {
      warm(ctx);
      const { sfxThumb } = await import('./thumbs.js');
      return sfxThumb(asset, ctx);
    },
    related(asset, ctx) {
      const out = [];
      const meta = sfxMeta(asset.name);
      if (asset.name === 'PICKUPM.RAW') out.push({ path: 'SFX/PICKUPN.RAW', label: 'PICKUPN.RAW', why: 'byte-identical' });
      if (asset.name === 'PICKUPN.RAW') out.push({ path: 'SFX/PICKUPM.RAW', label: 'PICKUPM.RAW', why: 'byte-identical' });
      const label = GAMEDATA?.sfx?.find((x) => x.file === asset.path)?.label || '';
      for (const l of animLinks(label, ctx, asset.name)) out.push({ path: l.path, label: l.path.replace('ANIMS/', ''), why: l.onStart ? 'shop animation, on select' : l.frames.length ? `shop animation, frame ${[...new Set(l.frames)].join('/')}` : 'shop animation that plays it' });
      if (meta.set === 'setup') out.push({ path: 'SSETP.INI', label: 'SSETP.INI', why: 'DigitalTest = test.raw' });
      return out.filter((r) => ctx.data.get(r.path));
    },
  }),

  defineViewer({
    id: 'hmi-song',
    title: 'Piano roll',
    match: (a) => (isSong(a) ? 80 : 0),
    async render(container, asset, ctx) {
      const { renderSong } = await import('./song.js');
      return renderSong(container, asset, ctx);
    },
    async thumbnail(asset, ctx) {
      const { songThumb } = await import('./thumbs.js');
      return songThumb(asset, ctx);
    },
    related(asset, ctx) {
      const other = asset.ext === 'HMP' ? 'TEST.HMI' : 'TEST.HMP';
      return [
        { path: other, label: other, why: 'same song, other container' },
        { path: 'MELODIC.BNK', label: 'MELODIC.BNK', why: 'FM instrument patches' },
        { path: 'DRUM.BNK', label: 'DRUM.BNK', why: 'FM drum patches' },
        { path: 'SSETP.INI', label: 'SSETP.INI', why: 'MIDITest = test.hmi' },
      ].filter((r) => ctx.data.get(r.path));
    },
  }),

  defineViewer({
    id: 'adlib-bank',
    title: 'Instruments',
    match: (a) => (isBank(a) ? 80 : 0),
    async render(container, asset, ctx) {
      const { renderBank } = await import('./bank.js');
      return renderBank(container, asset, ctx);
    },
    async thumbnail(asset, ctx) {
      const { bankThumb } = await import('./thumbs.js');
      return bankThumb(asset, ctx);
    },
    related(asset, ctx) {
      const other = asset.base.toUpperCase() === 'DRUM' ? 'MELODIC.BNK' : 'DRUM.BNK';
      return [{ path: other, label: other, why: 'companion bank' }, { path: 'TEST.HMI', label: 'TEST.HMI', why: 'the song these patches were made for' }].filter((r) => ctx.data.get(r.path));
    },
  }),

  defineViewer({
    id: 'sos-driver',
    title: 'Sound system',
    match: (a) => {
      if (a.source !== 'iso' || a.cdOnly || a.dir) return 0;
      if (['HMIDRV.386', 'HMIMDRV.386', 'HMIDET.386'].includes(a.name)) return 60;
      return a.name === 'HMISET.CFG' || a.name === 'RM.DRV' ? 45 : 0;
    },
    async render(container, asset, ctx) {
      const { renderDrivers } = await import('./drivers.js');
      return renderDrivers(container, asset, ctx);
    },
  }),

  defineCollection({
    id: 'soundboard',
    category: 'sounds',
    title: 'Soundboard',
    async items() { return []; },
    async render(container, ctx) {
      warm(ctx);
      const { renderSoundboard } = await import('./soundboard.js');
      return renderSoundboard(container, ctx);
    },
  }),
];
