import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RealmState } from './actions';
import {
  NEED_PASSWORD,
  addRepoMilestone,
  canWrite,
  cloudIdle,
  forgetRepoToken,
  forgetTokenPassword,
  lockRepoTokens,
  setRepoToken,
  syncAll,
  syncProject,
  toggleMilestone,
  unlockRepoTokens,
} from './actions';
import { SESSION_KEY, TOKENS_KEY, loadTokens, tokenFor } from './tokens';
import { project } from './test-utils';

const GH = { kind: 'github', origin: 'https://github.com', owner: 'octo', name: 'x' } as const;

function state(p: Partial<RealmState> = {}): RealmState {
  return {
    loaded: true,
    storageOk: true,
    projects: [],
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
    ...p,
  };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, ...init });

function fakeFetch(routes: Record<string, (init?: RequestInit) => Response>) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const hit = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((k) => u.startsWith(k));
    if (!hit) throw new Error(`unerwartet: ${u}`);
    return routes[hit](init);
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const PW = 'geheim-123';

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

let store: Map<string, string>;
let tab: ReturnType<typeof fakeStorage>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const local = fakeStorage();
  store = local.m;
  tab = fakeStorage();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', tab);
  await loadTokens();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const linked = () =>
  project({
    repo: { ...GH, syncedAt: 1 },
    ms: [
      { id: 'a', t: 'Alpha', done: false, doneAt: null, remote: 1 },
      { id: 'b', t: 'Beta', done: false, doneAt: null, remote: 2 },
    ],
  });

async function withToken(s: RealmState) {
  const f = fakeFetch({
    'https://api.github.com/user': () => json({ login: 'octocat' }),
    'https://api.github.com/repos/octo/x/milestones': () =>
      json([
        { number: 1, title: 'Alpha', state: 'open' },
        { number: 2, title: 'Beta', state: 'open' },
      ]),
    'https://api.github.com/repos/octo/x': () => json({}),
  });
  expect(await setRepoToken(s, GH, ' ghp_1 ', PW, f)).toBeNull();
}

describe('Token hinterlegen', () => {
  it('prüft den Token, verschlüsselt ihn und hält ihn aus dem Reich heraus', async () => {
    const s = state({ projects: [linked()] });
    await withToken(s);
    expect(s.tokens).toMatchObject({
      logins: { 'https://github.com': 'octocat' },
      hasPassword: true,
      unlocked: true,
      locked: false,
    });
    expect(tokenFor('https://github.com')).toBe('ghp_1');
    expect(canWrite(s, GH)).toBe(true);
    // Nirgends im Klartext, auch nicht unter dem eigenen Schlüssel.
    for (const v of store.values()) {
      expect(v).not.toContain('ghp_1');
      expect(v).not.toContain(PW);
    }
    const saved = JSON.parse(store.get(TOKENS_KEY)!);
    expect(saved.entries['https://github.com'].sealed).toBeDefined();
  });

  it('verlangt beim ersten Token ein Passwort', async () => {
    const s = state();
    const f = fakeFetch({ 'https://api.github.com/user': () => json({ login: 'octocat' }) });
    expect(await setRepoToken(s, GH, 'ghp_1', undefined, f)).toBe(NEED_PASSWORD);
    expect(tokenFor('https://github.com')).toBeUndefined();
  });

  it('bleibt im selben Tab entsperrt, in einem neuen gesperrt', async () => {
    const s = state({ projects: [linked()] });
    await withToken(s);
    // Neu laden im selben Tab: Schlüssel aus dem sessionStorage.
    expect(await loadTokens()).toMatchObject({ unlocked: true, locked: false });
    expect(tokenFor('https://github.com')).toBe('ghp_1');
    // Neuer Tab bzw. Browser neu gestartet.
    tab.m.clear();
    expect(await loadTokens()).toMatchObject({ unlocked: false, locked: true });
    expect(tokenFor('https://github.com')).toBeUndefined();
  });

  it('entsperrt nur mit dem richtigen Passwort', async () => {
    const s = state({ projects: [linked()] });
    await withToken(s);
    tab.m.clear();
    s.tokens = await loadTokens();
    expect(await unlockRepoTokens(s, 'falsch-falsch')).toBe('Das Passwort stimmt nicht.');
    expect(tokenFor('https://github.com')).toBeUndefined();
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones': () => json([]),
      'https://api.github.com/repos/octo/x': () => json({}),
    });
    expect(await unlockRepoTokens(s, PW, f)).toBeNull();
    expect(tokenFor('https://github.com')).toBe('ghp_1');
    expect(s.tokens).toMatchObject({ unlocked: true, locked: false });
    // Nach dem Entsperren gleicht die App die Städte mit Token ab.
    expect(f).toHaveBeenCalled();
  });

  it('sperrt wieder auf Wunsch', async () => {
    const s = state();
    await withToken(s);
    lockRepoTokens(s);
    expect(tokenFor('https://github.com')).toBeUndefined();
    expect(tab.m.has(SESSION_KEY)).toBe(false);
    expect(s.tokens).toMatchObject({ locked: true });
  });

  it('gleicht gesperrte Repos beim Start nicht ohne Token ab', async () => {
    const s = state({ projects: [project({ repo: { ...GH } })] });
    await withToken(s);
    tab.m.clear();
    s.tokens = await loadTokens();
    // Lange nicht abgeglichen, also beim Start fällig.
    s.projects[0].repo!.syncedAt = undefined;
    const f = fakeFetch({});
    await syncAll(s, f);
    expect(f).not.toHaveBeenCalled();
    expect(s.toast).toContain('gesperrt');
    // Auch „Abgleichen“ von Hand nicht ohne Token.
    await syncProject(s, s.projects[0].id, { fetchFn: f, manual: true });
    expect(f).not.toHaveBeenCalled();
    expect(s.toast).toContain('Entsperre');
  });

  it('Passwort vergessen löscht die verschlüsselten Tokens und das Passwort', async () => {
    const s = state();
    await withToken(s);
    forgetTokenPassword(s);
    expect(s.tokens).toMatchObject({ logins: {}, hasPassword: false, locked: false });
    expect(tokenFor('https://github.com')).toBeUndefined();
  });

  it('speichert einen abgelehnten Token nicht', async () => {
    const s = state();
    const f = fakeFetch({
      'https://api.github.com/user': () => new Response('{}', { status: 401 }),
    });
    expect(await setRepoToken(s, GH, 'falsch', PW, f)).toContain('gilt nicht');
    expect(tokenFor('https://github.com')).toBeUndefined();
    expect(canWrite(s, GH)).toBe(false);
  });

  it('vergisst den Token, und mit dem letzten auch das Passwort', async () => {
    const s = state();
    await withToken(s);
    await forgetRepoToken(s, GH);
    expect(tokenFor('https://github.com')).toBeUndefined();
    expect(s.tokens).toMatchObject({ logins: {}, hasPassword: false });
    expect((await loadTokens()).logins).toEqual({});
  });

  it('liest private Repos mit dem Token', async () => {
    const s = state({ projects: [linked()] });
    await withToken(s);
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones': () => json([]),
      'https://api.github.com/repos/octo/x': () => json({}),
    });
    await syncProject(s, 'p1', { fetchFn: f });
    expect(f.mock.calls[0][1]).toMatchObject({ headers: { Authorization: 'Bearer ghp_1' } });
  });
});

