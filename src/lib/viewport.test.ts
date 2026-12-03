import { describe, expect, it } from 'vitest';

import { MAP_BOUNDS as B } from './hex';
import {
  MAX_ZOOM,
  clampView,
  fullView,
  panBy,
  toMapPoint,
  unitsPerPixel,
  viewBox,
  wheelPixels,
  zoomAt,
} from './viewport';

const box = (v: ReturnType<typeof fullView>) => viewBox(v).split(' ').map(Number);

describe('viewport', () => {
  it('zeigt ohne Zoom die ganze Karte', () => {
    const [x, y, w, h] = box(fullView());
    expect(x).toBeCloseTo(B.x);
    expect(y).toBeCloseTo(B.y);
    expect(w).toBeCloseTo(B.w);
    expect(h).toBeCloseTo(B.h);
  });

  it('ohne Zoom lässt sich nichts verschieben', () => {
    expect(panBy(fullView(), 200, -150, 1)).toEqual(fullView());
  });

  it('Zoom bleibt zwischen 1 und dem Maximum', () => {
    expect(zoomAt(fullView(), 0.2).zoom).toBe(1);
    expect(zoomAt(fullView(), 100).zoom).toBe(MAX_ZOOM);
  });

  it('der Ausschnitt verlässt nie die Karte', () => {
    let v = zoomAt(fullView(), 2);
    v = panBy(v, -100000, -100000, 1);
    const [x, y, w, h] = box(v);
    expect(x + w).toBeCloseTo(B.x + B.w);
    expect(y + h).toBeCloseTo(B.y + B.h);
    v = panBy(v, 100000, 100000, 1);
    expect(box(v)[0]).toBeCloseTo(B.x);
    expect(box(v)[1]).toBeCloseTo(B.y);
  });

  it('die Karte folgt dem Finger: nach rechts ziehen zeigt mehr vom Westen', () => {
    const v = zoomAt(fullView(), 2);
    expect(panBy(v, 50, 0, 1).cx).toBeLessThan(v.cx);
    expect(panBy(v, 0, 50, 1).cy).toBeLessThan(v.cy);
  });

  it('beim Zoomen bleibt der Punkt unter dem Mauszeiger stehen', () => {
    const W = 800;
    const H = 600;
    const v = zoomAt(fullView(), 1.5);
    const before = toMapPoint(v, 600, 150, W, H);
    const after = zoomAt(v, 1.5, ...before);
    const p = toMapPoint(after, 600, 150, W, H);
    expect(p[0]).toBeCloseTo(before[0]);
    expect(p[1]).toBeCloseTo(before[1]);
  });

  it('der Maßstab richtet sich nach der knapperen Richtung', () => {
    const v = fullView();
    const wide = unitsPerPixel(v, 2000, 500); // Höhe ist knapp
    expect(wide).toBeCloseTo(B.h / 500);
    expect(unitsPerPixel(v, 0, 500)).toBe(0);
  });

  it('clampView repariert unsinnige Werte', () => {
    const v = clampView({ cx: 1e9, cy: -1e9, zoom: 0 });
    expect(v).toEqual(fullView());
  });
});

describe('wheelPixels', () => {
  it('rechnet Zeilen und Seiten in Pixel um', () => {
    expect(wheelPixels(3, 0, 500)).toBe(3);
    expect(wheelPixels(3, 1, 500)).toBe(48);
    expect(wheelPixels(1, 2, 500)).toBe(500);
  });
});

describe('seitliches Mausrad', () => {
  it('Rad nach rechts zeigt mehr vom Osten (wie in Karten-Apps)', () => {
    const v = zoomAt(fullView(), 2);
    // so ruft die Karte panBy beim seitlichen Rad auf: -deltaX
    expect(panBy(v, -wheelPixels(40, 0, 800), 0, 1).cx).toBeGreaterThan(v.cx);
    expect(panBy(v, -wheelPixels(-40, 0, 800), 0, 1).cx).toBeLessThan(v.cx);
  });
});
