import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptRealm, deriveKeys, encryptRealm } from '../../src/lib/cloud';
import type { Realm } from '../../src/lib/types';
import { NOW, ago, ms, project } from '../../src/lib/test-utils';
import type { Config } from './config';
import { parseClientCert, parseConfig } from './config';
import { certRequired } from './fetch';
import { createServer } from './server';
import { RealmSource } from './source';

const KEY_A = 'A'.repeat(43);
const KEY_B = 'B'.repeat(43);
const SERVER = 'https://sync.example.org/';

function realmA(): Realm {
  return {
    version: 1,
    meta: { name: 'Arbeit', at: 1 },
    projects: [
      project({ id: 'p1', name: 'Hafen', ms: ms(4, 1), last: ago(1) }),
      project({ id: 'p2', name: 'Mühle', status: 'idee', needs: ['p1'] }),
      project({ id: 'p3', name: 'Turm', last: ago(30) }),
      project({ id: 'p4', name: 'Doppel' }),
      project({ id: 'p5', name: 'doppel', cat: 'leben' }),
    ],
    chronicle: [
      { id: 'c1', ts: ago(2), text: 'Hafen wurde gegründet', cat: 'code' },
      { id: 'c2', ts: ago(1), text: 'Hafen: „Schritt 1“ erreicht', cat: 'code' },
    ],
    deleted: {},
  };
}

/**
 * Nachgebauter Abgleich-Dienst: liefert und speichert je Sync-Schlüssel einen verschlüsselten
 * Stand mit Versionsnummer. `state.sneak` legt kurz vor dem nächsten PUT den Stand eines anderen
 * Geräts ab, so wie es passiert, wenn die App gleichzeitig ändert.
 */
async function fakeService(stored: Record<string, Realm | null>) {
  const byId = new Map<string, { data: string; version: number } | null>();
  for (const [key, realm] of Object.entries(stored)) {
    const keys = await deriveKeys(key);
    byId.set(keys.id, realm ? { data: await encryptRealm(keys, realm), version: 1 } : null);
  }
  const state = {
    online: true,
    puts: 0,
    sneak: undefined as { key: string; change: (r: Realm) => void } | undefined,
  };
  /** Der Stand, der gerade auf dem Dienst liegt. */
  const current = async (key: string) => {
    const keys = await deriveKeys(key);
    const got = byId.get(keys.id);
    return got ? decryptRealm(keys, got.data) : null;
  };
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (!state.online) throw new TypeError('fetch failed');
    const id = String(url).split('/').pop()!;
    if (init?.method === 'PUT') {
      state.puts++;
      if (state.sneak) {
        const { key, change } = state.sneak;
        state.sneak = undefined;
        const keys = await deriveKeys(key);
        const other = (await current(key))!;
        change(other);
        const version = byId.get(keys.id)!.version + 1;
        byId.set(keys.id, { data: await encryptRealm(keys, other), version });
      }
      const { data, base } = JSON.parse(String(init.body)) as { data: string; base: number | null };
      const have = byId.get(id);
      if ((have?.version ?? null) !== base) {
        return new Response(JSON.stringify({ error: 'veraltet', now: NOW }), { status: 409 });
      }
      const version = (have?.version ?? 0) + 1;
      byId.set(id, { data, version });
      return new Response(JSON.stringify({ version, now: NOW }), { status: 200 });
    }
    const got = byId.get(id);
    const body = got ? { ...got, now: NOW } : { error: 'nicht gefunden', now: NOW };
    return new Response(JSON.stringify(body), { status: got ? 200 : 404 });
  }) as typeof fetch;
  return { fetchFn, state, current };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'reich-mcp-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Standard: „arbeit“ beschreibbar, „leer“ nur lesen. */
function config(readOnly = { arbeit: false, leer: true }): Config {
  return parseConfig(
    JSON.stringify({
      realms: [
        { slug: 'arbeit', sync: `RDS1,${KEY_A},${SERVER}`, readOnly: readOnly.arbeit },
        { slug: 'leer', sync: `RDS1,${KEY_B},${SERVER}`, readOnly: readOnly.leer },
      ],
    }),
    'test',
    dir
  );
}

