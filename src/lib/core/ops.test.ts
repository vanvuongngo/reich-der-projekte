import { describe, expect, it } from 'vitest';

import type { Ctx, Draft, Op } from './ops';
import { OpError, apply } from './ops';
import { canonical, mergeRealm } from '../merge';
import type { Realm } from '../types';
import { NOW, ms, project } from '../test-utils';
import { BY_MAX, parseRealm } from '../storage';

function ctx(now = NOW): Ctx {
  let n = 0;
  return { now, newId: (prefix) => `${prefix}${++n}` };
}

const draft = (d: Partial<Draft> = {}): Draft => ({
  projects: [],
  chronicle: [],
  deleted: {},
  ...d,
});

const realm = (d: Draft): Realm => ({ version: 1, ...structuredClone(d) });

function fails(d: Draft, op: Op): string {
  try {
    apply(d, op, ctx());
  } catch (e) {
    if (e instanceof OpError) return e.code;
    throw e;
  }
  throw new Error('kein Fehler');
}

describe('apply', () => {
  it('gründet eine Stadt mit Meilensteinen, Platz und Chronik', () => {
    const d = draft();
    const out = apply(
      d,
      {
        type: 'createCity',
        name: '  Hafen  ',
        cat: 'code',
        status: 'aktiv',
        milestones: ['Plan', ' ', 'Bau'],
        note: ' Notiz ',
      },
      ctx()
    );
    expect(out).toMatchObject({ changed: true, id: 'p1', toast: 'Stadt gegründet' });
    expect(out.log).toEqual(['Hafen wurde gegründet']);
    const p = d.projects[0];
    expect(p).toMatchObject({ name: 'Hafen', note: 'Notiz', created: NOW, last: NOW });
    expect(p.ms.map((m) => m.t)).toEqual(['Plan', 'Bau']);
    expect(p.q).not.toBeUndefined();
    expect(d.chronicle[0]).toMatchObject({ ts: NOW, text: 'Hafen wurde gegründet', cat: 'code' });
  });

  it('lehnt leere Namen ab', () => {
    expect(fails(draft(), { type: 'createCity', name: ' ', cat: 'code', status: 'idee' })).toBe(
      'INVALID'
    );
  });

  it('meldet unbekannte Städte und Meilensteine', () => {
    const d = draft({ projects: [project({ ms: ms(1, 0) })] });
    expect(fails(d, { type: 'setStatus', id: 'nix', status: 'fertig' })).toBe('NOT_FOUND');
    expect(fails(d, { type: 'setMilestoneDone', id: 'p1', msId: 'nix', done: true })).toBe(
      'NOT_FOUND'
    );
  });

  it('ohne Änderung bleibt alles, wie es ist', () => {
    const d = draft({ projects: [project()] });
    const before = canonical(d);
    expect(apply(d, { type: 'setStatus', id: 'p1', status: 'aktiv' }, ctx()).changed).toBe(false);
    expect(apply(d, { type: 'addMilestone', id: 'p1', text: '  ' }, ctx()).changed).toBe(false);
    expect(apply(d, { type: 'updateCity', id: 'p1', patch: {} }, ctx()).changed).toBe(false);
    expect(canonical(d)).toBe(before);
  });

  it('abhaken stempelt den Meilenstein und meldet den Erfolg', () => {
    const d = draft({ projects: [project({ ms: ms(10, 0) })] });
    const out = apply(d, { type: 'setMilestoneDone', id: 'p1', msId: 'm0', done: true }, ctx());
    expect(d.projects[0].ms[0]).toMatchObject({ done: true, doneAt: NOW, at: NOW });
    expect(out.toast).toBe('Meilenstein erreicht');
    expect(out.log).toEqual(['Testprojekt: „Schritt 1“ erreicht']);
  });

  it('verknüpfte Meilensteine sind nur lesbar', () => {
    const d = draft({
      projects: [project({ ms: [{ id: 'a', t: 'A', done: false, remote: 1 }] })],
    });
    expect(fails(d, { type: 'setMilestoneDone', id: 'p1', msId: 'a', done: true })).toBe(
      'REMOTE_MILESTONE'
    );
    expect(fails(d, { type: 'removeMilestone', id: 'p1', msId: 'a' })).toBe('REMOTE_MILESTONE');
    expect(fails(d, { type: 'renameMilestone', id: 'p1', msId: 'a', text: 'B' })).toBe(
      'REMOTE_MILESTONE'
    );
  });

  it('umbenennen setzt Text und Zeitstempel, ohne Chronik', () => {
    const d = draft({ projects: [project({ ms: ms(2, 1) })] });
    const out = apply(
      d,
      { type: 'renameMilestone', id: 'p1', msId: 'm0', text: '  Fundament  ' },
      ctx()
    );
    expect(out.changed).toBe(true);
    expect(out.log).toEqual([]);
    expect(d.projects[0].ms[0]).toMatchObject({ t: 'Fundament', done: true, at: NOW });
    expect(d.projects[0].ms[1].t).toBe('Schritt 2');
    // Gleicher Text: keine Änderung. Leer: Fehler. Zu lang: gekürzt wie beim Speichern.
    expect(
      apply(d, { type: 'renameMilestone', id: 'p1', msId: 'm0', text: 'Fundament' }, ctx()).changed
    ).toBe(false);
    expect(fails(d, { type: 'renameMilestone', id: 'p1', msId: 'm0', text: ' ' })).toBe('INVALID');
    expect(fails(d, { type: 'renameMilestone', id: 'p1', msId: 'nix', text: 'x' })).toBe(
      'NOT_FOUND'
    );
    apply(d, { type: 'renameMilestone', id: 'p1', msId: 'm1', text: 'x'.repeat(300) }, ctx());
    expect(d.projects[0].ms[1].t).toHaveLength(120);
  });

  it('Fortschritt von Hand nur ohne Meilensteine und zwischen 0 und 100', () => {
    expect(
      fails(draft({ projects: [project({ ms: ms(1, 0) })] }), {
        type: 'setProgress',
        id: 'p1',
        value: 50,
      })
    ).toBe('HAS_MILESTONES');
    const d = draft({ projects: [project()] });
    expect(fails(d, { type: 'setProgress', id: 'p1', value: 120 })).toBe('INVALID');
    apply(d, { type: 'setProgress', id: 'p1', value: 40 }, ctx());
    expect(d.projects[0].progress).toBe(40);
  });

  it('Straßen: kein Kreis, nicht zu sich selbst', () => {
    const d = draft({
      projects: [project({ id: 'a', name: 'A' }), project({ id: 'b', name: 'B', needs: ['a'] })],
    });
    expect(fails(d, { type: 'addRoad', id: 'a', needId: 'b' })).toBe('CYCLE');
    expect(fails(d, { type: 'addRoad', id: 'a', needId: 'a' })).toBe('CYCLE');
    expect(apply(d, { type: 'addRoad', id: 'b', needId: 'a' }, ctx()).changed).toBe(false);
  });

  it('Aufgeben vermerkt die Stadt als gelöscht', () => {
    const d = draft({ projects: [project()] });
    const out = apply(d, { type: 'deleteCity', id: 'p1' }, ctx());
    expect(d.projects).toEqual([]);
    expect(d.deleted).toEqual({ p1: NOW });
    expect(out.log).toEqual(['Testprojekt wurde aufgegeben']);
  });

  it('kennzeichnet Chronik-Einträge mit „by“, das Feld übersteht Speichern und Abgleich', () => {
    const d = draft({ projects: [project()] });
    apply(d, { type: 'setStatus', id: 'p1', status: 'fertig' }, { ...ctx(), by: 'claude-code' });
    expect(d.chronicle[0]).toMatchObject({ by: 'claude-code' });
    const stored = parseRealm(JSON.stringify(realm(d)));
    expect(stored.chronicle[0].by).toBe('claude-code');
    expect(mergeRealm(stored, realm(draft())).chronicle[0].by).toBe('claude-code');
    // Ohne „by“ bleibt das Feld weg, zu lange Namen werden gekürzt.
    apply(d, { type: 'setStatus', id: 'p1', status: 'aktiv' }, ctx());
    expect(d.chronicle[0]).not.toHaveProperty('by', expect.anything());
    const long = { ...realm(d), chronicle: [{ ...d.chronicle[0], by: 'x'.repeat(99) }] };
    expect(parseRealm(JSON.stringify(long)).chronicle[0].by).toHaveLength(BY_MAX);
  });
});

