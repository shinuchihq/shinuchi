import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // A site's .shell/private-outbox.js, which Wrangler's alias resolves at deploy (§13.2).
      '@shinuchi/private-outbox': fileURLToPath(
        new URL('./packages/worker/test/fixtures/private-outbox.js', import.meta.url),
      ),
    },
  },
  test: {
    include: [
      'scripts/**/*.test.mjs',
      'examples/*/scripts/**/*.test.mjs',
      'packages/*/test/**/*.test.ts',
    ],
  },
});
