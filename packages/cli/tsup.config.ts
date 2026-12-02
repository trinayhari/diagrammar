import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', cli: 'src/cli.ts' },
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  // Types of the library entry, with core's inlined (the package has no @diagrammar/* dependencies).
  dts: { entry: { index: 'src/index.ts' }, resolve: [/^@diagrammar\//] },
  clean: true,
  // No source maps: they would double the CLI's size in the package for little use.
  // One package on npm: core (the language) and @diagrammar/icons' manifest and converter are bundled into dist, so
  // nothing under the @diagrammar scope is published. Real runtime dependencies (the MCP SDK, hono, resvg, elkjs,
  // yaml, svgo...) stay in package.json's dependencies. The icon sets themselves are copied by scripts/copy-icons.mjs:
  // Azure and Kubernetes only (AWS and Google Cloud are downloaded on first use).
  noExternal: [/^@diagrammar\//],
  // A small entry chunk: the converter (and SVGO) load only when icons are downloaded.
  splitting: true,
});