describe('apply und der Abgleich zwischen Geräten', () => {
  const start = () =>
    draft({ projects: [project({ ms: ms(3, 0) }), project({ id: 'p2', name: 'Zweite' })] });

  const ops: Op[] = [
    { type: 'createCity', name: 'Neu', cat: 'lernen', status: 'idee', milestones: ['x'] },
    { type: 'updateCity', id: 'p1', patch: { name: 'Umbenannt', note: 'n' } },
    { type: 'setStatus', id: 'p1', status: 'fertig' },
    { type: 'addMilestone', id: 'p1', text: 'Noch einer' },
    { type: 'setMilestoneDone', id: 'p1', msId: 'm1', done: true },
    { type: 'removeMilestone', id: 'p1', msId: 'm2' },
    { type: 'renameMilestone', id: 'p1', msId: 'm0', text: 'Neuer Text' },
    { type: 'setProgress', id: 'p2', value: 70 },
    { type: 'addRoad', id: 'p2', needId: 'p1' },
    { type: 'setSeaTopic', id: 'p1', topic: 'Thema' },
    { type: 'deleteCity', id: 'p2' },
  ];

  it.each(ops)('$type geht beim Zusammenführen mit dem alten Stand nicht verloren', (op) => {
    const before = start();
    const after = start();
    apply(after, op, ctx(NOW + 1000));
    const merged = mergeRealm(realm(before), realm(after), NOW + 1000);
    // mergeRealm ordnet und vergibt Plätze; derselbe Schritt auf dem neuen Stand allein:
    const expected = mergeRealm(realm(after), realm(after), NOW + 1000);
    expect(canonical(merged.projects)).toBe(canonical(expected.projects));
  });

  it('Änderungen auf zwei Geräten landen beide im Ergebnis', () => {
    const a = start();
    const b = start();
    apply(a, { type: 'setMilestoneDone', id: 'p1', msId: 'm0', done: true }, ctx(NOW + 1000));
    apply(b, { type: 'setStatus', id: 'p2', status: 'pausiert' }, ctx(NOW + 2000));
    const merged = mergeRealm(realm(a), realm(b), NOW + 3000);
    expect(merged.projects.find((p) => p.id === 'p1')!.ms[0].done).toBe(true);
    expect(merged.projects.find((p) => p.id === 'p2')!.status).toBe('pausiert');
  });
});
