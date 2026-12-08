/**
 * Namensschilder der Städte: kürzen, Größe auf dem Bildschirm, und welche bei
 * Platzmangel sichtbar bleiben (wie bei Landkarten).
 */

/** Schriftgröße der Schilder in SVG-Einheiten (siehe realm-map.tsx). */
export const LABEL_FONT = 10;
/** So groß soll die Schrift auf dem Bildschirm mindestens sein, in Pixeln. */
export const LABEL_MIN_PX = 10;
/** Höchstlänge eines Namens auf der ganzen Karte, inklusive „…“. */
export const NAME_MAX = 14;
/** Hineingezoomt ist genug Platz: ab diesem Zoom (ein Klick auf „+“) volle Namen. */
export const FULL_NAMES_ZOOM = 1.5;

/** Höchstlänge der Namen beim gegebenen Zoom; hineingezoomt ungekürzt. */
export const nameMax = (zoom: number) => (zoom >= FULL_NAMES_ZOOM ? Infinity : NAME_MAX);

/** Kürzt lange Namen, möglichst an einer Wortgrenze: „Reich der Projekte“ → „Reich der…“. */
export function shortName(name: string, max = NAME_MAX): string {
  const n = name.trim();
  if (n.length <= max) return n;
  const cut = n.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  // Nur an einer Wortgrenze kürzen, wenn dabei nicht zu viel verloren geht.
  const head = space >= max / 2 ? cut.slice(0, space) : cut;
  return head.trimEnd() + '…';
}

/** Ungefähre Breite eines Schilds in SVG-Einheiten (Text plus Rand). */
export const labelWidth = (shown: string) => Math.max(44, shown.length * 5.6 + 12);

/**
 * Vergrößerung der Schilder. Bei Zoom 1 mindestens LABEL_MIN_PX auf dem Bildschirm
 * (auf dem Handy also größer als gezeichnet), beim Hineinzoomen bleibt die Größe auf
 * dem Bildschirm gleich: Die Städte rücken auseinander, die Schilder nicht.
 *
 * @param unitsPerPixelAtZoom1 SVG-Einheiten pro Pixel bei ganzer Karte
 */
export function labelScale(unitsPerPixelAtZoom1: number, zoom: number): number {
  const base = Math.max(1, (LABEL_MIN_PX * unitsPerPixelAtZoom1) / LABEL_FONT);
  return base / zoom;
}

export interface LabelBox {
  id: string;
  /** Mitte der Oberkante in SVG-Einheiten; von dort aus wird vergrößert. */
  x: number;
  y: number;
  /** Ungrößerte Maße in SVG-Einheiten. */
  w: number;
  h: number;
  /** Höher gewinnt bei Überlappung. */
  prio: number;
}

/** Wichtigkeit: ausgewählt vor Unruhe vor Stufe vor Fortschritt. */
export function labelPriority(p: {
  selected: boolean;
  stale: boolean;
  level: number;
  progress: number;
}): number {
  return (p.selected ? 1e6 : 0) + (p.stale ? 1e4 : 0) + p.level * 1e3 + p.progress;
}

/**
 * Welche Schilder sichtbar bleiben: der Reihe nach von wichtig zu unwichtig, jedes nur,
 * wenn es keins der schon gesetzten überdeckt. Schilder außerhalb des Ausschnitts
 * nehmen niemandem Platz weg.
 */
export function placeLabels(
  labels: LabelBox[],
  scale: number,
  view?: { x: number; y: number; w: number; h: number },
  gap = 2
): Set<string> {
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const shown = new Set<string>();
  const order = [...labels].sort((a, b) => b.prio - a.prio || a.id.localeCompare(b.id));
  for (const l of order) {
    const w = l.w * scale;
    const box = { x0: l.x - w / 2, y0: l.y, x1: l.x + w / 2, y1: l.y + l.h * scale };
    if (
      view &&
      (box.x1 < view.x || box.x0 > view.x + view.w || box.y1 < view.y || box.y0 > view.y + view.h)
    ) {
      continue;
    }
    // gap in SVG-Einheiten, mit dem Schild vergrößert, damit der Abstand auf dem Bildschirm gleich bleibt.
    const g = gap * scale;
    const hit = placed.some(
      (p) => box.x0 < p.x1 + g && box.x1 > p.x0 - g && box.y0 < p.y1 + g && box.y1 > p.y0 - g
    );
    if (hit) continue;
    placed.push(box);
    shown.add(l.id);
  }
  return shown;
}
