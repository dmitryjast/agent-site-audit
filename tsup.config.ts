import { defineConfig } from 'tsup'

// ESM build with type declarations. Two entry points: the full agent (Node) and
// agent-site-audit/report (browser-safe renderer and types). Dependencies stay external:
// the host project installs them once.
export default defineConfig({
  entry: ['src/index.ts', 'src/report.ts'],
  format: ['esm'],
  target: 'node20',
  dts: true,
  clean: true,
  sourcemap: true,
})
