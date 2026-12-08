/** Kamera der Karte: Zoomen und Verschieben als reine Funktionen. */
import { MAP_BOUNDS } from './hex';

export interface View {
  /** Mittelpunkt in SVG-Einheiten. */
  cx: number;
  cy: number;
  /** 1 = ganze Karte sichtbar. */
  zoom: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** Ab so vielen Pixeln Bewegung ist ein Klick ein Ziehen. */
export const DRAG_THRESHOLD = 5;

const B = MAP_BOUNDS;

export const fullView = (): View => ({ cx: B.x + B.w / 2, cy: B.y + B.h / 2, zoom: 1 });

const clampNum = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Hält den Ausschnitt innerhalb der Karte. */
export function clampView(v: View): View {
  const zoom = clampNum(v.zoom, MIN_ZOOM, MAX_ZOOM);
  const hw = B.w / zoom / 2;
  const hh = B.h / zoom / 2;
  return {
    zoom,
    cx: clampNum(v.cx, B.x + hw, B.x + B.w - hw),
    cy: clampNum(v.cy, B.y + hh, B.y + B.h - hh),
  };
}

export function viewBox(v: View): string {
  const w = B.w / v.zoom;
  const h = B.h / v.zoom;
  return `${v.cx - w / 2} ${v.cy - h / 2} ${w} ${h}`;
}

/** Sichtbarer Ausschnitt in SVG-Einheiten. */
export function viewRect(v: View): { x: number; y: number; w: number; h: number } {
  const w = B.w / v.zoom;
  const h = B.h / v.zoom;
  return { x: v.cx - w / 2, y: v.cy - h / 2, w, h };
}

/**
 * SVG-Einheiten pro Bildschirmpixel. Das SVG skaliert mit "meet", also bestimmt
 * die knappere Richtung den Maßstab.
 */
export function unitsPerPixel(v: View, widthPx: number, heightPx: number): number {
  if (widthPx <= 0 || heightPx <= 0) return 0;
  return Math.max(B.w / v.zoom / widthPx, B.h / v.zoom / heightPx);
}

/** Verschiebt die Karte um eine Mausbewegung in Pixeln (Karte folgt dem Finger). */
export function panBy(v: View, dxPx: number, dyPx: number, upp: number): View {
  return clampView({ ...v, cx: v.cx - dxPx * upp, cy: v.cy - dyPx * upp });
}

/**
 * Zoomt um einen Faktor, wobei der Punkt (px, py) in SVG-Einheiten an seiner
 * Stelle auf dem Bildschirm bleibt (wie in Kartenanwendungen).
 */
export function zoomAt(v: View, factor: number, px = v.cx, py = v.cy): View {
  const zoom = clampNum(v.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const k = v.zoom / zoom;
  return clampView({ zoom, cx: px + (v.cx - px) * k, cy: py + (v.cy - py) * k });
}

/** Rechnet eine Bildschirmposition innerhalb des SVG in SVG-Einheiten um. */
export function toMapPoint(
  v: View,
  xPx: number,
  yPx: number,
  widthPx: number,
  heightPx: number
): [number, number] {
  const upp = unitsPerPixel(v, widthPx, heightPx);
  return [v.cx + (xPx - widthPx / 2) * upp, v.cy + (yPx - heightPx / 2) * upp];
}

/** Mausrad-Werte in Pixel umrechnen; manche Mäuse und Browser melden Zeilen oder Seiten. */
export function wheelPixels(delta: number, deltaMode: number, pagePx: number): number {
  return deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * pagePx : delta;
}
