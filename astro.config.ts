import qwik from '@qwik.dev/astro';
import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
  site: 'https://vanvuongngo.github.io',
  base: '/reich-der-projekte/',
  trailingSlash: 'ignore',
  integrations: [qwik()],
});
