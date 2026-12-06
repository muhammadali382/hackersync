import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import zlib from 'node:zlib';

const MAX_POPUP_GZIP_KB = 250;
const MAX_BACKGROUND_GZIP_KB = 150;

function gzipKb(filePath) {
  const buf = fs.readFileSync(filePath);
  return zlib.gzipSync(buf).length / 1024;
}

function main() {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (!fs.existsSync(distDir)) {
    console.error('dist/ not found. Run `npm run build` first.');
    process.exit(1);
  }

  const bgPath = path.join(distDir, 'background.js');
  const bgKb = gzipKb(bgPath);

  const popupHtmlPath = path.join(distDir, 'popup.html');
  const popupHtml = fs.readFileSync(popupHtmlPath, 'utf8');
  const scriptMatches = [...popupHtml.matchAll(/src="\/?([^"]+\.js)"/g)];
  const preloadMatches = [...popupHtml.matchAll(/href="\/?([^"]+\.js)"/g)];
  const jsFiles = new Set([...scriptMatches.map((m) => m[1]), ...preloadMatches.map((m) => m[1])]);

  let popupKb = 0;
  for (const rel of jsFiles) {
    const full = path.join(distDir, rel);
    if (fs.existsSync(full)) {
      popupKb += gzipKb(full);
    }
  }

  const contentPath = path.join(distDir, 'content.js');
  const contentKb = fs.existsSync(contentPath) ? gzipKb(contentPath) : 0;

  console.log(
    `[perf-budgets] background.js=${bgKb.toFixed(2)} KB gzip (budget <= ${MAX_BACKGROUND_GZIP_KB} KB), popup JS=${popupKb.toFixed(2)} KB gzip (budget <= ${MAX_POPUP_GZIP_KB} KB), content.js=${contentKb.toFixed(2)} KB gzip`
  );

  if (bgKb > MAX_BACKGROUND_GZIP_KB || popupKb > MAX_POPUP_GZIP_KB) {
    console.error('[perf-budgets] FAILED: bundle size budget exceeded.');
    process.exit(1);
  }
}

main();
