// Keyboard manager: global bindings + a stack of layers (the active viewer's bindings take precedence).
// Combos: 'k', 'shift+?', 'mod+k' (⌘ on mac, Ctrl elsewhere), 'ArrowLeft', chords 'g p'.
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function norm(e) {
  const parts = [];
  if (e.metaKey || e.ctrlKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  let k = e.key;
  if (k === ' ') k = 'Space';
  if (k.length === 1) k = k.toLowerCase();
  if (e.shiftKey && k.length > 1 && !['?'].includes(k)) parts.push('shift');
  parts.push(k);
  return parts.join('+');
}
const isTyping = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !(t.type === 'range' || t.type === 'checkbox' || t.type === 'radio' || t.type === 'button');

export function createKeys() {
  const global = []; // { combo, fn, desc, group, when? }
  const layers = []; // arrays of bindings
  let pending = null, pendingTimer = 0;

  function match(list, combo, e) {
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i];
      if (b.combo === combo && (!b.when || b.when(e))) return b;
    }
    return null;
  }

  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const combo = norm(e);
    const typing = isTyping(e.target);
    if (typing && !combo.startsWith('mod+') && combo !== 'Escape') return;
    const full = pending ? `${pending} ${combo}` : combo;
    const lists = [...layers.slice().reverse(), global];
    // Layers first (newest on top), then global bindings. A handler that returns `false` declines the
    // key: matching continues with the next layer / the global bindings (and the browser default).
    for (const list of lists) {
      const b = match(list, full, e);
      if (!b || (b.allowInInput === false && typing)) continue;
      if (b.fn(e) === false) continue;
      clearTimeout(pendingTimer); pending = null;
      e.preventDefault();
      return;
    }
    if (pending) { pending = null; return; }
    // chord prefix?
    if (!pending && !typing && lists.some((l) => l.some((b) => b.combo.startsWith(`${combo} `)))) {
      pending = combo; clearTimeout(pendingTimer); pendingTimer = setTimeout(() => { pending = null; }, 1200);
      e.preventDefault();
      return;
    }
    pending = null;
  });

  return {
    /** bind(combo | combo[], fn, { desc, group }) -> unbind */
    bind(combo, fn, meta = {}) {
      const list = [].concat(combo).map((c) => ({ combo: c, fn, ...meta }));
      global.push(...list);
      return () => list.forEach((b) => global.splice(global.indexOf(b), 1));
    },
    /** Push a layer of bindings { combo: fn | { fn, desc } }; returns pop(). Used by viewers via ctx.keys(). */
    layer(map, group = 'Viewer') {
      const list = Object.entries(map).map(([combo, v]) => (typeof v === 'function' ? { combo, fn: v, group } : { combo, group, ...v }));
      layers.push(list);
      return () => { const i = layers.indexOf(list); if (i >= 0) layers.splice(i, 1); };
    },
    /** For the shortcut sheet: all described bindings grouped. */
    describe() {
      const out = new Map();
      for (const b of [...global, ...layers.flat()]) {
        if (!b.desc) continue;
        const g = b.group || 'General';
        if (!out.has(g)) out.set(g, []);
        const arr = out.get(g);
        const existing = arr.find((x) => x.desc === b.desc);
        if (existing) existing.combos.push(b.combo); else arr.push({ desc: b.desc, combos: [b.combo] });
      }
      return out;
    },
  };
}

/** Pretty-print a combo for display: 'mod+k' -> ['⌘','K'] */
export function comboKeys(combo) {
  return combo.split(' ').map((part) => part.split(/\+(?=.)/).map((k) => ({
    mod: isMac ? '⌘' : 'Ctrl', alt: isMac ? '⌥' : 'Alt', shift: '⇧', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
    Space: 'Space', Escape: 'Esc', Enter: '↵', '[': '[', ']': ']',
  }[k] || (k.length === 1 ? k.toUpperCase() : k))));
}
