/** Hex-Geometrie (axiale Koordinaten, Spitze oben) und Gelände der Karte. */
import type { CategoryKey } from './types';
import { CATEGORY_KEYS } from './game';

export const HEX_SIZE = 30;
export const MAP_RADIUS = 7;
const SQ = Math.sqrt(3);

export type Terrain = 'sea' | 'coast' | 'plain' | 'forest' | 'hill';
export interface Hex {
  q: number;
  r: number;
  t: Terrain;
}
export interface Coord {
  q: number;
  r: number;
}

export const hexDist = (a: Coord, b: Coord) =>
  (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;

export const toPixel = (q: number, r: number): [number, number] => [
  HEX_SIZE * SQ * (q + r / 2),
  HEX_SIZE * 1.5 * r,
];

/** Deterministisches Rauschen, damit die Karte bei jedem Laden gleich aussieht. */
export const hash = (q: number, r: number) => {
  const x = Math.sin(q * 127.1 + r * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export const HEXES: Hex[] = (() => {
  const out: Hex[] = [];
  const R = MAP_RADIUS;
  for (let q = -R; q <= R; q++) {
    for (let r = -R; r <= R; r++) {
      const d = hexDist({ q, r }, { q: 0, r: 0 });
      if (d > R) continue;
      const n = hash(q, r);
      let t: Terrain;
      if (d === R || (d === R - 1 && n < 0.45)) t = 'sea';
      else if (d >= R - 1) t = 'coast';
      else if (n < 0.13) t = 'hill';
      else if (n < 0.42) t = 'forest';
      else t = 'plain';
      out.push({ q, r, t });
    }
  }
  return out;
})();

export const corners = (cx: number, cy: number, s = HEX_SIZE): [number, number][] => {
  const p: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    p.push([cx + s * Math.cos(a), cy + s * Math.sin(a)]);
  }
  return p;
};

export const points = (c: [number, number][]) => c.map((p) => p.join(',')).join(' ');

/** Nachbarn in der Reihenfolge der Kanten von `corners` (Kante i liegt zwischen Ecke i und i+1). */
export const DIRS: [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];

export const hexKey = (q: number, r: number) => `${q},${r}`;

function anchor(cat: CategoryKey): [number, number] {
  const i = CATEGORY_KEYS.indexOf(cat);
  const a = (i * 2 * Math.PI) / 5 - Math.PI / 2;
  const d = 3.3 * HEX_SIZE * SQ;
  return [Math.cos(a) * d, Math.sin(a) * d];
}

/** Freies Landfeld nahe der Provinz der Kategorie, mit Abstand zu anderen Städten. */
export function placeCity(cat: CategoryKey, taken: Coord[]): Coord {
  let best: Hex | null = null;
  let bestScore = Infinity;
  const [ax, ay] = anchor(cat);
  for (const h of HEXES) {
    if (h.t === 'sea' || h.t === 'coast') continue;
    if (taken.some((t) => hexDist(h, t) < 2)) continue;
    const [x, y] = toPixel(h.q, h.r);
    const s = Math.hypot(x - ax, y - ay) + hash(h.r, h.q) * 8;
    if (s < bestScore) {
      bestScore = s;
      best = h;
    }
  }
  return best ? { q: best.q, r: best.r } : { q: 0, r: 0 };
}

/** Ausdehnung der ganzen Karte in SVG-Einheiten. */
export const MAP_BOUNDS = (() => {
  const xs = HEXES.map((h) => toPixel(h.q, h.r)[0]);
  const ys = HEXES.map((h) => toPixel(h.q, h.r)[1]);
  const x = Math.min(...xs) - HEX_SIZE;
  const y = Math.min(...ys) - HEX_SIZE;
  const w = Math.max(...xs) - x + HEX_SIZE;
  const h = Math.max(...ys) - y + HEX_SIZE + 6;
  return { x, y, w, h };
})();

export const MAP_VIEWBOX = `${MAP_BOUNDS.x} ${MAP_BOUNDS.y} ${MAP_BOUNDS.w} ${MAP_BOUNDS.h}`;
