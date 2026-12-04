import { describe, expect, it } from 'vitest';

import type { RemoteMilestone } from './repo';
import { mergeMilestones, unlinkMilestones } from './sync';
import type { Milestone } from './types';

const rm = (remote: number, t: string, done = false, extra: Partial<RemoteMilestone> = {}) => ({
  remote,
  t,
  done,
  doneAt: done ? 1000 + remote : null,
  openIssues: 0,
  ...extra,
});
let n = 0;
const ids = () => `new${++n}`;

describe('mergeMilestones', () => {
  it('übernimmt alle Meilensteine eines frisch verknüpften Repos', () => {
    const r = mergeMilestones(
      [],
      [rm(1, 'A', true), rm(2, 'B', false, { due: 5, openIssues: 3 })],
      ids
    );
    expect(r.added).toBe(2);
    expect(r.ms.map((m) => [m.t, m.done, m.remote])).toEqual([
      ['A', true, 1],
      ['B', false, 2],
    ]);
    expect(r.ms[1]).toMatchObject({ due: 5, openIssues: 3 });
  });

  it('übernimmt eigene Meilensteine mit gleichem Titel, statt sie zu verdoppeln', () => {
    const local: Milestone[] = [
      { id: 'a', t: 'Beta ', done: false },
      { id: 'b', t: 'Nur hier', done: true, doneAt: 7 },
    ];
    const r = mergeMilestones(local, [rm(9, 'beta', true)], ids);
    expect(r.added).toBe(0);
    expect(r.ms).toEqual([
      { id: 'a', t: 'beta', done: true, doneAt: 1009, remote: 9 },
      { id: 'b', t: 'Nur hier', done: true, doneAt: 7 },
    ]);
    expect(r.reached.map((m) => m.id)).toEqual(['a']);
  });

  it('meldet neu geschlossene, übernimmt Wiedereröffnung und Umbenennung', () => {
    const local: Milestone[] = [
      { id: 'a', t: 'A', done: false, remote: 1 },
      { id: 'b', t: 'B', done: true, doneAt: 5, remote: 2 },
    ];
    const r = mergeMilestones(local, [rm(1, 'A neu', true), rm(2, 'B', false)], ids);
    expect(r.reached.map((m) => m.t)).toEqual(['A neu']);
    expect(r.ms.map((m) => [m.id, m.t, m.done, m.doneAt])).toEqual([
      ['a', 'A neu', true, 1001],
      ['b', 'B', false, null],
    ]);
  });

  it('entfernt im Repo gelöschte, behält eigene und hängt neue hinten an', () => {
    const local: Milestone[] = [
      { id: 'x', t: 'Weg', done: false, remote: 1 },
      { id: 'own', t: 'Eigen', done: false },
      { id: 'k', t: 'Bleibt', done: false, remote: 2 },
    ];
    const r = mergeMilestones(local, [rm(2, 'Bleibt'), rm(3, 'Neu')], ids);
    expect(r).toMatchObject({ added: 1, removed: 1 });
    expect(r.ms.map((m) => m.t)).toEqual(['Eigen', 'Bleibt', 'Neu']);
  });

  it('lässt einen Repo-Meilenstein nie doppelt erscheinen', () => {
    const local: Milestone[] = [
      { id: 'a', t: 'A', done: false, remote: 1 },
      { id: 'b', t: 'A', done: false, remote: 1 },
      { id: 'c', t: 'A', done: false },
    ];
    const r = mergeMilestones(local, [rm(1, 'A')], ids);
    // c bleibt als eigener, weil Nr. 1 schon verknüpft ist.
    expect(r.ms.map((m) => [m.id, m.remote])).toEqual([
      ['a', 1],
      ['c', undefined],
    ]);
  });
});

describe('unlinkMilestones', () => {
  it('macht verknüpfte Meilensteine wieder zu eigenen', () => {
    expect(
      unlinkMilestones([
        { id: 'a', t: 'A', done: true, doneAt: 3, remote: 1, due: 4, openIssues: 2 },
      ])
    ).toEqual([{ id: 'a', t: 'A', done: true, doneAt: 3 }]);
  });
});
