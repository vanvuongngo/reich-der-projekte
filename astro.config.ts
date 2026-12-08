import qwik from '@qwik.dev/astro';
import { defineConfig } from 'astro/config';

import serviceWorker from './src/integrations/service-worker';

// GitHub Pages liefert unter /reich-der-projekte/ aus. Desktop-App und Container
// liefern dist/ vom Wurzelpfad aus: Tauri setzt dafür TAURI_ENV_PLATFORM von selbst,
// das Dockerfile setzt BASE_PATH=/.
const desktop = !!process.env.TAURI_ENV_PLATFORM;
const base = process.env.BASE_PATH || (desktop ? '/' : '/reich-der-projekte/');

// https://astro.build/config
export default defineConfig({
  site: 'https://vanvuongngo.github.io',
  // Schrägstrich am Ende nötig, sonst baut Qwik Pfade wie /reich-der-projektebuild/.
  base: base.endsWith('/') ? base : `${base}/`,
  trailingSlash: 'ignore',
  integrations: [qwik(), serviceWorker()],
});
