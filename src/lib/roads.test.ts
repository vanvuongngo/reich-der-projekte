import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RealmState } from './actions';
import { addNeed, cloudIdle, removeNeed, setStatus } from './actions';
import { hexDist } from './hex';
import { mergeRealm } from './merge';
import {
  hexLine,
  needCandidates,
  neededBy,
  needsOf,
  roadsOf,
  waitingFor,
  wouldCycle,
} from './roads';
import { parseRealm } from './storage';
import { NOW, project } from './test-utils';
import type { Project, Realm } from './types';

const city = (id: string, p: Partial<Project> = {}) =>
  project({ id, name: id.toUpperCase(), ...p });

function state(projects: Project[]): RealmState {
  return {
    loaded: true,
    storageOk: true,
    projects,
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
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('hexLine', () => {
  it('geht Feld für Feld von A nach B, beide Enden eingeschlossen', () => {
    for (const [a, b] of [
      [
        { q: 0, r: 0 },
        { q: 3, r: -1 },
      ],
      [
        { q: -2, r: 3 },
        { q: 4, r: -4 },
      ],
      [
        { q: 1, r: 1 },
        { q: 1, r: -3 },
      ],
      [
        { q: 0, r: 0 },
        { q: 1, r: 0 },
      ],
    ]) {
      const line = hexLine(a, b);
      expect(line[0]).toEqual(a);
      expect(line.at(-1)).toEqual(b);
      expect(line).toHaveLength(hexDist(a, b) + 1);
      // Jeder Schritt geht auf ein Nachbarfeld.
      for (let i = 1; i < line.length; i++) expect(hexDist(line[i - 1], line[i])).toBe(1);
    }
  });

  it('bleibt bei gleichem Feld ein Punkt', () => {
    expect(hexLine({ q: 2, r: 2 }, { q: 2, r: 2 })).toEqual([{ q: 2, r: 2 }]);
  });
});

describe('Abhängigkeiten', () => {
  const a = city('a', { status: 'fertig' });
  const b = city('b', { needs: ['a'] });
  const c = city('c', { needs: ['b', 'weg', 'c'] });
  const all = [a, b, c];

  it('liest, wer wen braucht, und übergeht verschwundene Städte und sich selbst', () => {
    expect(needsOf(c, all).map((p) => p.id)).toEqual(['b']);
    expect(neededBy(b, all).map((p) => p.id)).toEqual(['c']);
    expect(roadsOf(all).map((r) => [r.from.id, r.to.id, r.built])).toEqual([
      ['a', 'b', true],
      ['b', 'c', false],
    ]);
  });

  it('wartet nur auf Städte, die nicht fertig sind', () => {
    expect(waitingFor(b, all)).toEqual([]);
    expect(waitingFor(c, all).map((p) => p.id)).toEqual(['b']);
  });

  it('erkennt Kreise, auch über Umwege', () => {
    expect(wouldCycle(all, 'a', 'c')).toBe(true);
    expect(wouldCycle(all, 'a', 'a')).toBe(true);
    expect(wouldCycle(all, 'c', 'a')).toBe(false);
    expect(needCandidates(a, all)).toEqual([]);
    expect(needCandidates(c, all).map((p) => p.id)).toEqual(['a']);
  });
});

describe('Straßen bauen und abreißen', () => {
  it('legt eine Straße an, mit Zeitstempel und Chronik', () => {
    const s = state([city('a'), city('b')]);
    addNeed(s, 'b', 'a');
    expect(s.projects[1].needs).toEqual(['a']);
    expect(s.projects[1].stamps?.needs).toBe(NOW);
    expect(s.chronicle[0].text).toContain('Straße von A nach B');
    expect(s.toast).toContain('im Bau');
  });

  it('lehnt Kreise ab', () => {
    const s = state([city('a', { needs: ['b'] }), city('b')]);
    addNeed(s, 'b', 'a');
    expect(s.projects[1].needs).toBeUndefined();
    expect(s.toast).toContain('Kreis');
  });

  it('reißt ab und lässt kein leeres Feld zurück', () => {
    const s = state([city('a'), city('b', { needs: ['a'] })]);
    removeNeed(s, 'b', 'a');
    expect(s.projects[1].needs).toBeUndefined();
    expect(s.projects[1].stamps?.needs).toBe(NOW);
  });

  it('pflastert die Straßen, wenn die gebrauchte Stadt fertig wird', () => {
    const s = state([city('a'), city('b', { needs: ['a'] })]);
    setStatus(s, 'a', 'fertig');
    expect(s.chronicle.map((c) => c.text)).toContain('Straßen von A nach B sind gepflastert');
  });
});

describe('Abgleich und Import', () => {
  const realm = (projects: Project[]): Realm => ({ version: 1, projects, chronicle: [] });

  it('nimmt beim Abgleich die jüngere Liste', () => {
    const old = city('b', { needs: ['a'], stamps: { needs: NOW - 1000 } });
    const neu = city('b', { needs: ['a', 'c'], stamps: { needs: NOW - 10 } });
    const m = mergeRealm(realm([city('a'), old]), realm([city('a'), neu]), NOW);
    expect(m.projects.find((p) => p.id === 'b')?.needs).toEqual(['a', 'c']);
  });

  it('prüft beim Import: nur Kennungen, ohne Doppelte und ohne sich selbst', () => {
    const raw = JSON.stringify(
      realm([city('a'), { ...city('b'), needs: ['a', 'a', 'b', 7, ''] } as never])
    );
    const r = parseRealm(raw);
    expect(r.projects.find((p) => p.id === 'b')?.needs).toEqual(['a']);
    expect(r.projects.find((p) => p.id === 'a')?.needs).toBeUndefined();
  });
});
