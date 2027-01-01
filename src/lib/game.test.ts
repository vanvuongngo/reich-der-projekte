import { describe, expect, it } from 'vitest';

import {
  MAX_FRONTS,
  STALE_DAYS,
  advisors,
  daysAgo,
  isStale,
  isoWeek,
  isoWeekYear,
  level,
  milestonesBetween,
  progress,
  territory,
} from './game';
import { NOW, ago, ms, project } from './test-utils';

describe('progress', () => {
  it('rechnet erledigte Meilensteine in Prozent um', () => {
    expect(progress(project({ ms: ms(4, 1) }))).toBe(25);
    expect(progress(project({ ms: ms(3, 2) }))).toBe(67);
  });

  it('nutzt den manuellen Fortschritt nur ohne Meilensteine', () => {
    expect(progress(project({ progress: 40 }))).toBe(40);
    expect(progress(project({ progress: 40, ms: ms(2, 0) }))).toBe(0);
    expect(progress(project())).toBe(0);
  });

  it('ist bei fertigen Projekten immer 100', () => {
    expect(progress(project({ status: 'fertig', ms: ms(4, 0) }))).toBe(100);
  });
});

describe('level', () => {
  it('Ideen sind Späherposten, fertige Projekte Weltwunder', () => {
    expect(level(project({ status: 'idee', ms: ms(2, 2) }))).toBe(0);
    expect(level(project({ status: 'fertig' }))).toBe(6);
  });

  it('steigt alle 20 % um eine Stufe, maximal bis Metropole', () => {
    const at = (p: number) => level(project({ progress: p }));
    expect([0, 19, 20, 39, 40, 60, 80, 99, 100].map(at)).toEqual([1, 1, 2, 2, 3, 4, 5, 5, 5]);
  });

  it('gilt auch für pausierte Projekte', () => {
    expect(level(project({ status: 'pausiert', progress: 45 }))).toBe(3);
  });
});

describe('territory', () => {
  it('wächst mit der Stufe', () => {
    expect(territory(project({ status: 'idee' }))).toBe(0);
    expect(territory(project({ progress: 0 }))).toBe(1); // Lager
    expect(territory(project({ progress: 20 }))).toBe(1); // Dorf
    expect(territory(project({ progress: 40 }))).toBe(2); // Stadt
    expect(territory(project({ status: 'fertig' }))).toBe(2);
  });
});

describe('daysAgo / isStale', () => {
  it('zählt volle Tage', () => {
    expect(daysAgo(ago(3), NOW)).toBe(3);
    expect(daysAgo(NOW - 1000, NOW)).toBe(0);
  });

  it(`raucht erst nach mehr als ${STALE_DAYS} Tagen ohne Fortschritt`, () => {
    expect(isStale(project({ last: ago(STALE_DAYS) }), NOW)).toBe(false);
    expect(isStale(project({ last: ago(STALE_DAYS + 1) }), NOW)).toBe(true);
  });

  it('nur aktive Projekte können rauchen', () => {
    for (const status of ['idee', 'pausiert', 'fertig'] as const) {
      expect(isStale(project({ status, last: ago(100) }), NOW)).toBe(false);
    }
  });
});

describe('isoWeek', () => {
  it.each([
    ['2026-01-01', 1], // Donnerstag → KW 1
    ['2026-12-01', 49],
    ['2026-12-31', 53], // 2026 hat 53 Wochen
    ['2027-01-01', 53], // Freitag gehört noch zur KW 53
    ['2027-01-04', 1],
    ['2024-12-30', 1], // Montag gehört schon zur KW 1 von 2025
  ])('%s ist KW %i', (date, week) => {
    expect(isoWeek(new Date(`${date}T12:00:00`))).toBe(week);
  });
});

describe('isoWeekYear', () => {
  it.each([
    ['2026-12-31', 2026],
    ['2027-01-01', 2026], // KW 53 gehört noch zu 2026
    ['2027-01-03', 2026],
    ['2027-01-04', 2027],
    ['2024-12-30', 2025], // KW 1 gehört schon zu 2025
  ])('die Woche von %s gehört zu %i', (date, year) => {
    expect(isoWeekYear(new Date(`${date}T12:00:00`))).toBe(year);
  });
});

