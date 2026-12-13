import { describe, expect, it } from 'vitest';

import { HEXES, MAP_BOUNDS, hexDist, hexKey } from './hex';
import { project } from './test-utils';
import type { WorldCity } from './world';
import {
  cityFromHash,
  cityHref,
  hashFor,
  isWorld,
  islandSilhouette,
  islandStats,
  islandTurn,
  layoutIslands,
  owners,
  rotateHex,
  routeCities,
  routeLabel,
  routeMid,
  routePath,
  routeSign,
  routeSignLines,
  seaCities,
  seaRoutes,
  seawaysOf,
  wrapWords,
} from './world';

const city = (realm: string, id: string, name: string, repo?: string): WorldCity => ({
  realm,
  slug: realm,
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

describe('Seewege als Links', () => {
  it('jede Stadt hat eine Adresse, und der Anker nennt sie wieder', () => {
    const href = cityHref('arbeit', 'p 1/ä');
    expect(href).toBe('?reich=arbeit#stadt=p%201%2F%C3%A4');
    expect(cityFromHash(href.slice(href.indexOf('#')))).toBe('p 1/ä');
    expect(cityFromHash('')).toBeNull();
    expect(cityFromHash('#stadt=')).toBeNull();
    expect(cityFromHash('#stadt=%E0')).toBeNull();
    expect(cityFromHash('#abgleich=xyz')).toBeNull();
  });

  it('der Anker folgt der Auswahl, fremde Anker bleiben stehen', () => {
    expect(hashFor('', 'a')).toBe('#stadt=a');
    expect(hashFor('#stadt=a', 'a')).toBeNull();
    expect(hashFor('#stadt=a', 'b')).toBe('#stadt=b');
    expect(hashFor('#stadt=a', null)).toBe('');
    expect(hashFor('', null)).toBeNull();
    expect(hashFor('#', null)).toBeNull();
    expect(hashFor('#abgleich=xyz', 'a')).toBeNull();
  });

  it('findet dieselbe Stadt in anderen Reichen über Name oder Repo', () => {
    const repo = { kind: 'github' as const, origin: 'https://github.com', owner: 'x', name: 'bot' };
    const islands = [
      { id: '', slug: 'privat', name: 'Privat', projects: [project({ id: 'a', name: 'Website' })] },
      {
        id: 'r2',
        slug: 'arbeit',
        name: 'Arbeit',
        projects: [
          project({ id: 'b', name: ' website ' }),
          project({ id: 'c', name: 'Chatbot', repo }),
          project({ id: 'd', name: 'Anderes' }),
        ],
      },
    ];
    const others = seaCities(islands, '');
    expect(others.map((c) => c.id)).toEqual(['b', 'c', 'd']);
    expect(others[1]).toMatchObject({ slug: 'arbeit', realmName: 'Arbeit', repo: 'x/bot' });

    expect(seawaysOf({ name: 'Website' }, others).map((w) => `${w.id}:${w.via}`)).toEqual([
      'b:name',
    ]);
    expect(seawaysOf({ name: 'Bot', repo }, others).map((w) => `${w.id}:${w.via}`)).toEqual([
      'c:repo',
    ]);
    expect(seawaysOf({ name: 'Allein' }, others)).toEqual([]);
    // Das eigene Reich zählt nicht.
    expect(seaCities(islands, 'r2').map((c) => c.id)).toEqual(['a']);
  });
});

describe('Name am Seeweg', () => {
  it('steht auf der Kurve, und lange Namen werden gekürzt', () => {
    const r = { a: city('x', 'a', 'A'), b: { ...city('y', 'b', 'A'), x: 100 }, label: 'A' };
    // Gerade von (0,0) nach (100,0): Die Kurve biegt sich nach unten, die Mitte liegt bei y = 9.
    expect(routeMid(r)).toEqual([50, 9]);
    expect(routePath(r)).toBe('M0 0Q50 18 100 0');
    expect(routeLabel('Website')).toBe('Website');
    const long = routeLabel('Ein sehr langer Name für eine Stadt im Reich');
    expect(long).toBe('Ein sehr langer Name für…');
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('Städte am Seeweg', () => {
  it('nennt eine Stadt, wenn beide gleich heißen, sonst beide', () => {
    const same = { a: city('x', 'a', 'Website'), b: city('y', 'b', 'website '), label: 'Website' };
    expect(routeCities(same)).toEqual(['Website']);
    expect(routeSign(same)).toBe('Website');
    const diff = {
      a: city('x', 'a', 'Reich der Projekte'),
      b: city('y', 'b', 'RdP'),
      label: 'rdp',
    };
    expect(routeCities(diff)).toEqual(['Reich der Projekte', 'RdP']);
    expect(routeSign(diff)).toBe('Reich der Proje… ↔ RdP');
  });
});

describe('Großes Schild beim Halten', () => {
  it('kürzt nicht, sondern bricht um', () => {
    const r = (a: string, b: string) => ({ a: city('x', 'a', a), b: city('y', 'b', b), label: a });
    expect(routeSignLines(r('Bot', 'Chatbot'))).toEqual(['Bot ↔ Chatbot']);
    expect(routeSignLines(r('Reich der Projekte', 'Projektkarte für Zuhause'))).toEqual([
      'Reich der Projekte',
      '↔ Projektkarte für',
      'Zuhause',
    ]);
    expect(
      routeSignLines(
        r('Ein sehr langer Name für eine Stadt', 'ein sehr langer name für eine stadt')
      )
    ).toEqual(['Ein sehr langer Name für', 'eine Stadt']);
    expect(wrapWords('Donaudampfschifffahrtsgesellschaft', 10)).toEqual(['Donaudamp…']);
  });
});
