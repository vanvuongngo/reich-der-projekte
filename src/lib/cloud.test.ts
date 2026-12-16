import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RealmState } from './actions';
import { cloudConnect, cloudDisconnect, cloudIdle, cloudSync } from './actions';
import type { KeyStore } from './cloud';
import {
  CONFIG_KEY,
  CloudError,
  INTERVAL_CHOICES,
  INTERVAL_DEFAULT,
  INTERVAL_KEY,
  checkServer,
  decryptRealm,
  deriveKeys,
  encryptRealm,
  intervalLabel,
  joinElsewhere,
  loadSyncConfig,
  loadSyncInterval,
  loadSyncKey,
  newSyncKey,
  parseSyncCode,
  peekRealm,
  saveSyncConfig,
  saveSyncInterval,
  setKeyStore,
  syncCode,
  syncOnce,
} from './cloud';
import { currentRealm, listRealms, openRealm, updateRealm } from './realms';
import { exampleRealm } from './storage';
import { NOW, ago, project } from './test-utils';
import type { Project, Realm } from './types';

const realm = (projects = [project({ id: 'p1', q: 0, r: 0 })]): Realm => ({
  version: 1,
  projects,
  chronicle: [],
  deleted: {},
});

let clock = NOW;
beforeEach(() => {
  clock = NOW;
});

const SERVER = 'https://sync.example.org/';

interface Konto {
  max: number;
  state: 'ok' | 'expired' | 'blocked';
}

/**
 * Nachbau des Abgleich-Dienstes im Speicher, mit derselben Schnittstelle (siehe README des
 * Dienstes): Versionen und Konflikte, Zugangscodes mit Höchstzahl, Ablauf und Sperre.
 */
function service(o: { codes?: Record<string, Partial<Konto>>; open?: boolean } = {}) {
  const realms = new Map<
    string,
    { version: number; data: string; token: string; account: string | null }
  >();
  const accounts = new Map<string, Konto>(
    Object.entries(o.codes ?? {}).map(([code, a]) => [code, { max: 3, state: 'ok', ...a }])
  );
  let full = false;
  const json = (status: number, body: object) =>
    new Response(JSON.stringify({ ...body, now: clock }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.origin + '/' !== SERVER) throw new TypeError('Failed to fetch');
    if (url.pathname === '/v1/health') return json(200, { ok: true, invite: !o.open });
    const id = url.pathname.split('/').pop()!;
    const headers = new Headers(init.headers);
    const token = (headers.get('authorization') ?? '').replace('Bearer ', '');
    const r = realms.get(id);
    if ((init.method ?? 'GET') === 'GET') {
      if (!r) return json(404, { error: 'Noch kein Stand abgelegt' });
      if (r.token !== token) return json(403, { error: 'Falscher Zugangs-Token' });
      return json(200, { version: r.version, data: r.data });
    }
    const body = JSON.parse(String(init.body)) as { data: string; base: number | null };
    const blocked = (a: Konto) =>
      a.state === 'blocked'
        ? json(403, { error: 'Zugang gesperrt' })
        : a.state === 'expired'
          ? json(402, { error: 'Zugang abgelaufen, die Reiche lassen sich nur noch lesen' })
          : null;
    if (!r) {
      const code = headers.get('x-invite') ?? '';
      let account: string | null = null;
      if (!o.open) {
        const a = accounts.get(code);
        if (!a) {
          return json(403, {
            error: `Einladungs- bzw. Zugangscode ${code ? 'ist falsch' : 'fehlt'}`,
          });
        }
        const no = blocked(a);
        if (no) return no;
        if ([...realms.values()].filter((x) => x.account === code).length >= a.max) {
          return json(403, { error: `Zugang erlaubt höchstens ${a.max} Reiche` });
        }
        account = code;
      }
      if (full) return json(507, { error: 'Der Speicher des Abgleich-Dienstes ist voll' });
      if (body.base !== null) return json(409, { error: 'Stand fehlt' });
      realms.set(id, { version: 1, data: body.data, token, account });
      return json(200, { version: 1 });
    }
    if (r.token !== token) return json(403, { error: 'Falscher Zugangs-Token' });
    const no = r.account ? blocked(accounts.get(r.account)!) : null;
    if (no) return no;
    if (body.base !== r.version) return json(409, { version: r.version, data: r.data });
    r.version++;
    r.data = body.data;
    return json(200, { version: r.version });
  };
  return {
    fetchFn: fetchFn as typeof fetch,
    realms,
    accounts,
    fill: () => {
      full = true;
    },
  };
}

