import { describe, expect, it } from 'vitest';

import {
  CHRONICLE_LIMIT,
  canonical,
  TOMBSTONE_DAYS,
  describeSummary,
  futureStamp,
  mergeRealm,
  mergeSummary,
} from './merge';
import { hexKey } from './hex';
import { exampleRealm } from './storage';
import { DAY_MS, NOW, ago, ms, project } from './test-utils';
import type { ChronicleEntry, Project, Realm } from './types';

const realm = (projects: Project[], chronicle: ChronicleEntry[] = [], deleted = {}): Realm => ({
  version: 1,
  projects,
  chronicle,
  deleted,
});
const merge = (a: Realm, b: Realm) => mergeRealm(a, b, NOW);

/** Beide Richtungen müssen dasselbe ergeben, sonst laufen die Geräte auseinander. */
function both(a: Realm, b: Realm) {
  const ab = merge(a, b);
  expect(merge(b, a)).toEqual(ab);
  return ab;
}

describe('mergeRealm', () => {
  it('vereinigt Städte, die es nur auf einem Gerät gibt', () => {
    const a = realm([project({ id: 'pa', q: 0, r: 0, name: 'A' })]);
    const b = realm([project({ id: 'pb', name: 'B', created: ago(10) })]);
    const m = both(a, b);
    expect(m.projects.map((p) => p.name)).toEqual(['A', 'B']);
    expect(m.projects.every((p) => p.q != null)).toBe(true);
  });

  it('nimmt pro Feld die jüngere Änderung', () => {
    const base = project({ id: 'p', q: 0, r: 0 });
    const a = realm([{ ...base, note: 'vom Laptop', stamps: { note: ago(1) } }]);
    const b = realm([{ ...base, status: 'pausiert', stamps: { status: ago(2), note: ago(5) } }]);
    const [p] = both(a, b).projects;
    expect(p.note).toBe('vom Laptop');
    expect(p.status).toBe('pausiert');
    expect(p.stamps).toEqual({ note: ago(1), status: ago(2) });
  });

  it('nimmt die spätere Aktivität und die frühere Gründung', () => {
    const base = project({ id: 'p', q: 0, r: 0 });
    const [p] = both(
      realm([{ ...base, last: ago(1), created: ago(20) }]),
      realm([{ ...base, last: ago(5), created: ago(30) }])
    ).projects;
    expect(p.last).toBe(ago(1));
    expect(p.created).toBe(ago(30));
  });

  it('führt Meilensteine einzeln zusammen', () => {
    const base = project({ id: 'p', q: 0, r: 0, ms: ms(3, 0) });
    const a = realm([
      {
        ...base,
        ms: base.ms.map((m) =>
          m.id === 'm0' ? { ...m, done: true, doneAt: ago(1), at: ago(1) } : m
        ),
      },
    ]);
    const b = realm([
      {
        ...base,
        ms: [...base.ms, { id: 'mx', t: 'Neu vom Handy', done: false, at: ago(2) }],
        stamps: { ms: ago(2) },
      },
    ]);
    const [p] = both(a, b).projects;
    expect(p.ms.map((m) => [m.id, m.done])).toEqual([
      ['m0', true],
      ['m1', false],
      ['m2', false],
      ['mx', false],
    ]);
  });

  it('setzt neue Meilensteine hinter ihren Vorgänger', () => {
    const base = project({ id: 'p', q: 0, r: 0, ms: ms(3, 0) });
    const [m0, m1, m2] = base.ms;
    const x = { id: 'x', t: 'Eingeschoben', done: false };
    const a = realm([{ ...base, ms: [m0, x, m1, m2], stamps: { ms: ago(5) } }]);
    const b = realm([{ ...base, ms: [m2, m0, m1], stamps: { ms: ago(1) } }]);
    expect(both(a, b).projects[0].ms.map((m) => m.id)).toEqual(['m2', 'm0', 'x', 'm1']);
  });

  it('löscht, was auf einem Gerät gelöscht wurde', () => {
    const keep = project({ id: 'keep', q: 0, r: 0, ms: ms(2, 0) });
    const gone = project({ id: 'gone', name: 'Weg' });
    const c = (id: string): ChronicleEntry => ({ id, ts: ago(1), text: id });
    const a = realm([keep, gone], [c('c1'), c('c2')]);
    const b = realm([{ ...keep, ms: [keep.ms[0]] }], [c('c1')], {
      gone: ago(1),
      m1: ago(1),
      c2: ago(1),
    });
    const m = both(a, b);
    expect(m.projects.map((p) => p.id)).toEqual(['keep']);
    expect(m.projects[0].ms.map((x) => x.id)).toEqual(['m0']);
    expect(m.chronicle.map((x) => x.id)).toEqual(['c1']);
    expect(m.deleted).toEqual({ gone: ago(1), m1: ago(1), c2: ago(1) });
  });

  it('vergisst sehr alte Lösch-Vermerke', () => {
    const old = NOW - (TOMBSTONE_DAYS + 1) * DAY_MS;
    expect(merge(realm([], [], { x: old, y: ago(1) }), realm([])).deleted).toEqual({ y: ago(1) });
  });

  it('behält einen Repo-Meilenstein nur einmal, auch wenn beide Geräte ihn geholt haben', () => {
    const repo = { kind: 'github' as const, origin: 'https://github.com', owner: 'o', name: 'r' };
    const base = project({ id: 'p', q: 0, r: 0, repo });
    const a = realm([{ ...base, ms: [{ id: 'ma', t: 'v1', done: false, remote: 5, at: ago(3) }] }]);
    const b = realm([
      { ...base, ms: [{ id: 'mb', t: 'v1', done: true, doneAt: ago(1), remote: 5, at: ago(1) }] },
    ]);
    const [p] = both(a, b).projects;
    expect(p.ms.map((m) => [m.id, m.done])).toEqual([['mb', true]]);
  });

  it('macht Repo-Meilensteine wieder zu eigenen, wenn die Verknüpfung gelöst wurde', () => {
    const repo = { kind: 'github' as const, origin: 'https://github.com', owner: 'o', name: 'r' };
    const base = project({ id: 'p', q: 0, r: 0 });
    const a = realm([
      {
        ...base,
        repo,
        stamps: { repo: ago(5) },
        ms: [{ id: 'm', t: 'X', done: false, remote: 1 }],
      },
    ]);
    const b = realm([
      { ...base, stamps: { repo: ago(1) }, ms: [{ id: 'm', t: 'X', done: false, at: ago(1) }] },
    ]);
    const [p] = both(a, b).projects;
    expect(p.repo).toBeUndefined();
    expect(p.ms).toEqual([{ id: 'm', t: 'X', done: false, at: ago(1) }]);
  });

  it('lässt Städte auf demselben Feld nicht übereinander stehen', () => {
    const a = realm([project({ id: 'pa', created: ago(10), q: 2, r: 1 })]);
    const b = realm([project({ id: 'pb', created: ago(5), q: 2, r: 1 })]);
    const m = both(a, b);
    const [pa, pb] = m.projects;
    expect(hexKey(pa.q!, pa.r!)).toBe(hexKey(2, 1));
    expect(hexKey(pb.q!, pb.r!)).not.toBe(hexKey(2, 1));
    expect(pb.stamps?.pos).toBe(NOW);
    // Ein zweiter Abgleich ändert nichts mehr.
    expect(merge(m, b)).toEqual(m);
  });

  it('zeigt gleiche Ereignisse von zwei Geräten nur einmal', () => {
    const text = 'X: „Release“ erreicht';
    const m = both(
      realm([], [{ id: 'c1', ts: ago(1), text }]),
      realm(
        [],
        [
          { id: 'c2', ts: ago(1) + 60_000, text },
          { id: 'c3', ts: ago(3), text },
        ]
      )
    );
    expect(m.chronicle.map((c) => c.id)).toEqual(['c1', 'c3']);
  });

  it('sortiert die Chronik neu zuerst und begrenzt sie', () => {
    const many = (prefix: string, off: number) =>
      Array.from({ length: CHRONICLE_LIMIT }, (_, i) => ({
        id: `${prefix}${i}`,
        ts: ago(i * 2 + off),
        text: `${prefix} ${i}`,
      }));
    const m = both(realm([], many('a', 0)), realm([], many('b', 1)));
    expect(m.chronicle).toHaveLength(CHRONICLE_LIMIT);
    expect(m.chronicle.slice(0, 3).map((c) => c.id)).toEqual(['a0', 'b0', 'a1']);
  });

  it('kommt auch mit Daten ohne Zeitstempel auf beiden Geräten zum selben Ergebnis', () => {
    const base = project({ id: 'p', q: 0, r: 0 });
    both(realm([{ ...base, name: 'Alt' }]), realm([{ ...base, name: 'Neu' }]));
  });

  it('ändert nichts, wenn beide Stände gleich sind', () => {
    const ex = exampleRealm(NOW);
    expect(merge(ex, ex)).toEqual(JSON.parse(JSON.stringify(ex)));
  });

  it('lässt die Eingaben unverändert', () => {
    const a = exampleRealm(NOW);
    const b = realm([project({ id: 'neu', q: 0, r: 0 })], [], { ex1: ago(1) });
    const before = JSON.stringify([a, b]);
    merge(a, b);
    expect(JSON.stringify([a, b])).toBe(before);
  });
});

