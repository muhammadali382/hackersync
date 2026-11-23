import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __HACKERSYNC_DEV__: JSON.stringify(process.env['HACKERSYNC_DEV'] === '1'),
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.{test,spec}.ts'],
    exclude: ['node_modules', 'dist', 'spikes'],
  },
});
