import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
  resolve: {
    alias: {
      'openalgo-charts': path.resolve(__dirname, 'openalgo-charts/src/index.ts'),
    },
  },
});