import { describe, expect, it } from 'vitest';

import { HEXES, MAP_BOUNDS, hexDist, hexKey } from './hex';
import { project } from './test-utils';
import type { WorldCity } from './world';
import {
  isWorld,
  islandSilhouette,
  islandStats,
  islandTurn,
  layoutIslands,
  owners,
  rotateHex,
  seaRoutes,
} from './world';

const city = (realm: string, id: string, name: string, repo?: string): WorldCity => ({
  realm,
  realmName: realm,
  id,
  name,
  x: 0,
  y: 0,
  repo,
});

describe('Inselkarte', () => {
  it('erkennt die Adresse', () => {
    expect(isWorld('?ansicht=inseln')).toBe(true);
    expect(isWorld('?reich=arbeit')).toBe(false);
  });

  it('Drehen bildet die Karte auf sich ab und erhält Abstände', () => {
    const keys = new Set(HEXES.map((h) => hexKey(h.q, h.r)));
    for (let k = 0; k < 6; k++) {
      for (const h of HEXES) {
        const r = rotateHex(h.q, h.r, k);
        expect(keys.has(hexKey(r.q, r.r))).toBe(true);
        expect(hexDist(r, { q: 0, r: 0 })).toBe(hexDist(h, { q: 0, r: 0 }));
      }
    }
    expect(rotateHex(1, 0, 6)).toEqual({ q: 1, r: 0 });
  });

  it('jedes Reich behält seine Drehung', () => {
    expect(islandTurn('rabc')).toBe(islandTurn('rabc'));
    expect(islandTurn('rabc')).toBeGreaterThanOrEqual(0);
    expect(islandTurn('rabc')).toBeLessThan(6);
  });

  it('Inseln überlappen sich nicht und passen in den Ausschnitt', () => {
    for (const n of [1, 2, 3, 4, 5, 7, 9]) {
      const { centers, width, height } = layoutIslands(n);
      expect(centers).toHaveLength(n);
      for (const [x, y] of centers) {
        expect(x - MAP_BOUNDS.w / 2).toBeGreaterThanOrEqual(0);
        expect(x + MAP_BOUNDS.w / 2).toBeLessThanOrEqual(width);
        expect(y - MAP_BOUNDS.h / 2).toBeGreaterThanOrEqual(0);
        expect(y + MAP_BOUNDS.h / 2).toBeLessThanOrEqual(height);
      }
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          const dx = Math.abs(centers[i][0] - centers[j][0]);
          const dy = Math.abs(centers[i][1] - centers[j][1]);
          expect(dx >= MAP_BOUNDS.w || dy >= MAP_BOUNDS.h).toBe(true);
        }
    }
  });

  it('Seewege verbinden gleichnamige Städte und gleiche Repos über Reiche hinweg', () => {
    const routes = seaRoutes([
      city('privat', 'a', 'Website'),
      city('arbeit', 'b', ' website '),
      city('arbeit', 'c', 'Website'), // zweite im selben Reich: kein Weg innerhalb des Reichs
      city('lernen', 'd', 'Website'),
      city('privat', 'e', 'Bot', 'github.com/x/bot'),
      city('arbeit', 'f', 'Chatbot', 'github.com/x/bot'),
      city('arbeit', 'g', 'Allein'),
    ]);
    expect(routes.map((r) => `${r.a.id}-${r.b.id}:${r.label}`)).toEqual([
      'a-b:Website',
      'b-d:Website',
      'e-f:github.com/x/bot',
    ]);
  });

  it('zählt Städte, Aktive und Unruhe einer Insel', () => {
    const s = islandStats([
      project({ id: 'a', status: 'aktiv' }),
      project({ id: 'b', status: 'idee' }),
      project({ id: 'c', status: 'fertig' }),
    ]);
    expect(s.cities).toBe(2);
    expect(s.active).toBe(1);
    expect(s.wonders).toBe(1);
  });

  it('Ideen besitzen kein Gebiet', () => {
    const own = owners([project({ id: 'i', status: 'idee', q: 0, r: 0 })]);
    expect(own.size).toBe(0);
    expect(owners([project({ id: 'a', status: 'aktiv', q: 0, r: 0 })]).size).toBeGreaterThan(0);
  });
});

describe('islandSilhouette', () => {
  it('ist je Drehung gleich und nach 6 Drehungen wieder dieselbe', () => {
    expect(islandSilhouette(6)).toBe(islandSilhouette(0));
    expect(islandSilhouette(1)).not.toBe(islandSilhouette(0));
    expect(islandSilhouette(0).startsWith('M')).toBe(true);
  });
});
