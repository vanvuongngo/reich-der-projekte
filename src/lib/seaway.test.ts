import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RealmState } from './actions';
import { cloudIdle, foundElsewhere, setSeaTopic } from './actions';
import { mergeRealm } from './merge';
import { createRealm, openRealm } from './realms';
import { loadRealm, parseRealm } from './storage';
import { NOW, ago, ms, project } from './test-utils';
import type { Project, Realm } from './types';
import type { SeaCity, WorldCity } from './world';
import { seaCity, seaRoutes, seaSummary, seawaysOf } from './world';

const sea = (realm: string, p: Project): SeaCity =>
  seaCity({ id: realm, slug: realm, name: realm[0].toUpperCase() + realm.slice(1) }, p);

const wc = (realm: string, id: string, name: string, extra: Partial<WorldCity> = {}) =>
  ({ realm, slug: realm, realmName: realm, id, name, x: 0, y: 0, ...extra }) as WorldCity;

describe('Seeweg-Thema', () => {
  const repo = { kind: 'github' as const, origin: 'https://github.com', owner: 'x', name: 'bot' };
  const others = [
    sea('arbeit', project({ id: 'b', name: 'Website' })),
    sea('arbeit', project({ id: 'c', name: 'Firmenseite', sea: 'Homepage' })),
    sea('verein', project({ id: 'd', name: 'Website', sea: '' })),
    sea('verein', project({ id: 'e', name: 'Chatbot', repo })),
  ];
  const ids = (p: Partial<Project>) => seawaysOf(project(p), others).map((w) => w.id);

  it('ohne Thema verbindet der Name, eine Stadt ohne Seewege bleibt außen vor', () => {
    expect(ids({ name: 'Website' })).toEqual(['b']);
  });

  it('ein eigenes Thema verbindet statt des Namens, mit Namen und Themen anderer', () => {
    expect(ids({ name: 'Website', sea: 'Homepage' })).toEqual(['c']);
    expect(ids({ name: 'Irgendwas', sea: 'website' })).toEqual(['b']);
  });

  it('keine Seewege heißt auch nicht über das Repo', () => {
    expect(ids({ name: 'Bot', repo })).toEqual(['e']);
    expect(ids({ name: 'Bot', repo, sea: '' })).toEqual([]);
    expect(ids({ name: 'Bot', repo, sea: 'Thema' })).toEqual(['e']);
  });

  it('die Inselkarte folgt derselben Regel', () => {
    const routes = seaRoutes([
      wc('privat', 'a', 'Website', { sea: 'Homepage' }),
      wc('arbeit', 'b', 'Website'),
      wc('verein', 'c', 'Homepage'),
      wc('lernen', 'd', 'Website', { sea: '' }),
    ]);
    expect(routes.map((r) => `${r.a.id}-${r.b.id}:${r.label}`)).toEqual(['a-c:Homepage']);
  });
});

describe('seaSummary', () => {
  it('zählt Meilensteine und Reiche zusammen und nennt, wo zuletzt gebaut wurde', () => {
    const here = project({ ms: ms(4, 1), last: ago(5) });
    const ways = [
      sea('arbeit', project({ id: 'b', ms: ms(3, 2), last: ago(1) })),
      sea('verein', project({ id: 'c', ms: ms(2, 0), last: ago(9) })),
    ];
    expect(seaSummary(here, ways)).toEqual({
      realms: 3,
      done: 3,
      total: 9,
      last: ago(1),
      lastIn: 'Arbeit',
    });
    expect(seaSummary(project({ last: NOW }), ways).lastIn).toBeNull();
  });
});

describe('Thema im Abgleich und beim Laden', () => {
  it('bleibt beim Laden erhalten, auch leer', () => {
    const r = (sea: unknown) =>
      parseRealm(JSON.stringify({ version: 1, projects: [project({ sea } as never)] })).projects[0]
        .sea;
    expect(r('  Homepage ')).toBe('Homepage');
    expect(r('')).toBe('');
    expect(r(undefined)).toBeUndefined();
    expect(r(5)).toBeUndefined();
  });

  it('die jüngere Änderung gewinnt, auch das Zurücksetzen auf automatisch', () => {
    const realm = (p: Project): Realm => ({ version: 1, projects: [p], chronicle: [] });
    const a = project({ sea: 'Homepage', stamps: { sea: ago(2) } });
    const b = project({ stamps: { sea: ago(1) } });
    expect(mergeRealm(realm(a), realm(b), NOW).projects[0].sea).toBeUndefined();
    expect(mergeRealm(realm(b), realm({ ...a, stamps: { sea: NOW } }), NOW).projects[0].sea).toBe(
      'Homepage'
    );
  });
});

function state(p: Partial<RealmState> = {}): RealmState {
  return {
    loaded: true,
    storageOk: true,
    projects: [],
    chronicle: [],
    view: 'stadt',
    sel: null,
    confirmDel: false,
    confirmEx: false,
    confirmReset: false,
    toast: '',
    toastSeq: 0,
    pendingImport: null,
    syncing: [],
    cloud: cloudIdle(),
    deleted: {},
    ...p,
  };
}

describe('Seewege bearbeiten', () => {
  let mem: Map<string, string>;
  beforeEach(() => {
    vi.useFakeTimers();
    mem = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    });
    openRealm('?reich=mein-reich');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('setzt, leert und entfernt das Thema mit Zeitstempel', () => {
    const s = state({ projects: [project({ id: 'p1' })] });
    setSeaTopic(s, 'p1', '  Homepage  ');
    expect(s.projects[0].sea).toBe('Homepage');
    expect(s.projects[0].stamps?.sea).toBeGreaterThan(0);
    setSeaTopic(s, 'p1', '');
    expect(s.projects[0].sea).toBe('');
    setSeaTopic(s, 'p1', undefined);
    expect('sea' in s.projects[0]).toBe(false);
    expect(loadRealm()?.projects[0].sea).toBeUndefined();
  });

  it('gründet dieselbe Stadt im anderen Reich, ohne eigene Meilensteine und Notizen', () => {
    const arbeit = createRealm('Arbeit');
    const repo = { kind: 'github' as const, origin: 'https://github.com', owner: 'x', name: 'bot' };
    const p = project({
      id: 'p1',
      name: 'Bot',
      cat: 'kreativ',
      status: 'fertig',
      note: 'privat',
      repo,
      sea: 'Chatbots',
      ms: [
        { id: 'm1', t: 'Eigener', done: true },
        { id: 'm2', t: 'Aus dem Repo', done: false, remote: 3 },
      ],
    });
    const s = state({ projects: [p], sel: 'p1' });

    const id = foundElsewhere(s, 'p1', arbeit, 'Privat');

    expect(id).toBeTruthy();
    const there = loadRealm(arbeit.id)!;
    const c = there.projects[0];
    expect(c).toMatchObject({ id, name: 'Bot', cat: 'kreativ', status: 'aktiv', note: '' });
    expect(c.sea).toBe('Chatbots');
    expect(c.repo).toMatchObject({ owner: 'x', name: 'bot' });
    expect(c.ms.map((m) => m.t)).toEqual(['Aus dem Repo']);
    expect(c.q).not.toBeUndefined();
    expect(there.chronicle[0].text).toContain('Seeweg nach Privat');
    // Hier bleibt alles, und der Seeweg ist sofort da.
    expect(s.projects).toHaveLength(1);
    expect(seawaysOf(s.projects[0], s.sea ?? []).map((w) => w.id)).toEqual([id]);
    expect(s.toastLink?.href).toBe(`?reich=arbeit#stadt=${id}`);
  });
});
