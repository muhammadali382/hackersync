import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import * as fs from 'node:fs';
import { generateManifest } from './src/manifest.ts';
import { zodEvalPatchPlugin } from './build/plugins/zod-eval-patch.ts';

function extensionBuildPlugin(): Plugin {
  return {
    name: 'hackersync-extension-builder',
    apply: 'build',
    async closeBundle() {
      if (process.env['VITE_BUILDING_EXTENSION_SCRIPTS'] === '1') {
        return;
      }
      process.env['VITE_BUILDING_EXTENSION_SCRIPTS'] = '1';

      try {
        const { build } = await import('vite');
        const distDir = resolve(process.cwd(), 'dist');

        const isDev = process.env['HACKERSYNC_DEV'] === '1';

        // 1. Build background.js as self-contained classic IIFE script
        await build({
          configFile: false,
          define: {
            __HACKERSYNC_DEV__: JSON.stringify(isDev),
          },
          plugins: [zodEvalPatchPlugin({ enforce: true })],
          build: {
            emptyOutDir: false,
            outDir: distDir,
            rollupOptions: {
              input: resolve(process.cwd(), 'src/background/index.ts'),
              output: {
                format: 'iife',
                entryFileNames: 'background.js',
                extend: true,
              },
            },
          },
        });

        // 2. Build content.js as self-contained classic IIFE script
        await build({
          configFile: false,
          define: {
            __HACKERSYNC_DEV__: JSON.stringify(isDev),
          },
          build: {
            emptyOutDir: false,
            outDir: distDir,
            rollupOptions: {
              input: resolve(process.cwd(), 'src/content/toast.ts'),
              output: {
                format: 'iife',
                entryFileNames: 'content.js',
                extend: true,
              },
            },
          },
        });

        // 3. Write manifest.json
        const manifest = generateManifest({ isDev });
        fs.writeFileSync(
          resolve(distDir, 'manifest.json'),
          JSON.stringify(manifest, null, 2) + '\n',
          'utf-8'
        );

        // 4. In dev mode, write dist/DEV_BUILD
        const devBuildPath = resolve(distDir, 'DEV_BUILD');
        if (isDev) {
          fs.writeFileSync(devBuildPath, 'DEV_BUILD\n', 'utf-8');
        } else if (fs.existsSync(devBuildPath)) {
          fs.unlinkSync(devBuildPath);
        }
      } finally {
        delete process.env['VITE_BUILDING_EXTENSION_SCRIPTS'];
      }
    },
  };
}

export default defineConfig({
  define: {
    __HACKERSYNC_DEV__: JSON.stringify(process.env['HACKERSYNC_DEV'] === '1'),
  },
  plugins: [zodEvalPatchPlugin(), extensionBuildPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(process.cwd(), 'popup.html'),
        options: resolve(process.cwd(), 'options.html'),
        onboarding: resolve(process.cwd(), 'onboarding.html'),
      },
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
      },
    },
  },
});
