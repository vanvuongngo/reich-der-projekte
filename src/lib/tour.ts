/** Anleitung beim ersten Besuch: ob sie schon gezeigt wurde, und wo die Sprechblase hinkommt. */

/** Gilt für den ganzen Browser, nicht je Reich: Wer sich auskennt, kennt sich überall aus. */
export const TOUR_KEY = 'reich-der-projekte:anleitung';

export function tourSeen(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) !== null;
  } catch {
    // Ohne localStorage ließe sich das Überspringen nicht merken: dann lieber nicht nerven.
    return true;
  }
}

export function markTourSeen() {
  try {
    localStorage.setItem(TOUR_KEY, String(Date.now()));
  } catch {
    // nur für diese Sitzung
  }
}

/**
 * Beim ersten Besuch anleiten: Noch nichts gespeichert, das erste Reich, und nicht über einen
 * Abgleich-Link gekommen (der hat seinen eigenen Dialog).
 */
export const shouldStartTour = (o: { saved: boolean; firstRealm: boolean; hash: string }) =>
  !o.saved && o.firstRealm && !o.hash && !tourSeen();

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Abstand zwischen Element und Sprechblase sowie zum Fensterrand. */
export const GAP = 12;

/**
 * Stellt die Sprechblase unter das hervorgehobene Element, sonst darüber, sonst in die Mitte.
 * Waagerecht mittig zum Element, aber immer ganz im Fenster.
 */
export function placeBubble(
  target: Box | null,
  bubble: { w: number; h: number },
  view: { w: number; h: number }
): { x: number; y: number; side: 'below' | 'above' | 'center' } {
  const clampX = (x: number) => Math.max(GAP, Math.min(x, view.w - bubble.w - GAP));
  const center = {
    x: clampX((view.w - bubble.w) / 2),
    y: Math.max(GAP, (view.h - bubble.h) / 2),
    side: 'center' as const,
  };
  if (!target) return center;
  const x = clampX(target.x + target.w / 2 - bubble.w / 2);
  const below = target.y + target.h + GAP;
  if (below + bubble.h <= view.h - GAP) return { x, y: below, side: 'below' };
  const above = target.y - GAP - bubble.h;
  if (above >= GAP) return { x, y: above, side: 'above' };
  return center;
}
