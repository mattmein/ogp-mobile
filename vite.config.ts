import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative, so the same build works under https://<user>.github.io/ogp-mobile/ and at a root.
  base: './',
  plugins: [preact()],
  build: { target: 'es2022', sourcemap: false },
  test: { include: ['tests/**/*.test.{ts,tsx}'], environment: 'node' },
});
