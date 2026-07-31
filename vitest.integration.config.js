import { defineConfig } from 'vitest/config';

/**
 * Integration suite: the slower tests that need real Postgres and RabbitMQ
 * from dev.docker-compose.yml.
 *
 * This is a separate config rather than a `--include` flag on the main one
 * because vitest applies `exclude` *after* `include` regardless of where
 * the include came from — and the root config excludes `test/integration`
 * to keep it out of `npm test`. Passing `--include` alone therefore matched
 * nothing at all.
 */
export default defineConfig({
  test: {
    include: [
      'services/*/test/integration/**/*.test.js',
      'packages/*/test/integration/**/*.test.js',
    ],
    exclude: ['**/node_modules/**'],
    // No integration tests exist yet; the script should report that rather
    // than fail, so it's usable the moment the first one lands.
    passWithNoTests: true,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
