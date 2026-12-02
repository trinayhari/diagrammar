import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', cli: 'src/cli.ts' },
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  dts: { entry: { index: 'src/index.ts' } },
  clean: true,
  sourcemap: true,
  // Resolve @diagrammar/core from its built package at runtime, not through the tsconfig path alias.
  external: ['@diagrammar/core', '@diagrammar/icons'],
});
