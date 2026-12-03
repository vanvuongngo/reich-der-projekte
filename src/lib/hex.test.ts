import { describe, expect, it } from 'vitest';

import { CATEGORY_KEYS } from './game';
import { DIRS, HEXES, MAP_RADIUS, hexDist, hexKey, placeCity, toPixel } from './hex';

describe('hexDist', () => {
  it('misst die Distanz in Feldern', () => {
    expect(hexDist({ q: 0, r: 0 }, { q: 0, r: 0 })).toBe(0);
    expect(hexDist({ q: 0, r: 0 }, { q: 2, r: -1 })).toBe(2);
    expect(hexDist({ q: -3, r: 1 }, { q: 2, r: -1 })).toBe(5);
  });

  it('alle sechs Nachbarn sind genau 1 entfernt', () => {
    for (const [q, r] of DIRS) expect(hexDist({ q: 0, r: 0 }, { q, r })).toBe(1);
  });
});

describe('toPixel', () => {
  it('Nachbarn liegen gleich weit vom Mittelpunkt entfernt', () => {
    const d = DIRS.map(([q, r]) => Math.hypot(...toPixel(q, r)));
    for (const x of d) expect(x).toBeCloseTo(d[0], 6);
  });
});

describe('HEXES', () => {
  it(`ist eine sechseckige Karte mit Radius ${MAP_RADIUS}`, () => {
    // 1 + 3·R·(R+1) Felder
    expect(HEXES).toHaveLength(1 + 3 * MAP_RADIUS * (MAP_RADIUS + 1));
    expect(new Set(HEXES.map((h) => hexKey(h.q, h.r))).size).toBe(HEXES.length);
  });

  it('der äußere Ring ist Meer, die Mitte ist Land', () => {
    for (const h of HEXES) {
      const d = hexDist(h, { q: 0, r: 0 });
      if (d === MAP_RADIUS) expect(h.t).toBe('sea');
      if (d < MAP_RADIUS - 1) expect(['plain', 'forest', 'hill']).toContain(h.t);
    }
  });
});

describe('placeCity', () => {
  const land = new Set(
    HEXES.filter((h) => h.t !== 'sea' && h.t !== 'coast').map((h) => hexKey(h.q, h.r))
  );

  it('setzt Städte nur auf Land, nicht an die Küste', () => {
    for (const cat of CATEGORY_KEYS) {
      const pos = placeCity(cat, []);
      expect(land.has(hexKey(pos.q, pos.r))).toBe(true);
    }
  });

  it('jede Kategorie hat ihre eigene Provinz', () => {
    const spots = CATEGORY_KEYS.map((c) => placeCity(c, []));
    for (let i = 0; i < spots.length; i++)
      for (let j = i + 1; j < spots.length; j++)
        expect(hexDist(spots[i], spots[j])).toBeGreaterThanOrEqual(3);
  });

  it('hält mindestens ein Feld Abstand zu anderen Städten', () => {
    const taken: { q: number; r: number }[] = [];
    for (let i = 0; i < 20; i++) {
      const pos = placeCity(CATEGORY_KEYS[i % CATEGORY_KEYS.length], taken);
      for (const t of taken) expect(hexDist(pos, t)).toBeGreaterThanOrEqual(2);
      taken.push(pos);
    }
  });

  it('bleibt in der Nähe der eigenen Provinz', () => {
    const first = placeCity('lernen', []);
    const second = placeCity('lernen', [first]);
    expect(hexDist(first, second)).toBeLessThanOrEqual(3);
  });
});
