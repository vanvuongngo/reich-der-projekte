import qwik from '@qwik.dev/astro';
import { defineConfig } from 'astro/config';

// Tauri setzt TAURI_ENV_PLATFORM für `tauri dev` und `tauri build`. Die Desktop-App
// liefert dist/ vom Wurzelpfad aus, GitHub Pages unter /reich-der-projekte/.
const desktop = !!process.env.TAURI_ENV_PLATFORM;

// https://astro.build/config
export default defineConfig({
  site: 'https://vanvuongngo.github.io',
  // Schrägstrich am Ende nötig, sonst baut Qwik Pfade wie /reich-der-projektebuild/.
  base: desktop ? '/' : '/reich-der-projekte/',
  trailingSlash: 'ignore',
  integrations: [qwik()],
});
