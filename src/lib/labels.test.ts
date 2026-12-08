import { describe, expect, it } from 'vitest';

import type { LabelBox } from './labels';
import { NAME_MAX, labelPriority, labelScale, nameMax, placeLabels, shortName } from './labels';

const box = (id: string, x: number, y: number, prio = 0, w = 60, h = 15): LabelBox => ({
  id,
  x,
  y,
  w,
  h,
  prio,
});

describe('shortName', () => {
  it('lässt kurze Namen unverändert', () => {
    expect(shortName('Wetterstation')).toBe('Wetterstation');
  });

  it('kürzt an einer Wortgrenze', () => {
    expect(shortName('Reich der Projekte')).toBe('Reich der…');
  });

  it('kürzt hart, wenn die Wortgrenze zu früh käme', () => {
    expect(shortName('Ab Photovoltaikanlage')).toBe('Ab Photovolta…');
  });

  it('wird nie länger als die Höchstlänge', () => {
    for (const n of ['Reich der Projekte', 'Einwirklichsehrlangername', 'a b c d e f g h i j k']) {
      expect(shortName(n).length).toBeLessThanOrEqual(NAME_MAX);
    }
  });
});

describe('labelScale', () => {
  it('vergrößert auf kleinen Bildschirmen, verkleinert nie unter die gezeichnete Größe', () => {
    expect(labelScale(2.4, 1)).toBeCloseTo(2.4);
    expect(labelScale(0.5, 1)).toBe(1);
  });

  it('hält die Größe auf dem Bildschirm beim Zoomen gleich', () => {
    expect(labelScale(2.4, 4)).toBeCloseTo(0.6);
  });
});

describe('placeLabels', () => {
  it('zeigt alle Schilder, die sich nicht überdecken', () => {
    const shown = placeLabels([box('a', 0, 0), box('b', 100, 0), box('c', 0, 40)], 1);
    expect([...shown].sort()).toEqual(['a', 'b', 'c']);
  });

  it('bei Überdeckung gewinnt das wichtigere Schild', () => {
    const shown = placeLabels([box('klein', 0, 0, 1), box('gross', 10, 5, 5)], 1);
    expect([...shown]).toEqual(['gross']);
  });

  it('größere Schilder überdecken sich eher, Hineinzoomen bringt sie zurück', () => {
    const labels = [box('a', 0, 0), box('b', 80, 0)];
    expect(placeLabels(labels, 2).size).toBe(1);
    // Hineinzoomen: Abstand in Einheiten gleich, Schilder kleiner.
    expect(placeLabels(labels, 0.5).size).toBe(2);
  });

  it('Schilder außerhalb des Ausschnitts nehmen keinen Platz weg', () => {
    const view = { x: 50, y: -10, w: 200, h: 100 };
    const shown = placeLabels([box('draussen', -100, 0, 9), box('drinnen', 100, 0)], 1, view);
    expect([...shown]).toEqual(['drinnen']);
  });

  it('Reihenfolge: ausgewählt vor Unruhe vor Stufe vor Fortschritt', () => {
    const p = (o: Partial<Parameters<typeof labelPriority>[0]>) =>
      labelPriority({ selected: false, stale: false, level: 0, progress: 0, ...o });
    expect(p({ selected: true })).toBeGreaterThan(p({ stale: true, level: 6, progress: 100 }));
    expect(p({ stale: true })).toBeGreaterThan(p({ level: 6, progress: 100 }));
    expect(p({ level: 2 })).toBeGreaterThan(p({ level: 1, progress: 100 }));
  });
});

describe('nameMax', () => {
  it('kürzt hineingezoomt gar nicht mehr', () => {
    const name = 'Reich der Projekte mit sehr langem Namen';
    expect(shortName(name, nameMax(1))).toBe('Reich der…');
    expect(shortName(name, nameMax(1.5))).toBe(name);
  });
});
