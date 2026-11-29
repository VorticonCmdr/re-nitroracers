// Node file-backed byte source (for tests / tools). Not for the browser bundle.
import { open } from 'node:fs/promises';

/** @param {string} path */
export async function createFileSource(path) {
  const fh = await open(path, 'r');
  const { size } = await fh.stat();
  return {
    size,
    async read(offset, length) {
      const buf = new Uint8Array(length);
      const { bytesRead } = await fh.read(buf, 0, length, offset);
      if (bytesRead !== length) throw new Error(`short read ${bytesRead}/${length} at ${offset}`);
      return buf;
    },
    close: () => fh.close(),
  };
}