async function connect(
  fetchFn: typeof fetch,
  opts: { allowDelete?: boolean; readOnly?: { arbeit: boolean; leer: boolean } } = {}
) {
  const server = createServer(new RealmSource(config(opts.readOnly), fetchFn, () => NOW), {
    now: () => NOW,
    allowDelete: opts.allowDelete,
  });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const text = (r: object) =>
  ((r as { content: { text: string }[] }).content ?? []).map((c) => c.text).join('\n');

describe('MCP-Server, lesen', () => {
  it('bietet die Lese-Werkzeuge mit Wahl des Reichs an', async () => {
    const { fetchFn } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).slice(0, 5)).toEqual([
      'list_realms',
      'list_cities',
      'get_city',
      'get_advice',
      'get_chronicle',
    ]);
    const get = tools.find((t) => t.name === 'get_city')!;
    expect(get.inputSchema.properties!.realm).toMatchObject({ enum: ['arbeit', 'leer'] });
    expect(tools.slice(0, 5).every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it('listet Reiche, auch wenn eines nicht lesbar ist', async () => {
    const { fetchFn } = await fakeService({ [KEY_A]: realmA(), [KEY_B]: null });
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'list_realms', arguments: {} });
    expect(r.structuredContent).toMatchObject({
      realms: [
        { realm: 'arbeit', name: 'Arbeit', cities: 5, default: true, readOnly: false },
        {
          realm: 'leer',
          default: false,
          readOnly: true,
          error: expect.stringContaining('noch kein Reich'),
        },
      ],
    });
  });

  it('list_cities: aktive zuerst, mit Filtern', async () => {
    const { fetchFn, state } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const all = await client.callTool({ name: 'list_cities', arguments: {} });
    const cities = (all.structuredContent as { cities: { name: string; stale: boolean }[] }).cities;
    expect(cities.map((c) => c.name)).toEqual(['Hafen', 'Doppel', 'doppel', 'Turm', 'Mühle']);
    expect(text(all)).toContain('Hafen (p1): Aktiv, Dorf, 25 %, 1/4 Meilensteine');

    const stale = await client.callTool({ name: 'list_cities', arguments: { staleOnly: true } });
    expect(text(stale)).toContain('Turm (p3)');
    expect(text(stale)).toContain('liegt seit 30 Tagen brach');
    expect(text(stale)).not.toContain('Hafen');

    const ideas = await client.callTool({
      name: 'list_cities',
      arguments: { status: ['idee'] },
    });
    expect(text(ideas)).toContain('Mühle (p2): Idee, Späherposten, 0 %, wartet auf Hafen');
    // Lesen legt nie etwas auf dem Dienst ab.
    expect(state.puts).toBe(0);
  });

  it('get_city über den Namen, mit Meilensteinen und Straßen', async () => {
    const { fetchFn } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const r = await client.callTool({ name: 'get_city', arguments: { city: 'hafen' } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({
      id: 'p1',
      milestoneList: [{ id: 'm0', text: 'Schritt 1', done: true, fromRepo: false }, {}, {}, {}],
      needs: [],
      neededBy: [{ id: 'p2', name: 'Mühle', status: 'idee' }],
      seaTopic: null,
    });
  });

  it('mehrdeutige oder unbekannte Namen ergeben klare Fehler', async () => {
    const { fetchFn } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const amb = await client.callTool({ name: 'get_city', arguments: { city: 'Doppel' } });
    expect(amb.isError).toBe(true);
    expect(text(amb)).toMatch(/^AMBIGUOUS: .*p4, p5/);
    const none = await client.callTool({ name: 'get_city', arguments: { city: 'Burg' } });
    expect(text(none)).toMatch(/^NOT_FOUND/);
    const realm = await client.callTool({
      name: 'get_city',
      arguments: { city: 'Hafen', realm: 'privat' },
    });
    expect(text(realm)).toMatch(/^INVALID/);
    const bad = await client.callTool({ name: 'get_chronicle', arguments: { limit: 0 } });
    expect(text(bad)).toMatch(/^INVALID: Eingabe ungültig: \/limit/);
  });

  it('get_advice und get_chronicle', async () => {
    const { fetchFn } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const advice = await client.callTool({ name: 'get_advice', arguments: {} });
    expect(text(advice)).toContain('Kanzlerin Vera (Fokus)');
    const chronicle = await client.callTool({ name: 'get_chronicle', arguments: { limit: 1 } });
    expect(chronicle.structuredContent).toEqual({
      entries: [
        {
          time: new Date(ago(1)).toISOString(),
          text: 'Hafen: „Schritt 1“ erreicht',
          category: 'code',
        },
      ],
    });
  });

  it('ohne Dienst gilt der zuletzt gelesene Stand, mit Hinweis', async () => {
    const { fetchFn, state } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    await client.callTool({ name: 'list_cities', arguments: {} });
    expect(statSync(join(dir, 'arbeit.json')).mode & 0o777).toBe(0o600);

    state.online = false;
    const r = await client.callTool({ name: 'list_cities', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/^Der Abgleich-Dienst ist nicht erreichbar.*Stand von vor 0 Minuten/);
    expect(r.structuredContent).toHaveProperty('stale');

    const never = await client.callTool({ name: 'list_cities', arguments: { realm: 'leer' } });
    expect(text(never)).toMatch(/^SYNC_FAILED: Der Abgleich-Dienst ist nicht erreichbar/);
  });
});

describe('Konfiguration', () => {
  it('lehnt kaputte Einträge mit verständlicher Meldung ab, ohne den Code zu zeigen', () => {
    const bad =
      (realms: unknown, extra = {}) =>
      () =>
        parseConfig(JSON.stringify({ realms, ...extra }), 'mcp.json', dir);
    expect(bad([])).toThrow('mindestens ein Reich');
    expect(bad([{ slug: 'A B', sync: `RDS1,${KEY_A},${SERVER}` }])).toThrow('slug');
    expect(bad([{ slug: 'a', sync: 'geheim' }])).toThrow(/sync.*kein gültiger/);
    expect(bad([{ slug: 'a', sync: 'geheim' }])).not.toThrow(/geheim/);
    expect(bad([{ slug: 'a', sync: `RDS1,${KEY_A},${SERVER}` }], { default: 'b' })).toThrow(
      'default'
    );
  });
});

describe('Client-Zertifikat', () => {
  it('liest PEM oder PKCS#12 und lehnt Unvollständiges ab', () => {
    writeFileSync(join(dir, 'c.crt'), 'CERT');
    writeFileSync(join(dir, 'c.key'), 'KEY', { mode: 0o600 });
    writeFileSync(join(dir, 'c.p12'), 'PFX', { mode: 0o644 });
    const warnings: string[] = [];
    const warn = (m: string) => warnings.push(m);
    const env = { HOME: dir };

    const pem = parseClientCert({ cert: '~/c.crt', key: join(dir, 'c.key') }, 'x', env, warn);
    expect(pem?.cert?.toString()).toBe('CERT');
    expect(pem?.key?.toString()).toBe('KEY');
    expect(warnings).toEqual([]);

    const pfx = parseClientCert({ pfx: '~/c.p12', passphrase: 'pw' }, 'x', env, warn);
    expect(pfx).toMatchObject({ passphrase: 'pw' });
    expect(pfx?.pfx?.toString()).toBe('PFX');
    expect(warnings[0]).toMatch(/c\.p12 ist für andere lesbar/);

    expect(parseClientCert(undefined, 'x', env)).toBeUndefined();
    expect(parseClientCert({ cert: '', key: '' }, 'x', env)).toBeUndefined();
    expect(() => parseClientCert({ cert: '~/c.crt' }, 'x', env)).toThrow(/„cert“ und „key“/);
    expect(() => parseClientCert({ pfx: '~/c.p12', key: '~/c.key' }, 'x', env)).toThrow(/pfx/);
    expect(() => parseClientCert({ pfx: 'c.p12' }, 'x', env)).toThrow(/absoluten Pfad/);
    expect(() => parseClientCert({ pfx: '~/fehlt.p12' }, 'x', env)).toThrow(/nicht lesbar/);

    const cfg = parseConfig(
      JSON.stringify({
        realms: [{ slug: 'a', sync: `RDS1,${KEY_A},${SERVER}` }],
        clientCert: { pfx: '~/c.p12' },
      }),
      'mcp.json',
      dir,
      env
    );
    expect(cfg.clientCert?.pfx?.toString()).toBe('PFX');
  });

  it('sagt, wenn der Dienst ein Zertifikat verlangt, statt „nicht erreichbar“', async () => {
    const tlsError = () =>
      Promise.reject(
        Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('tlsv13 alert certificate required'), {
            code: 'ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED',
          }),
        })
      );
    expect(certRequired(await tlsError().catch((e: unknown) => e))).toBe(true);
    expect(certRequired(new TypeError('fetch failed'))).toBe(false);

    const client = await connect(tlsError as unknown as typeof fetch);
    const r = await client.callTool({ name: 'list_cities', arguments: {} });
    expect(text(r)).toMatch(/^SYNC_FAILED: Der Abgleich-Dienst verlangt ein Client-Zertifikat/);
  });
});

