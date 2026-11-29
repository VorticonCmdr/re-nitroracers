// docs/**/*.md as raw strings (separate chunk; see docs.js).
export const RAW = import.meta.glob('/docs/**/*.md', { eager: true, query: '?raw', import: 'default' });