describe('mergeSummary', () => {
  it('zählt neue, geänderte und entfernte Städte', () => {
    const before = realm([project({ id: 'a' }), project({ id: 'b' }), project({ id: 'c' })]);
    const after = realm([
      project({ id: 'a' }),
      project({ id: 'b', name: 'Neu' }),
      project({ id: 'd' }),
    ]);
    const s = mergeSummary(before, after);
    expect(s).toEqual({ added: 1, changed: 1, removed: 1 });
    expect(describeSummary(s)).toBe('1 Stadt neu, 1 geändert, 1 entfernt');
    expect(describeSummary({ added: 0, changed: 0, removed: 0 })).toBe('nichts Neues');
  });
});

describe('futureStamp', () => {
  const later = NOW + 10 * 60_000;

  it('findet nichts in normalen Daten', () => {
    expect(futureStamp(exampleRealm(NOW), NOW)).toBeNull();
    expect(futureStamp(realm([project({ last: NOW + 60_000 })]), NOW)).toBeNull(); // Spielraum
  });

  it('findet Zeitangaben aus der Zukunft überall', () => {
    const p = project({ name: 'X' });
    expect(futureStamp(realm([{ ...p, last: later }]), NOW)).toBe('Stadt „X“');
    expect(futureStamp(realm([{ ...p, stamps: { note: later } }]), NOW)).toBe('Stadt „X“');
    expect(
      futureStamp(realm([{ ...p, ms: [{ id: 'm', t: 'M', done: false, at: later }] }]), NOW)
    ).toBe('Meilenstein „M“ in Stadt „X“');
    expect(futureStamp(realm([], [{ id: 'c', ts: later, text: 'T' }]), NOW)).toBe(
      'Chronik-Eintrag „T“'
    );
    expect(futureStamp(realm([], [], { x: later }), NOW)).toBe('Lösch-Vermerk');
  });
});