describe('MCP-Server, schreiben', () => {
  const call = (client: Client, name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args });

  it('bietet Schreib-Werkzeuge nur für beschreibbare Reiche an, delete_city nur auf Wunsch', async () => {
    const { fetchFn } = await fakeService({ [KEY_A]: realmA() });
    const names = async (opts = {}) =>
      (await (await connect(fetchFn, opts)).listTools()).tools.map((t) => t.name);

    const tools = (await (await connect(fetchFn)).listTools()).tools;
    const create = tools.find((t) => t.name === 'create_city')!;
    expect(create.inputSchema.properties!.realm).toMatchObject({ enum: ['arbeit'] });
    expect(create.annotations).toMatchObject({ readOnlyHint: false });
    expect(tools.find((t) => t.name === 'remove_milestone')!.annotations).toMatchObject({
      destructiveHint: true,
    });
    expect(await names()).not.toContain('delete_city');
    expect(await names({ allowDelete: true })).toContain('delete_city');
    expect(await names({ readOnly: { arbeit: true, leer: true } })).toEqual([
      'list_realms',
      'list_cities',
      'get_city',
      'get_advice',
      'get_chronicle',
    ]);
  });

  it('create_city legt die Stadt auf dem Dienst ab, mit Kennzeichnung in der Chronik', async () => {
    const { fetchFn, state, current } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const r = await call(client, 'create_city', {
      name: 'Werft',
      category: 'business',
      status: 'aktiv',
      milestones: ['Plan', 'Bau'],
    });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({
      changed: true,
      message: 'Stadt gegründet',
      chronicle: ['Werft wurde gegründet'],
      city: { name: 'Werft', status: 'aktiv', milestones: { done: 0, total: 2 } },
    });
    expect(text(r)).toContain('Werft wurde gegründet');
    expect(state.puts).toBe(1);

    const stored = (await current(KEY_A))!;
    expect(stored.projects.map((p) => p.name)).toContain('Werft');
    expect(stored.chronicle[0]).toMatchObject({ text: 'Werft wurde gegründet', by: 'test' });
    // Ältere Einträge der App bleiben ohne Kennzeichnung.
    expect(stored.chronicle.find((c) => c.id === 'c1')?.by).toBeUndefined();

    const twin = await call(client, 'create_city', { name: 'hafen', category: 'code' });
    expect(twin.structuredContent).toMatchObject({ warning: expect.stringContaining('p1') });

    const chron = await call(client, 'get_chronicle', { limit: 1 });
    expect(chron.structuredContent).toMatchObject({ entries: [{ by: 'test' }] });
  });

  it('Meilensteine über den Text abhaken, ohne Änderung nichts ablegen', async () => {
    const { fetchFn, state, current } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const r = await call(client, 'set_milestone_done', { city: 'Hafen', milestone: 'Schritt 2' });
    expect(r.structuredContent).toMatchObject({
      changed: true,
      milestone: { id: 'm1', text: 'Schritt 2', done: true },
      city: { progress: 50 },
    });
    expect(state.puts).toBe(1);
    const again = await call(client, 'set_milestone_done', { city: 'p1', milestone: 'm1' });
    expect(again.structuredContent).toMatchObject({ changed: false });
    expect(text(again)).toBe('Keine Änderung, das war schon so.');
    expect(state.puts).toBe(1);

    const add = await call(client, 'add_milestone', { city: 'Turm', text: 'Fundament' });
    expect(add.structuredContent).toMatchObject({ milestone: { text: 'Fundament', done: false } });
    const turm = (await current(KEY_A))!.projects.find((p) => p.id === 'p3')!;
    expect(turm.ms.map((m) => m.t)).toEqual(['Fundament']);

    const ren = await call(client, 'rename_milestone', {
      city: 'Turm',
      milestone: 'Fundament',
      text: 'Keller',
    });
    expect(ren.structuredContent).toMatchObject({
      changed: true,
      message: '„Fundament“ heißt jetzt „Keller“',
      milestone: { text: 'Keller', done: false },
    });
    const turm2 = (await current(KEY_A))!.projects.find((p) => p.id === 'p3')!;
    expect(turm2.ms.map((m) => m.t)).toEqual(['Keller']);
    const empty = await call(client, 'rename_milestone', {
      city: 'Turm',
      milestone: 'Keller',
      text: '',
    });
    expect(empty.isError).toBe(true);
  });

  it('Regeln des Reichs gelten: Kreise, Mehrdeutigkeit, nur lesen', async () => {
    const { fetchFn, state } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    const cycle = await call(client, 'add_road', { city: 'Hafen', needs: 'Mühle' });
    expect(text(cycle)).toMatch(/^CYCLE: Mühle braucht schon Hafen/);
    const amb = await call(client, 'set_status', { city: 'doppel', status: 'fertig' });
    expect(text(amb)).toMatch(/^AMBIGUOUS/);
    const ro = await call(client, 'set_status', { city: 'Hafen', status: 'fertig', realm: 'leer' });
    expect(text(ro)).toMatch(/^INVALID: .*\/realm/);
    const empty = await call(client, 'update_city', { city: 'Hafen' });
    expect(text(empty)).toMatch(/^INVALID: Nichts zu ändern/);
    expect(state.puts).toBe(0);

    const road = await call(client, 'add_road', { city: 'Turm', needs: 'Hafen' });
    expect(road.structuredContent).toMatchObject({ changed: true, built: false });
    const done = await call(client, 'set_status', { city: 'Hafen', status: 'fertig' });
    expect((done.structuredContent as { chronicle: string[] }).chronicle).toEqual([
      'Hafen ist vollendet – ein Weltwunder!',
      'Straßen von Hafen nach Mühle, Turm sind gepflastert',
    ]);
  });

  it('ein Standardreich nur zum Lesen lehnt Änderungen ab', async () => {
    const { fetchFn, state } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn, { readOnly: { arbeit: true, leer: false } });
    const r = await call(client, 'create_city', { name: 'X', category: 'code' });
    expect(text(r)).toMatch(/^READ_ONLY: .*„arbeit“/);
    expect(state.puts).toBe(0);
  });

  it('gleichzeitige Änderung in der App geht nicht verloren', async () => {
    const { fetchFn, state, current } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    state.sneak = {
      key: KEY_A,
      change: (r) => {
        const turm = r.projects.find((p) => p.id === 'p3')!;
        turm.note = 'aus der App';
        turm.stamps = { ...turm.stamps, note: NOW };
      },
    };
    const r = await call(client, 'update_city', { city: 'Hafen', note: 'von der KI' });
    expect(r.isError).toBeFalsy();
    expect(state.puts).toBe(2); // erster Versuch 409, dann zusammengeführt
    const stored = (await current(KEY_A))!;
    expect(stored.projects.find((p) => p.id === 'p1')!.note).toBe('von der KI');
    expect(stored.projects.find((p) => p.id === 'p3')!.note).toBe('aus der App');
  });

  it('ohne Dienst keine Änderung, mit klarer Meldung', async () => {
    const { fetchFn, state } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn);
    await call(client, 'list_cities', {});
    state.online = false;
    const r = await call(client, 'set_status', { city: 'Hafen', status: 'pausiert' });
    expect(text(r)).toMatch(
      /^SYNC_FAILED: .*nicht erreichbar.*Die Änderung ist nicht gespeichert\./
    );
  });

  it('delete_city verlangt den Namen zur Bestätigung', async () => {
    const { fetchFn, current } = await fakeService({ [KEY_A]: realmA() });
    const client = await connect(fetchFn, { allowDelete: true });
    const wrong = await call(client, 'delete_city', { city: 'p3', confirmName: 'Hafen' });
    expect(text(wrong)).toMatch(/^INVALID: confirmName/);
    const ok = await call(client, 'delete_city', { city: 'p3', confirmName: 'turm' });
    expect(ok.structuredContent).toMatchObject({
      changed: true,
      chronicle: ['Turm wurde aufgegeben'],
    });
    const stored = (await current(KEY_A))!;
    expect(stored.projects.some((p) => p.id === 'p3')).toBe(false);
    expect(stored.deleted).toHaveProperty('p3');
  });
});
