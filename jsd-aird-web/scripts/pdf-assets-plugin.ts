import { cpSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

export function pdfAssetsPlugin(): Plugin {
  return {
    name: 'aird-pdf-assets',
    configResolved(config) {
      const require = createRequire(import.meta.url);
      const packagePath = require.resolve('pdfjs-dist/package.json');
      const { version } = JSON.parse(readFileSync(packagePath, 'utf8')) as { version: string };
      const source = dirname(packagePath);
      const target = join(config.publicDir, 'assets', 'pdfjs', version);

      // PDF.js requests these files by their original names at runtime.
      // Keep the version in the URL for the shared, immutable asset cache.
      for (const directory of ['wasm', 'cmaps', 'standard_fonts', 'iccs']) {
        cpSync(join(source, directory), join(target, directory), { recursive: true });
      }
    },
  };
}
