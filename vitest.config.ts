import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The worker has packages of its own. Its tests run with the root's, so they
  // need no second install and there is one copy of zod.
  resolve: { dedupe: ['zod', '@modelcontextprotocol/sdk'] },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'worker/src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'worker/src/**/*.ts'],
      exclude: ['**/*.test.ts', 'src/testing/**', 'src/index.ts', 'src/types.ts'],
      thresholds: {
        statements: 75,
        branches: 70,
        functions: 75,
        lines: 75,
      },
    },
  },
});
