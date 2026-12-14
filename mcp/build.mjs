// Bündelt den Server mit dem Kern aus ../src/lib zu einer Datei, die nur Node braucht.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/reich-mcp.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // undici ist CommonJS und lädt node:-Module per require: im ESM-Bündel nachreichen.
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
  },
  legalComments: 'none',
});
