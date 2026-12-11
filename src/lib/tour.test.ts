import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GAP, TOUR_KEY, markTourSeen, placeBubble, shouldStartTour, tourSeen } from './tour';

const view = { w: 1000, h: 800 };
const bubble = { w: 300, h: 150 };

describe('placeBubble', () => {
  it('stellt die Blase unter das Element, mittig', () => {
    const p = placeBubble({ x: 400, y: 100, w: 200, h: 40 }, bubble, view);
    expect(p).toEqual({ x: 350, y: 140 + GAP, side: 'below' });
  });

  it('weicht nach oben aus, wenn unten kein Platz ist', () => {
    const p = placeBubble({ x: 400, y: 700, w: 200, h: 40 }, bubble, view);
    expect(p).toEqual({ x: 350, y: 700 - GAP - 150, side: 'above' });
  });

  it('bleibt am Rand im Fenster', () => {
    expect(placeBubble({ x: 0, y: 10, w: 40, h: 20 }, bubble, view).x).toBe(GAP);
    expect(placeBubble({ x: 980, y: 10, w: 20, h: 20 }, bubble, view).x).toBe(1000 - 300 - GAP);
  });

  it('nimmt die Mitte ohne Element oder wenn es weder oben noch unten passt', () => {
    expect(placeBubble(null, bubble, view)).toEqual({ x: 350, y: 325, side: 'center' });
    const tall = placeBubble({ x: 0, y: 100, w: 1000, h: 600 }, bubble, view);
    expect(tall.side).toBe('center');
  });
});

describe('shouldStartTour', () => {
  let mem: Map<string, string>;
  beforeEach(() => {
    mem = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const first = { saved: false, firstRealm: true, hash: '' };

  it('startet beim ersten Besuch', () => {
    expect(tourSeen()).toBe(false);
    expect(shouldStartTour(first)).toBe(true);
  });

  it('startet nicht, wenn schon etwas gespeichert ist oder es ein weiteres Reich ist', () => {
    expect(shouldStartTour({ ...first, saved: true })).toBe(false);
    expect(shouldStartTour({ ...first, firstRealm: false })).toBe(false);
  });

  it('startet nicht über einen Abgleich-Link', () => {
    expect(shouldStartTour({ ...first, hash: '#sync=abc' })).toBe(false);
  });

  it('startet nach dem Überspringen nicht wieder', () => {
    markTourSeen();
    expect(mem.has(TOUR_KEY)).toBe(true);
    expect(shouldStartTour(first)).toBe(false);
  });
});