describe('canonical', () => {
  it('ist unabhängig von der Reihenfolge der Felder', () => {
    expect(canonical({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: 3 } })).toBe(
      canonical({ a: { c: 3, d: [1, { x: 1, y: 2 }] }, b: 1 })
    );
    expect(canonical([2, 1])).not.toBe(canonical([1, 2]));
  });
});

describe('Name des Reichs', () => {
  const named = (name: string, at: number): Realm => ({ ...realm([]), meta: { name, at } });

  it('der zuletzt gesetzte Name gewinnt, in beiden Richtungen', () => {
    expect(both(named('Arbeit', ago(2)), named('Job', ago(1))).meta).toEqual({
      name: 'Job',
      at: ago(1),
    });
  });

  it('ein Gerät ohne gesetzten Namen übernimmt den des anderen', () => {
    expect(both(realm([]), named('Arbeit', ago(1))).meta?.name).toBe('Arbeit');
    expect(merge(realm([]), realm([])).meta).toBeUndefined();
  });

  it('bei gleicher Zeit entscheiden alle Geräte gleich', () => {
    expect(both(named('A', ago(1)), named('B', ago(1))).meta?.name).toBe('B');
  });

  it('ein Name aus der Zukunft fällt auf', () => {
    expect(futureStamp(named('Arbeit', NOW + DAY_MS), NOW)).toBe('Name des Reichs');
  });
});
