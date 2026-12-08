import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { precacheList, precacheVersion, swSource } from './service-worker';

function fakeDist(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sw-'));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

describe('Service Worker', () => {
  const dist = {
    'index.html': '<html></html>',
    'build/q-abc.js': 'x',
    'icons/icon-192.png': 'png',
    'q-manifest.json': '{}',
    'reich-der-projekte.png': 'screenshot',
    'sw.js': 'alt',
  };

  it('hält alle Dateien der Seite vor, die Seite selbst als ./', () => {
    expect(precacheList(fakeDist(dist))).toEqual(['./', 'build/q-abc.js', 'icons/icon-192.png']);
  });

  it('neue Version nur, wenn sich eine Datei ändert', () => {
    const a = fakeDist(dist);
    const b = fakeDist(dist);
    const c = fakeDist({ ...dist, 'build/q-abc.js': 'y' });
    const v = (d: string) => precacheVersion(d, precacheList(d));
    expect(v(a)).toBe(v(b));
    expect(v(a)).not.toBe(v(c));
  });

  it('erzeugt gültiges JavaScript mit Liste und Version', () => {
    const src = swSource(['./', 'build/q-abc.js'], 'abc123');
    expect(() => new Function(src)).not.toThrow();
    expect(src).toContain("'reich-abc123'");
    expect(src).toContain('["./","build/q-abc.js"]');
  });

  describe('im Browser', () => {
    const ORIGIN = 'https://reich.example/app/';

    /** Führt sw.js mit nachgebildeten Browser-APIs aus; `online` schaltet das Netz. */
    function boot(files: string[]) {
      const net = { online: true, hits: [] as string[] };
      const stores = new Map<string, Map<string, Response>>();
      const listeners: Record<string, (e: any) => void> = {};
      const fetchMock = async (r: Request | string) => {
        const url = typeof r === 'string' ? new URL(r, ORIGIN).href : r.url;
        net.hits.push(url);
        if (!net.online) throw new TypeError('offline');
        return new Response(`netz:${url}`);
      };
      const store = (name: string) => {
        if (!stores.has(name)) stores.set(name, new Map());
        const m = stores.get(name)!;
        return {
          addAll: async (reqs: Request[]) => {
            for (const r of reqs) m.set(r.url, await fetchMock(r));
          },
        };
      };
      const caches = {
        open: async (n: string) => store(n),
        keys: async () => [...stores.keys()],
        delete: async (n: string) => stores.delete(n),
        match: async (url: string, o: { cacheName: string }) =>
          stores.get(o.cacheName)?.get(url)?.clone(),
      };
      const self = {
        location: { href: `${ORIGIN}sw.js` },
        addEventListener: (t: string, fn: (e: any) => void) => (listeners[t] = fn),
        clients: { claim: async () => {} },
      };
      // Request braucht absolute Adressen, im Browser löst sie der Service Worker selbst auf.
      class Req extends Request {
        constructor(u: string, init?: RequestInit) {
          super(new URL(u, ORIGIN), init);
        }
      }
      new Function('self', 'caches', 'fetch', 'Request', swSource(files, 'v1'))(
        self,
        caches,
        fetchMock,
        Req
      );

      async function emit(type: string, extra: object = {}) {
        let waited: Promise<unknown> | undefined;
        let responded: Promise<Response> | undefined;
        listeners[type]({
          ...extra,
          waitUntil: (p: Promise<unknown>) => (waited = p),
          respondWith: (p: Promise<Response>) => (responded = p),
        });
        await waited;
        return responded;
      }
      const request = (path: string, mode: RequestMode = 'cors') =>
        ({ method: 'GET', mode, url: new URL(path, ORIGIN).href }) as Request;
      return { net, stores, emit, request };
    }

    it('startet offline mit der vorgehaltenen Seite', async () => {
      const sw = boot(['./', 'build/q-abc.js']);
      await sw.emit('install');
      await sw.emit('activate');
      sw.net.online = false;

      const page = await sw.emit('fetch', { request: sw.request('./', 'navigate') });
      expect(await page!.text()).toBe(`netz:${ORIGIN}`);
      const chunk = await sw.emit('fetch', { request: sw.request('build/q-abc.js') });
      expect(await chunk!.text()).toBe(`netz:${ORIGIN}build/q-abc.js`);
    });

    it('holt die Seite online frisch vom Server', async () => {
      const sw = boot(['./']);
      await sw.emit('install');
      sw.net.hits.length = 0;
      await sw.emit('fetch', { request: sw.request('./', 'navigate') });
      expect(sw.net.hits).toEqual([ORIGIN]);
    });

    it('lässt fremde Adressen und nicht vorgehaltene Dateien in Ruhe', async () => {
      const sw = boot(['./']);
      await sw.emit('install');
      expect(await sw.emit('fetch', { request: sw.request('https://api.github.com/x') })).toBe(
        undefined
      );
      expect(await sw.emit('fetch', { request: sw.request('anderes.json') })).toBe(undefined);
    });

    it('räumt den Vorrat alter Versionen weg', async () => {
      const sw = boot(['./']);
      sw.stores.set('reich-alt', new Map());
      sw.stores.set('fremd', new Map());
      await sw.emit('install');
      await sw.emit('activate');
      expect([...sw.stores.keys()].sort()).toEqual(['fremd', 'reich-v1']);
    });
  });
});