const CODE = 'rda_' + 'k'.repeat(43);
const cfg = () => ({ key: newSyncKey(), server: SERVER });

describe('Verschlüsselung', () => {
  it('liefert denselben Stand zurück und verrät nichts vom Inhalt', async () => {
    const keys = await deriveKeys(newSyncKey());
    const ex = exampleRealm(NOW);
    const data = await encryptRealm(keys, ex);
    expect(data).not.toContain('Portfolio');
    expect(await decryptRealm(keys, data)).toEqual(JSON.parse(JSON.stringify(ex)));
  });

  it('erkennt falsche Schlüssel und veränderte Daten', async () => {
    const keys = await deriveKeys(newSyncKey());
    const data = await encryptRealm(keys, realm());
    await expect(decryptRealm(await deriveKeys(newSyncKey()), data)).rejects.toThrow(CloudError);
    const flipped = data.slice(0, 40) + (data[40] === 'A' ? 'B' : 'A') + data.slice(41);
    await expect(decryptRealm(keys, flipped)).rejects.toThrow('nicht entschlüsseln');
  });

  it('leitet Kennung und Token fest aus dem Schlüssel ab', async () => {
    const key = newSyncKey();
    const [a, b] = [await deriveKeys(key), await deriveKeys(key)];
    expect(a.id).toBe(b.id);
    expect(a.token).toBe(b.token);
    expect(a.id).not.toBe(a.token);
    expect(a.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('Sync-Code', () => {
  it('enthält Schlüssel und Adresse und lässt sich aus Links lesen', () => {
    const cfg = { key: newSyncKey(), server: 'https://sync.example.org/' };
    const code = syncCode(cfg);
    expect(parseSyncCode(code)).toEqual(cfg);
    expect(parseSyncCode(`https://app.example.org/#sync=${code}`)).toEqual(cfg);
    expect(parseSyncCode(`https://app/#sync=${encodeURIComponent(code)}`)).toEqual(cfg);
    expect(parseSyncCode('RDS1,kurz,https://x/')).toBeNull();
    expect(parseSyncCode('hallo')).toBeNull();
  });
});

describe('Abgleich über den Dienst', () => {
  const open = () => {
    const svc = service({ open: true });
    return { svc, opts: { now: () => clock, fetchFn: svc.fetchFn } };
  };

  it('bringt zwei Geräte auf denselben Stand', async () => {
    const { opts } = open();
    const c = cfg();
    const a = realm([project({ id: 'pa', name: 'Laptop', q: 0, r: 0 })]);
    const b = realm([project({ id: 'pb', name: 'Handy', q: 4, r: 2 })]);

    const r1 = await syncOnce(c, a, opts);
    expect(r1.uploaded).toBe(true);
    const r2 = await syncOnce(c, b, opts);
    expect(r2.realm.projects.map((p) => p.name)).toEqual(['Laptop', 'Handy']);
    const r3 = await syncOnce(c, r1.realm, opts);
    expect(r3.realm).toEqual(r2.realm);
    // Nichts Neues mehr: kein weiteres Hochladen.
    const r4 = await syncOnce(c, r3.realm, opts);
    expect(r4.uploaded).toBe(false);
  });

  it('schickt dem Dienst nur Verschlüsseltes', async () => {
    const { svc, opts } = open();
    await syncOnce(cfg(), exampleRealm(NOW), opts);
    const [stored] = [...svc.realms.values()];
    const bytes = Buffer.from(stored.data, 'base64url').toString('latin1');
    expect(bytes).not.toContain('Portfolio');
    expect(stored.data).not.toContain('Portfolio');
  });

  it('führt erneut zusammen, wenn ein anderes Gerät dazwischen abgelegt hat', async () => {
    const { opts } = open();
    const c = cfg();
    await syncOnce(c, realm([project({ id: 'p0', q: 0, r: 0 })]), opts);
    // Zwei Geräte gleichzeitig: beide sehen Version 1, eines bekommt einen Konflikt.
    const [x, y] = await Promise.all([
      syncOnce(c, realm([project({ id: 'px', name: 'X', q: 4, r: 2 })]), opts),
      syncOnce(c, realm([project({ id: 'py', name: 'Y', q: -3, r: 1 })]), opts),
    ]);
    const last = (await syncOnce(c, realm([]), opts)).realm;
    expect(last.projects.map((p) => p.id).sort()).toEqual(['p0', 'px', 'py']);
    expect([x.uploaded, y.uploaded]).toEqual([true, true]);
  });

  it('lehnt ab, wenn die Uhr des Geräts falsch geht', async () => {
    const { svc } = open();
    await expect(
      syncOnce(cfg(), realm(), { fetchFn: svc.fetchFn, now: () => clock + 10 * 60_000 })
    ).rejects.toThrow('geht 10 Minuten vor');
  });

  it('lehnt Stände mit Zeitangaben aus der Zukunft ab', async () => {
    const { opts } = open();
    const c = cfg();
    clock = NOW + 3_600_000; // ein Gerät, dessen Uhr damals vorging
    await syncOnce(c, realm([project({ id: 'z', q: 0, r: 0, last: clock })]), opts);
    clock = NOW;
    await expect(syncOnce(c, realm(), opts)).rejects.toThrow('Zukunft');
  });

  it('meldet einen falschen Schlüssel für ein bestehendes Reich', async () => {
    const { svc, opts } = open();
    const c = cfg();
    await syncOnce(c, realm(), opts);
    [...svc.realms.values()][0].token = 'x'.repeat(43);
    await expect(syncOnce(c, realm(), opts)).rejects.toThrow('kennt diesen Sync-Schlüssel nicht');
  });

  it('meldet einen nicht erreichbaren Dienst verständlich', async () => {
    const { opts } = open();
    await expect(
      syncOnce({ ...cfg(), server: 'https://anderswo.example/' }, realm(), opts)
    ).rejects.toThrow('nicht erreichbar');
  });

  it('übernimmt Löschungen von anderen Geräten', async () => {
    const { opts } = open();
    const c = cfg();
    const both = realm([project({ id: 'a', q: 0, r: 0 }), project({ id: 'b', q: 4, r: 2 })]);
    await syncOnce(c, both, opts);
    await syncOnce(c, { ...both, projects: [both.projects[0]], deleted: { b: ago(0) } }, opts);
    const r = await syncOnce(c, both, opts);
    expect(r.realm.projects.map((p) => p.id)).toEqual(['a']);
  });
});

describe('Zugangscode', () => {
  it('erkennt, ob der Dienst einen verlangt', async () => {
    expect(await checkServer(SERVER, service().fetchFn)).toEqual({ needsCode: true });
    expect(await checkServer(SERVER, service({ open: true }).fetchFn)).toEqual({
      needsCode: false,
    });
  });

  it('braucht ihn nur beim Anlegen eines neuen Reichs', async () => {
    const svc = service({ codes: { [CODE]: {} } });
    const opts = { now: () => clock, fetchFn: svc.fetchFn };
    const c = cfg();
    await expect(syncOnce(c, realm(), opts)).rejects.toThrow('Zugangscode fehlt oder ist falsch');
    await expect(syncOnce(c, realm(), { ...opts, code: 'rda_falsch' })).rejects.toThrow(
      'Zugangscode fehlt oder ist falsch'
    );
    await syncOnce(c, realm(), { ...opts, code: CODE });
    // Weitere Geräte und spätere Abgleiche kommen ohne aus.
    const r = await syncOnce(c, realm([project({ id: 'neu', q: 4, r: 2 })]), opts);
    expect(r.uploaded).toBe(true);
  });

  it('sagt, wenn alle Reiche des Zugangs belegt sind', async () => {
    const svc = service({ codes: { [CODE]: { max: 1 } } });
    const opts = { now: () => clock, fetchFn: svc.fetchFn, code: CODE };
    await syncOnce(cfg(), realm(), opts);
    await expect(syncOnce(cfg(), realm(), opts)).rejects.toThrow(
      'erlaubt ein Reich, und das gibt es schon'
    );
  });

  it('abgelaufen oder gesperrt: holt Neues, legt nichts mehr ab', async () => {
    const svc = service({ codes: { [CODE]: {} } });
    const opts = { now: () => clock, fetchFn: svc.fetchFn };
    const c = cfg();
    await syncOnce(c, realm([project({ id: 'a', name: 'A', q: 0, r: 0 })]), {
      ...opts,
      code: CODE,
    });

    svc.accounts.get(CODE)!.state = 'expired';
    const r = await syncOnce(c, realm([project({ id: 'b', name: 'B', q: 4, r: 2 })]), opts);
    expect(r.uploaded).toBe(false);
    expect(r.readOnly).toContain('abgelaufen');
    expect(r.realm.projects.map((p) => p.name)).toEqual(['A', 'B']);
    expect(svc.realms.size).toBe(1);
    expect([...svc.realms.values()][0].version).toBe(1);

    svc.accounts.get(CODE)!.state = 'blocked';
    const g = await syncOnce(c, realm([project({ id: 'b', q: 4, r: 2 })]), opts);
    expect(g.readOnly).toContain('gesperrt');
    // Neue Reiche gibt es dann gar nicht.
    await expect(syncOnce(cfg(), realm(), { ...opts, code: CODE })).rejects.toThrow('gesperrt');
  });

  it('meldet einen vollen Dienst', async () => {
    const svc = service({ codes: { [CODE]: {} } });
    svc.fill();
    await expect(
      syncOnce(cfg(), realm(), { now: () => clock, fetchFn: svc.fetchFn, code: CODE })
    ).rejects.toThrow('Speicher des Abgleich-Dienstes ist voll');
  });
});

describe('Abgleich-Dienst in der App', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => {
    cloudDisconnect(app([]));
    vi.unstubAllGlobals();
  });

  const app = (projects: Project[]): RealmState => ({
    loaded: true,
    storageOk: true,
    projects,
    chronicle: [],
    view: 'rat',
    sel: null,
    confirmDel: false,
    confirmEx: false,
    confirmReset: false,
    toast: '',
    toastSeq: 0,
    pendingImport: null,
    syncing: [],
    deleted: {},
    cloud: cloudIdle(),
  });

  it('verbindet zwei Geräte und holt Neues vom anderen', async () => {
    const svc = service({ codes: { [CODE]: {} } });
    const opts = { now: () => clock, fetchFn: svc.fetchFn };
    const c = cfg();
    const laptop = app([project({ id: 'pa', name: 'Laptop', q: 0, r: 0 })]);
    const handy = app([project({ id: 'pb', name: 'Handy', q: 4, r: 2 })]);

    expect(await cloudConnect(laptop, c, { ...opts, code: CODE })).toBe(true);
    expect(laptop.cloud).toMatchObject({ on: true, busy: false, last: clock, error: '' });
    expect(laptop.toast).toBe('Abgeglichen: nichts Neues');
    // Der Zugangscode wird nicht gespeichert.
    expect([...store.values()].join()).not.toContain(CODE);

    expect(await cloudConnect(handy, c, opts)).toBe(true);
    expect(handy.projects.map((p) => p.name)).toEqual(['Laptop', 'Handy']);

    expect(await cloudSync(laptop, opts)).toBe(true);
    expect(laptop.projects.map((p) => p.name)).toEqual(['Laptop', 'Handy']);
    expect(laptop.toast).toBe('Von deinen anderen Geräten: 1 Stadt neu');
    cloudDisconnect(laptop);
    expect(laptop.cloud.on).toBe(false);
    expect(store.size).toBe(1); // nur noch das Reich, kein Sync-Schlüssel
  });

  it('behält Änderungen, die während des Abgleichs entstehen', async () => {
    const svc = service({ open: true });
    const opts = { now: () => clock, fetchFn: svc.fetchFn };
    const c = cfg();
    const s = app([project({ id: 'pa', name: 'Laptop', q: 0, r: 0 })]);
    await cloudConnect(s, c, opts);
    const running = cloudSync(s, opts);
    s.projects = [...s.projects, project({ id: 'pn', name: 'Neu', q: -3, r: 1 })];
    expect(await running).toBe(true);
    expect(s.projects.map((p) => p.name)).toEqual(['Laptop', 'Neu']);
    // Die neue Stadt geht beim nächsten Abgleich hoch.
    expect(await cloudSync(s, opts)).toBe(true);
    const other = await syncOnce(c, realm([]), opts);
    expect(other.realm.projects.map((p) => p.name)).toContain('Neu');
  });

  it('bleibt getrennt, wenn der Zugangscode falsch ist', async () => {
    const svc = service({ codes: { [CODE]: {} } });
    const s = app([]);
    const ok = await cloudConnect(s, cfg(), {
      now: () => clock,
      fetchFn: svc.fetchFn,
      code: 'rda_falsch',
    });
    expect(ok).toBe(false);
    expect(s.cloud.on).toBe(false);
    expect(s.cloud.error).toContain('Zugangscode');
    expect(store.size).toBe(0);
  });

  it('zeigt einen abgelaufenen Zugang an und holt trotzdem Neues', async () => {
    const svc = service({ codes: { [CODE]: {} } });
    const opts = { now: () => clock, fetchFn: svc.fetchFn };
    const c = cfg();
    const laptop = app([project({ id: 'pa', name: 'Laptop', q: 0, r: 0 })]);
    const handy = app([]);
    await cloudConnect(laptop, c, { ...opts, code: CODE });
    await cloudConnect(handy, c, opts);

    svc.accounts.get(CODE)!.state = 'expired';
    laptop.projects = [...laptop.projects, project({ id: 'pl', name: 'Später', q: 4, r: 2 })];
    expect(await cloudSync(laptop, { ...opts, manual: true })).toBe(true);
    expect(laptop.cloud.on).toBe(true);
    expect(laptop.cloud.error).toContain('abgelaufen');
    expect(laptop.toast).toContain('abgelaufen');
    // Die eigene Änderung bleibt auf dem Gerät, beim anderen kommt sie nicht an.
    expect(laptop.projects.map((p) => p.name)).toEqual(['Laptop', 'Später']);
    await cloudSync(handy, opts);
    expect(handy.projects.map((p) => p.name)).toEqual(['Laptop']);
  });

  it('nimmt den Namen des Reichs mit', async () => {
    const svc = service({ open: true });
    const opts = { now: () => clock, fetchFn: svc.fetchFn };
    const c = cfg();
    const s = app([project({ id: 'pa', name: 'Laptop', q: 0, r: 0 })]);
    const at = vi.spyOn(Date, 'now').mockReturnValue(clock - 1000);
    updateRealm('', 'Privat', 'mein-reich');
    at.mockRestore();
    await cloudConnect(s, c, opts);
    expect((await syncOnce(c, realm([]), opts)).realm.meta?.name).toBe('Privat');

    // Ein anderes Gerät benennt später um.
    await syncOnce(c, { ...realm([]), meta: { name: 'Zuhause', at: clock + 1000 } }, opts);
    expect(await cloudSync(s, opts)).toBe(true);
    expect(currentRealm()).toMatchObject({ name: 'Zuhause', slug: 'mein-reich' });
    expect(s.toast).toBe('Von deinen anderen Geräten: Reich heißt jetzt „Zuhause“');
  });
});

describe('Vor dem Verbinden nachsehen', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => {
    openRealm('');
    vi.unstubAllGlobals();
  });

  it('zeigt den Stand dort, ohne etwas abzulegen', async () => {
    const svc = service({ open: true });
    const c = cfg();
    expect(await peekRealm(c, { fetchFn: svc.fetchFn })).toBeNull();
    await syncOnce(
      c,
      { ...realm(), meta: { name: 'Arbeit', at: clock } },
      {
        now: () => clock,
        fetchFn: svc.fetchFn,
      }
    );
    const put = vi.fn(svc.fetchFn);
    const got = await peekRealm(c, { fetchFn: put });
    expect(got?.meta?.name).toBe('Arbeit');
    expect(got?.projects).toHaveLength(1);
    expect(put.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('ein neues Reich bekommt die Verbindung, das geöffnete bleibt unverbunden', async () => {
    openRealm('');
    const c = cfg();
    const slug = await joinElsewhere(c, { kind: 'neu', name: 'Arbeit' });
    expect(slug).toBe('arbeit');
    expect(loadSyncConfig()).toBeNull();
    const r = listRealms().find((x) => x.slug === slug)!;
    expect(r).toMatchObject({ name: 'Arbeit' });
    expect(r.nameAt).toBeUndefined();
    openRealm('?reich=arbeit');
    expect(loadSyncConfig()).toEqual(c);
  });
});

describe('Abstand für den Abgleich im Hintergrund', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('ist ohne Einstellung zwei Minuten', () => {
    expect(loadSyncInterval()).toBe(INTERVAL_DEFAULT);
    expect(INTERVAL_DEFAULT).toBe(2);
  });

  it('merkt sich die Wahl, auch „aus“', () => {
    saveSyncInterval(1440);
    expect(loadSyncInterval()).toBe(1440);
    saveSyncInterval(0);
    expect(loadSyncInterval()).toBe(0);
  });

  it('nimmt nur die angebotenen Werte', () => {
    saveSyncInterval(5);
    saveSyncInterval(10);
    expect(loadSyncInterval()).toBe(5);
    store.set(INTERVAL_KEY, 'abc');
    expect(loadSyncInterval()).toBe(INTERVAL_DEFAULT);
    store.set(INTERVAL_KEY, '');
    expect(loadSyncInterval()).toBe(INTERVAL_DEFAULT);
  });

  it('benennt die Stufen', () => {
    expect(INTERVAL_CHOICES.map(intervalLabel)).toEqual([
      'Aus – nur beim Öffnen und nach Änderungen',
      'Alle 2 Minuten',
      'Alle 5 Minuten',
      'Alle 15 Minuten',
      'Jede Stunde',
      'Einmal am Tag',
    ]);
  });
});

describe('Sync-Schlüssel im sicheren Speicher (App)', () => {
  const local = new Map<string, string>();
  const secure = new Map<string, string>();
  let broken = false;
  const fake: KeyStore = {
    get: async (r) => {
      if (broken) throw new Error('kein Speicher');
      return secure.get(r) ?? null;
    },
    set: async (r, k) => {
      if (broken) throw new Error('kein Speicher');
      secure.set(r, k);
    },
    delete: async (r) => {
      if (broken) throw new Error('kein Speicher');
      secure.delete(r);
    },
  };
  const c = { server: SERVER, key: 'A'.repeat(43) };
  const stored = () => JSON.parse(local.get(CONFIG_KEY) ?? 'null') as unknown;

  beforeEach(() => {
    local.clear();
    secure.clear();
    broken = false;
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => local.get(k) ?? null,
      setItem: (k: string, v: string) => void local.set(k, v),
      removeItem: (k: string) => void local.delete(k),
    });
    openRealm('');
    setKeyStore(fake);
  });
  afterEach(() => {
    setKeyStore(undefined);
    vi.unstubAllGlobals();
  });

  it('der Schlüssel liegt im sicheren Speicher, im localStorage nur die Adresse', async () => {
    await saveSyncConfig(c);
    expect(secure.get('')).toBe(c.key);
    expect(stored()).toEqual({ server: SERVER, secure: true });
    expect(loadSyncConfig()).toEqual(c);
  });

  it('gilt sofort, auch bevor der Umzug durch ist', () => {
    void saveSyncConfig(c);
    expect(loadSyncConfig()).toEqual(c);
  });

  it('beim Start erst nach loadSyncKey verbunden', async () => {
    await saveSyncConfig(c);
    setKeyStore(fake); // Neustart: nichts mehr im Arbeitsspeicher
    expect(loadSyncConfig()).toBeNull();
    await loadSyncKey();
    expect(loadSyncConfig()).toEqual(c);
  });

  it('ein Schlüssel im localStorage gilt weiter und bleibt dort', async () => {
    local.set(CONFIG_KEY, JSON.stringify(c));
    await loadSyncKey();
    expect(secure.size).toBe(0);
    expect(loadSyncConfig()).toEqual(c);
  });

  it('Trennen löscht auch im sicheren Speicher, selbst direkt nach dem Verbinden', async () => {
    void saveSyncConfig(c);
    await saveSyncConfig(null);
    expect(secure.size).toBe(0);
    expect(local.has(CONFIG_KEY)).toBe(false);
    expect(loadSyncConfig()).toBeNull();
  });

  it('je Reich ein eigener Eintrag', async () => {
    await saveSyncConfig(c, 'rabc');
    expect(secure.get('rabc')).toBe(c.key);
    expect(secure.has('')).toBe(false);
    expect(loadSyncConfig()).toBeNull();
  });

  it('ohne erreichbaren Speicher bleibt es beim localStorage', async () => {
    broken = true;
    await saveSyncConfig(c);
    expect(stored()).toEqual(c);
    setKeyStore(fake);
    await loadSyncKey();
    expect(loadSyncConfig()).toEqual(c);
  });

  it('fehlt der Schlüssel im Speicher, ist das Reich getrennt', async () => {
    local.set(CONFIG_KEY, JSON.stringify({ server: SERVER, secure: true }));
    await loadSyncKey();
    expect(loadSyncConfig()).toBeNull();
    expect(local.has(CONFIG_KEY)).toBe(false);
  });

  it('ist der Speicher nur gerade nicht erreichbar, bleibt die Adresse stehen', async () => {
    local.set(CONFIG_KEY, JSON.stringify({ server: SERVER, secure: true }));
    broken = true;
    await loadSyncKey();
    expect(loadSyncConfig()).toBeNull();
    expect(local.has(CONFIG_KEY)).toBe(true);
  });
});