describe('Meilensteine im Repo ändern', () => {
  it('ohne Token bleiben verknüpfte Meilensteine unverändert', async () => {
    const s = state({ projects: [linked()] });
    await toggleMilestone(s, 'p1', 'a', true);
    expect(s.projects[0].ms[0].done).toBe(false);
  });

  it('schließt im Repo und übernimmt das Ergebnis samt Chronik', async () => {
    const s = state({ projects: [linked()] });
    await withToken(s);
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones/1': () =>
        json({ number: 1, title: 'Alpha', state: 'closed', closed_at: '2026-12-01T10:00:00Z' }),
    });
    vi.stubGlobal('fetch', f);
    const pending = toggleMilestone(s, 'p1', 'a', true);
    expect(s.writing).toEqual(['a']);
    await pending;
    expect(s.writing).toEqual([]);
    const m = s.projects[0].ms[0];
    expect(m).toMatchObject({ id: 'a', remote: 1, done: true });
    expect(m.doneAt).toBe(Date.parse('2026-12-01T10:00:00Z'));
    // 1 von 2 erreicht: Aufstieg, wie beim Abhaken eigener Meilensteine.
    expect(s.chronicle[0].text).toContain('steigt auf');
  });

  it('lässt bei einem Fehler alles, wie es war, und sagt Bescheid', async () => {
    const s = state({ projects: [linked()] });
    await withToken(s);
    vi.stubGlobal(
      'fetch',
      fakeFetch({ 'https://api.github.com/': () => new Response('{}', { status: 403 }) })
    );
    await toggleMilestone(s, 'p1', 'a', true);
    expect(s.projects[0].ms[0].done).toBe(false);
    expect(s.toast).toContain('darf das');
  });

  it('legt einen neuen Meilenstein im Repo an, verknüpft', async () => {
    const s = state({ projects: [linked()] });
    await withToken(s);
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones': () =>
        json({ number: 3, title: 'Gamma', state: 'open' }),
    });
    await addRepoMilestone(s, 'p1', ' Gamma ', f);
    expect(f.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    const m = s.projects[0].ms[2];
    expect(m).toMatchObject({ t: 'Gamma', remote: 3, done: false });
    expect(s.projects[0].stamps?.ms).toBeGreaterThan(0);
  });

  it('gleicht nicht ab, solange eine Änderung im Repo läuft', async () => {
    const s = state({ projects: [linked()], writing: ['a'] });
    const f = fakeFetch({});
    expect(await syncProject(s, 'p1', { fetchFn: f })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});
