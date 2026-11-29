// Minimal observable state + persisted user settings.

/** createStore(initial) -> { get(), set(patch|fn), subscribe(fn) -> unsubscribe } */
export function createStore(initial) {
  let state = initial;
  const subs = new Set();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : { ...state, ...patch };
      if (next === state) return;
      const prev = state; state = next;
      for (const fn of [...subs]) { try { fn(state, prev); } catch (e) { console.error(e); } }
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

/** Simple event emitter. */
export function createEmitter() {
  const map = new Map();
  return {
    on(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); return () => map.get(type)?.delete(fn); },
    emit(type, ...args) { for (const fn of [...(map.get(type) || [])]) { try { fn(...args); } catch (e) { console.error(e); } } },
  };
}

const PREFIX = 'nitro-viewer:';
function safeGet(k) { try { const v = localStorage.getItem(PREFIX + k); return v == null ? undefined : JSON.parse(v); } catch { return undefined; } }
function safeSet(k, v) { try { if (v === undefined) localStorage.removeItem(PREFIX + k); else localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch { /* private mode */ } }

/**
 * Persisted settings (localStorage, namespaced). Keys are free-form strings; plug-ins should prefix
 * theirs with their viewer id, e.g. 'sprites.showHotspot'.
 *   settings.get(key, fallback)   settings.set(key, value)   settings.subscribe(key, fn) -> unsubscribe
 */
export function createSettings(defaults = {}) {
  const subs = new Map();
  const mem = new Map();
  return {
    get(key, fallback) {
      if (mem.has(key)) return mem.get(key);
      const v = safeGet(key);
      const out = v !== undefined ? v : key in defaults ? defaults[key] : fallback;
      mem.set(key, out);
      return out;
    },
    set(key, value) {
      mem.set(key, value); safeSet(key, value);
      for (const fn of [...(subs.get(key) || [])]) { try { fn(value); } catch (e) { console.error(e); } }
      for (const fn of [...(subs.get('*') || [])]) { try { fn(key, value); } catch (e) { console.error(e); } }
    },
    subscribe(key, fn) { if (!subs.has(key)) subs.set(key, new Set()); subs.get(key).add(fn); return () => subs.get(key)?.delete(fn); },
  };
}
