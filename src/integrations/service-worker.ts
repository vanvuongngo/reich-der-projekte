import type { AstroIntegration } from 'astro';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Service Worker, damit die installierte Web-App auch ohne Server und ohne Netz startet.
 *
 * Nach dem Build wird dist/sw.js geschrieben: mit der Liste aller Dateien der Seite und
 * einer Version aus deren Inhalt. Ändert sich eine Datei, ändert sich die Version, und
 * der Browser holt den neuen Stand komplett, sobald kein altes Fenster mehr offen ist.
 */

/** Nicht vorhalten: interne Dateien und der große Screenshot fürs README. */
const SKIP = new Set(['sw.js', 'q-manifest.json', 'reich-der-projekte.png']);

/** Alle Dateien in dist/ als Pfade relativ zum Service Worker; index.html als "./". */
export function precacheList(dir: string): string[] {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(relative(dir, p).split(sep).join('/'));
    }
  };
  walk(dir);
  return files
    .filter((f) => !SKIP.has(f))
    .map((f) => (f === 'index.html' ? './' : f))
    .sort();
}

/** Version aus Namen und Inhalt aller Dateien: gleicher Build, gleiche Version. */
export function precacheVersion(dir: string, files: string[]): string {
  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(f);
    hash.update(readFileSync(join(dir, f === './' ? 'index.html' : f)));
  }
  return hash.digest('hex').slice(0, 12);
}

export function swSource(files: string[], version: string): string {
  return `// Erzeugt von src/integrations/service-worker.ts, nicht von Hand ändern.
const CACHE = 'reich-${version}';
const FILES = ${JSON.stringify(files)};
const PRECACHED = new Set(FILES.map((f) => new URL(f, self.location.href).href));
const PAGE = new URL('./', self.location.href).href;

self.addEventListener('install', (event) => {
  // cache: 'reload' am HTTP-Cache vorbei, damit Seite und Dateien zusammenpassen.
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('reich-') && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

/** Erst das Netz, damit ein Update sofort ankommt; ohne Antwort nach 4 s die vorgehaltene Seite. */
async function page(request) {
  try {
    const res = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
    ]);
    if (res.status < 500) return res;
  } catch {
    // offline oder Server weg
  }
  return (await caches.match(PAGE, { cacheName: CACHE })) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    event.respondWith(page(request));
    return;
  }
  // Nur eigene Dateien aus dem Vorrat; alles andere (Repo-APIs, Abgleich) geht unverändert ans Netz.
  const url = new URL(request.url);
  url.search = '';
  if (!PRECACHED.has(url.href)) return;
  event.respondWith(caches.match(url.href, { cacheName: CACHE }).then((hit) => hit || fetch(request)));
});
`;
}

export default function serviceWorker(): AstroIntegration {
  return {
    name: 'reich-service-worker',
    hooks: {
      'astro:build:done': ({ dir, logger }) => {
        const out = fileURLToPath(dir);
        const files = precacheList(out);
        const version = precacheVersion(out, files);
        writeFileSync(join(out, 'sw.js'), swSource(files, version));
        logger.info(`sw.js: ${files.length} Dateien, Version ${version}`);
      },
    },
  };
}
