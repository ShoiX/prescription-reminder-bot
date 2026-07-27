import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['services/*/test/unit/**/*.test.js', 'packages/*/test/**/*.test.js'],
    exclude: ['**/node_modules/**', '**/test/integration/**'],
  },
});
