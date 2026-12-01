import { defineConfig } from 'vitest/config';

// Fixed port: browser storage (IndexedDB) is tied to the address, so the
// port must never drift or saved typing data would appear to vanish.
export default defineConfig({
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  test: { include: ['src/**/*.test.ts'] },
});
