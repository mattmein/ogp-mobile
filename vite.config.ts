import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import preact from '@preact/preset-vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Writes dist/sw.js with the list of built files; its version changes with any of them. */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
        .map((entry) => join(entry.parentPath, entry.name))
        .sort();
      const hash = createHash('sha256').update(readFileSync('src/sw.js'));
      for (const file of files) hash.update(file).update(readFileSync(file));
      const urls = files.map((file) => `./${file.slice(outDir.length + 1).replaceAll('\\', '/')}`);
      const source = readFileSync('src/sw.js', 'utf8')
        .replace("'shell-__VERSION__'", JSON.stringify(`shell-${hash.digest('hex').slice(0, 12)}`))
        .replace('= __FILES__', `= ${JSON.stringify(urls)}`);
      writeFileSync(join(outDir, 'sw.js'), source);
    },
  };
}

export default defineConfig({
  // Relative, so the same build works under https://<user>.github.io/ogp-mobile/ and at a root.
  base: './',
  plugins: [preact(), serviceWorker()],
  build: { target: 'es2022', sourcemap: false },
  test: { include: ['tests/**/*.test.{ts,tsx}'], environment: 'node' },
});
