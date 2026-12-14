import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RealmState } from './actions';
import { absorbStored, cloudIdle, moveProject, realmOf } from './actions';
import { createRealm, openRealm } from './realms';
import { loadRealm } from './storage';
import { ms, project } from './test-utils';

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

describe('Stadt umsiedeln', () => {
  it('nimmt Meilensteine und Notiz mit, hier bleibt nur die Chronik', () => {
    const arbeit = createRealm('Arbeit');
    const p = project({ id: 'p1', name: 'Website', note: 'wichtig', ms: ms(1, 1) });
    const s = state({ projects: [p], sel: 'p1' });

    const ok = moveProject(
      s,
      'p1',
      { id: arbeit.id, name: 'Arbeit', href: '?reich=arbeit' },
      'Privat'
    );

    expect(ok).toBe(true);
    expect(s.projects).toEqual([]);
    expect(s.deleted.p1).toBeGreaterThan(0);
    expect(s.chronicle[0].text).toBe('Website nach Arbeit umgesiedelt');
    expect(s.view).toBe('rat');
    expect(s.toastLink).toEqual({ href: '?reich=arbeit', label: 'Zu Arbeit' });

    const dest = loadRealm(arbeit.id)!;
    const moved = dest.projects[0];
    expect(moved.name).toBe('Website');
    expect(moved.note).toBe('wichtig');
    expect(moved.ms.map((m) => [m.t, m.done])).toEqual([['Schritt 1', true]]);
    // Neue Kennungen, damit der Lösch-Vermerk im alten Reich sie nicht trifft.
    expect(moved.id).not.toBe('p1');
    expect(moved.ms[0].id).not.toBe('m0');
    expect(moved.q).not.toBeUndefined();
    expect(dest.chronicle[0].text).toBe('Website aus Privat übernommen');
  });

  it('lässt Straßen zurück, die gibt es nur innerhalb eines Reichs', () => {
    const arbeit = createRealm('Arbeit');
    const p = project({ id: 'p1', name: 'B', needs: ['p0'] });
    moveProject(state({ projects: [p] }), 'p1', { id: arbeit.id, name: 'Arbeit', href: '' }, 'X');
    expect(loadRealm(arbeit.id)!.projects[0].needs).toBeUndefined();
  });

  it('setzt die Stadt im Ziel auf einen freien Platz', () => {
    const arbeit = createRealm('Arbeit');
    const a = project({ id: 'a', name: 'A', cat: 'code', q: 0, r: 0 });
    const b = project({ id: 'b', name: 'B', cat: 'code', q: 0, r: 0 });
    moveProject(state({ projects: [a] }), 'a', { id: arbeit.id, name: 'Arbeit', href: '' }, 'X');
    moveProject(state({ projects: [b] }), 'b', { id: arbeit.id, name: 'Arbeit', href: '' }, 'X');
    const [p1, p2] = loadRealm(arbeit.id)!.projects;
    expect(`${p1.q},${p1.r}`).not.toBe(`${p2.q},${p2.r}`);
  });

  it('bleibt hier, wenn das Ziel nicht gespeichert werden kann', () => {
    const arbeit = createRealm('Arbeit');
    const s = state({ projects: [project({ id: 'p1' })] });
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('voll');
      },
      removeItem: () => {},
    });
    expect(moveProject(s, 'p1', { id: arbeit.id, name: 'Arbeit', href: '' }, 'X')).toBe(false);
    expect(s.projects.map((p) => p.id)).toEqual(['p1']);
  });
});

describe('Stand aus einem anderen Tab', () => {
  it('übernimmt eine umgesiedelte Stadt, statt sie zu überschreiben', () => {
    const s = state({ projects: [project({ id: 'p1', name: 'Hier' })] });
    const other = realmOf(state({ projects: [project({ id: 'p2', name: 'Dazu' })] }));
    absorbStored(s, JSON.stringify(other));
    expect(s.projects.map((p) => p.name).sort()).toEqual(['Dazu', 'Hier']);
  });

  it('ändert nichts, wenn der Stand schon gleich ist', () => {
    const s = state({ projects: [project({ id: 'p1', q: 2, r: -4 })] });
    const before = JSON.stringify(realmOf(s));
    mem.clear();
    absorbStored(s, before);
    expect([...mem.entries()]).toEqual([]);
  });
});