describe('milestonesBetween', () => {
  it('zählt nur erledigte Meilensteine im Zeitraum (Start inklusive, Ende exklusive)', () => {
    const p = project({
      ms: [
        { id: 'a', t: 'a', done: true, doneAt: ago(2) },
        { id: 'b', t: 'b', done: true, doneAt: ago(10) },
        { id: 'c', t: 'c', done: false, doneAt: ago(1) },
        { id: 'd', t: 'd', done: true, doneAt: null },
        { id: 'e', t: 'e', done: true, doneAt: ago(7) },
      ],
    });
    expect(milestonesBetween([p], ago(7), NOW)).toBe(2); // a und e
    expect(milestonesBetween([p], ago(14), ago(7))).toBe(1); // b
  });
});

describe('advisors', () => {
  const byKey = (projects: Parameters<typeof advisors>[0]) =>
    Object.fromEntries(advisors(projects, NOW).map((a) => [a.key, a]));

  it('ohne Projekte spricht nur die Kanzlerin', () => {
    const out = advisors([], NOW);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: 'fokus', mood: 'muted' });
  });

  it(`warnt bei mehr als ${MAX_FRONTS} Fronten und schlägt die schwächste zum Pausieren vor`, () => {
    const ps = [
      project({ id: 'a', name: 'A', progress: 50 }),
      project({ id: 'b', name: 'B', progress: 10 }),
      project({ id: 'c', name: 'C', progress: 30 }),
      project({ id: 'd', name: 'D', progress: 70 }),
    ];
    expect(byKey(ps).fokus).toMatchObject({ mood: 'bad', link: { id: 'b' } });
  });

  it('bei Gleichstand ist die länger vernachlässigte Stadt die schwächste', () => {
    const ps = ['a', 'b', 'c', 'd'].map((id, i) =>
      project({ id, name: id, progress: 10, last: ago(i === 2 ? 9 : 1) })
    );
    expect(byKey(ps).fokus.link?.id).toBe('c');
  });

  it('warnt, wenn keine Front aktiv ist, und lobt bis zu drei Fronten', () => {
    expect(byKey([project({ status: 'pausiert' })]).fokus.mood).toBe('warn');
    expect(byKey([project(), project({ id: 'b' })]).fokus.mood).toBe('ok');
  });

  it('Momentum nennt die am längsten vernachlässigte Stadt', () => {
    const ps = [
      project({ id: 'a', name: 'A', last: ago(20) }),
      project({ id: 'b', name: 'B', last: ago(30) }),
      project({ id: 'c', name: 'C', last: ago(2) }),
    ];
    const odo = byKey(ps).momentum;
    expect(odo).toMatchObject({ mood: 'bad', link: { id: 'b' } });
    expect(odo.after).toContain('30 Tagen');
    expect(odo.after).toContain('1 weitere Stadt raucht');
  });

  it('nächster Sieg: Projekt mit dem höchsten Fortschritt und offenem Meilenstein', () => {
    const ps = [
      project({ id: 'a', name: 'A', ms: ms(4, 1) }),
      project({ id: 'b', name: 'B', ms: ms(4, 3) }),
      project({ id: 'c', name: 'C', ms: ms(2, 2) }), // alles erledigt, zählt nicht
    ];
    const ilka = byKey(ps).ziel;
    expect(ilka).toMatchObject({ mood: 'gold', link: { id: 'b' } });
    expect(ilka.after).toContain('„Schritt 4“');
  });

  it('Wochenbilanz vergleicht die letzten 7 Tage mit der Woche davor', () => {
    const steigend = byKey([project({ ms: ms(3, 3, 1) })]).bilanz;
    expect(steigend.mood).toBe('ok');
    expect(steigend.before).toContain('3 Meilensteine (davor 0)');

    const leer = byKey([project({ ms: ms(2, 2, 10) })]).bilanz;
    expect(leer.mood).toBe('bad');
    expect(leer.before).toContain('0 Meilensteine (davor 2)');
  });

  it('Ideen-Beraterin erscheint nur, wenn es Ideen gibt', () => {
    expect(byKey([project()]).ideen).toBeUndefined();
    const ps = [project({ id: 'i', status: 'idee' })];
    expect(byKey(ps).ideen).toMatchObject({ mood: 'ok' });
    const voll = [...ps, ...['a', 'b', 'c'].map((id) => project({ id }))];
    expect(byKey(voll).ideen).toMatchObject({ mood: 'warn' });
  });
});
