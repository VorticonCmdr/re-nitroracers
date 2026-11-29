// Shared UI components — the toolkit handed to every viewer as `ctx.ui`.
export * from './dom.js';
export { icon, ICONS } from './icons.js';
export * from './controls.js';
export { renderInspector, section, table } from './inspector.js';
export { createVirtualGrid } from './vgrid.js';
export { createHexView } from './hexview.js';
export { createStage, indexedToImageData, paletteLut, ZOOM_STEPS, BACKGROUNDS } from './stage.js';
export { createPaletteGrid } from './palette.js';
export { createTransport } from './transport.js';
export { createWaveform } from './waveform.js';
export { fuzzy, highlight } from './fuzzy.js';
