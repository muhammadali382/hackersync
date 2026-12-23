import { defineConfig, type Plugin, type UserConfig } from 'vite';
import { resolve } from 'node:path';
import * as fs from 'node:fs';
import { generateManifest } from './src/manifest.ts';
import { zodEvalPatchPlugin } from './build/plugins/zod-eval-patch.ts';

function extensionBuildPlugin(options: { outDir: string; isDev: boolean }): Plugin {
  const { outDir, isDev } = options;
  let isBuildingScripts = false;

  return {
    name: 'hackersync-extension-builder',
    apply: 'build',
    async closeBundle() {
      if (isBuildingScripts) {
        return;
      }
      isBuildingScripts = true;

      try {
        const { build } = await import('vite');
        const distDir = resolve(process.cwd(), outDir);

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

        const projectLicense = fs.readFileSync(resolve('LICENSE'), 'utf8');
        const zodLicense = fs.readFileSync(resolve('node_modules/zod/LICENSE'), 'utf8');
        fs.writeFileSync(
          resolve(distDir, 'LICENSES.txt'),
          `HackerSync\n\n${projectLicense.trim()}\n\nZod\n\n${zodLicense.trim()}\n`
        );

        // 4. In dev mode, write DEV_BUILD marker
        const devBuildPath = resolve(distDir, 'DEV_BUILD');
        if (isDev) {
          fs.writeFileSync(devBuildPath, 'DEV_BUILD\n', 'utf-8');
        } else if (fs.existsSync(devBuildPath)) {
          fs.unlinkSync(devBuildPath);
        }
      } finally {
        isBuildingScripts = false;
      }
    },
  };
}

export function createViteConfig(
  options: { outDir?: string | undefined; isDev?: boolean | undefined } = {}
): UserConfig {
  const outDir = options.outDir ?? 'dist';
  const isDev = options.isDev ?? process.env['HACKERSYNC_DEV'] === '1';

  return {
    define: {
      __HACKERSYNC_DEV__: JSON.stringify(isDev),
    },
    plugins: [zodEvalPatchPlugin(), extensionBuildPlugin({ outDir, isDev })],
    build: {
      outDir,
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
  };
}

export default defineConfig(() => createViteConfig());
