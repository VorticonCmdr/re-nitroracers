// "?" keyboard shortcut sheet, generated from the live key bindings (global + active viewer).
import { h } from '../ui/dom.js';
import { comboKeys } from './keys.js';

const STATIC = [
  ['Lists & grids', [['Move selection', ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']], ['Open selected', ['Enter']], ['First / last', ['Home', 'End']]]],
  ['Image stage', [['Zoom in / out', ['+', '-']], ['Fit / 1:1 / 2× …', ['0', '1', '2']], ['Pan', ['ArrowLeft', 'ArrowRight']], ['Pixel grid', ['shift+g']], ['Background', ['b']], ['Zoom (mouse)', ['wheel']], ['Pan (mouse)', ['drag']]]],
  ['Hex view', [['Go to offset', ['mod+g']], ['Extend selection', ['shift+ArrowRight']], ['Copy selection', ['mod+c']]]],
  ['Transport', [['Play / pause', ['Space']], ['Step frame', ['ArrowLeft', 'ArrowRight']], ['Loop', ['l']]]],
];

export function openShortcuts(app) {
  if (document.querySelector('.shortcuts')) return;
  const prev = document.activeElement;
  const groups = [...app.keys.describe().entries()].map(([g, list]) => [g, list.map((x) => [x.desc, x.combos])]);
  const all = [...groups, ...STATIC];
  const keyEl = (combo) => h('span.kbds', comboKeys(combo).map((chord, i) => [i ? h('span.dim', ' then ') : null, chord.map((k) => h('kbd', k))]));
  const box = h('div.modal.shortcuts', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keyboard shortcuts', tabindex: '-1' },
    h('div.modal-head', h('h2', 'Keyboard shortcuts'), h('button.btn.btn-ghost.btn-sm', { type: 'button', on: { click: () => close() } }, 'Close')),
    h('div.sc-grid', all.map(([g, list]) => h('section.sc-group', h('h3', g), h('dl', list.map(([desc, combos]) => h('div.sc-row', h('dt', desc), h('dd', combos.slice(0, 4).map(keyEl)))))))));
  const scrim = h('div.modal-scrim', { on: { pointerdown: (e) => { if (e.target === scrim) close(); } } }, box);
  document.body.append(scrim);
  requestAnimationFrame(() => scrim.classList.add('in'));
  box.focus();
  const onKey = (e) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);
  function close() { window.removeEventListener('keydown', onKey, true); scrim.remove(); prev?.focus?.(); }
}
