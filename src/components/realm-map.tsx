import {
  component$,
  untrack,
  useComputed$,
  useSignal,
  useStore,
  useVisibleTask$,
} from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import { selectCity } from '../lib/actions';
import { CATS, LEVELS, isStale, level, progress, territory } from '../lib/game';
import { DIRS, HEXES, HEX_SIZE as S, corners, hexDist, hexKey, points, toPixel } from '../lib/hex';
import {
  labelPriority,
  labelScale,
  labelWidth,
  nameMax,
  placeLabels,
  shortName,
} from '../lib/labels';
import type { Project } from '../lib/types';
import { owners, seawaysOf } from '../lib/world';
import { hexLine, needsOf, roadsOf } from '../lib/roads';
import type { View } from '../lib/viewport';
import {
  DRAG_THRESHOLD,
  MAX_ZOOM,
  MIN_ZOOM,
  fullView,
  panBy,
  toMapPoint,
  unitsPerPixel,
  viewBox,
  viewRect,
  wheelPixels,
  zoomAt,
} from '../lib/viewport';

export const TERRAIN_FILL = {
  sea: 'var(--t-sea)',
  coast: 'var(--t-coast)',
  plain: 'var(--t-plain)',
  forest: 'var(--t-forest)',
  hill: 'var(--t-hill)',
} as const;

/** Gelände ändert sich nie, daher einmal berechnet. */
const TERRAIN = HEXES.map((h) => {
  const [x, y] = toPixel(h.q, h.r);
  return { ...h, x, y, pts: points(corners(x, y, S + 0.6)) };
});

function starPoints(x: number, y: number) {
  const st: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? 5 : 12;
    st.push([x + rr * Math.cos(a), y + rr * Math.sin(a)]);
  }
  return points(st);
}

export const CityGlyph = ({ p, x, y }: { p: Project; x: number; y: number }) => {
  const col = CATS[p.cat].c;
  const L = level(p);
  if (L === 0) {
    return (
      <>
        <polygon
          points={points(corners(x, y, 13))}
          fill="#0b1724"
          fill-opacity="0.7"
          stroke={col}
          stroke-dasharray="3 3"
        />
        <text
          x={x}
          y={y + 5}
          text-anchor="middle"
          font-family="Palatino, Georgia, serif"
          font-size="15"
          font-weight="700"
          fill={col}
        >
          ?
        </text>
      </>
    );
  }
  if (L === 6) {
    return (
      <>
        <circle cx={x} cy={y - 2} r="15" fill="var(--gold)" fill-opacity="0.22" />
        <polygon
          points={starPoints(x, y - 2)}
          fill="var(--gold)"
          stroke="#5a4210"
          stroke-width="1"
        />
      </>
    );
  }
  const wid = 6;
  const gap = 1.5;
  const tot = L * wid + (L - 1) * gap;
  const towers = Array.from({ length: L }, (_, i) => {
    const hh = 7 + (i % 2 ? 3 : 7) + L * 1.6;
    const bx = x - tot / 2 + i * (wid + gap);
    return { bx, hh };
  });
  return (
    <g opacity={p.status === 'pausiert' ? 0.45 : 1}>
      <rect x={x - tot / 2 - 3} y={y + 5} width={tot + 6} height="4" rx="1" fill="#0b1520" />
      {towers.map(({ bx, hh }, i) => (
        <g key={i}>
          <rect
            x={bx}
            y={y + 5 - hh}
            width={wid}
            height={hh}
            fill={col}
            stroke="#0b1520"
            stroke-width="1.1"
          />
          <rect
            x={bx + 2}
            y={y + 8 - hh}
            width="2"
            height="2.5"
            fill="#0b1520"
            fill-opacity="0.55"
          />
        </g>
      ))}
    </g>
  );
};

/**
 * Setzt die Kamera und schreibt den Ausschnitt direkt ins SVG. Beim Ziehen wird so
 * nur ein Attribut geändert, statt die ganze Karte neu zu rendern.
 */
function moveCam(cam: View, next: View, el: SVGSVGElement | undefined) {
  Object.assign(cam, next);
  el?.setAttribute('viewBox', viewBox(next));
  layoutLabels(next, el);
}

/**
 * Größe und Sichtbarkeit der Namensschilder für den aktuellen Ausschnitt. Direkt im DOM,
 * wie moveCam: Die Maße stehen als data-Attribute an den Schildern.
 */
function layoutLabels(cam: View, el: SVGSVGElement | undefined) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const scale = labelScale(unitsPerPixel(cam, r.width, r.height) * cam.zoom, cam.zoom);
  el.style.setProperty('--ls', String(scale));
  const nodes = [...el.querySelectorAll<SVGGElement>('.city-label')];
  const shown = placeLabels(
    nodes.map((n) => ({
      id: n.dataset.id!,
      x: Number(n.dataset.x),
      y: Number(n.dataset.y),
      w: Number(n.dataset.w),
      h: Number(n.dataset.h),
      prio: Number(n.dataset.prio),
    })),
    scale,
    viewRect(cam)
  );
  for (const n of nodes) n.classList.toggle('off', !shown.has(n.dataset.id!));
}

/** Kleiner Anker an Städten, die es in einem anderen Reich auch gibt (Seeweg). */
const Anchor = ({ x, y }: { x: number; y: number }) => (
  <g class="anchor" transform={`translate(${x} ${y})`}>
    <circle r="6.5" fill="#0b1724" stroke="var(--gold)" stroke-width="1.2" />
    <g fill="none" stroke="var(--gold)" stroke-width="1.2" stroke-linecap="round">
      <circle cx="0" cy="-3.2" r="1.1" />
      <path d="M0 -2.1V3.6M-2.2 -0.6H2.2M-3.4 1.2Q-3 3.8 0 3.8Q3 3.8 3.4 1.2" />
    </g>
  </g>
);

export const RealmMap = component$<{ state: RealmState }>(({ state }) => {
  const cam = useStore<View>(fullView());
  /** Laufendes Ziehen: Zeiger-ID, letzte Position und ob schon bewegt wurde. */
  const drag = useStore({ id: -1, x: 0, y: 0, moved: false });
  const svg = useSignal<SVGSVGElement>();
  // Ändert sich nur beim Überschreiten der Schwelle, nicht bei jeder Zoombewegung.
  const maxName = useComputed$(() => nameMax(cam.zoom));

  const now = Date.now();
  const placed = state.projects.filter((p) => p.q != null);
  // Nebel richtet sich nach allen Städten, damit die Karte beim Umschalten nicht springt.
  const real = placed.filter((p) => p.status !== 'idee');
  const cities = state.onlyActive ? placed.filter((p) => p.status === 'aktiv') : placed;

  // Wem gehört welches Feld? Das nächstgelegene Projekt in Reichweite.
  const owner = owners(cities);

  const terr: { key: string; pts: string; col: string; op: number }[] = [];
  const borders: {
    key: string;
    a: [number, number];
    b: [number, number];
    col: string;
    paused: boolean;
  }[] = [];
  for (const h of HEXES) {
    const c = owner.get(hexKey(h.q, h.r));
    if (!c) continue;
    const [x, y] = toPixel(h.q, h.r);
    const cs = corners(x, y);
    const col = CATS[c.cat].c;
    terr.push({
      key: hexKey(h.q, h.r),
      pts: points(cs),
      col,
      op: c.status === 'pausiert' ? 0.08 : 0.18,
    });
    DIRS.forEach(([dq, dr], i) => {
      if (owner.get(hexKey(h.q + dq, h.r + dr)) !== c) {
        borders.push({
          key: `${hexKey(h.q, h.r)}:${i}`,
          a: cs[i],
          b: cs[(i + 1) % 6],
          col,
          paused: c.status === 'pausiert',
        });
      }
    });
  }

  // Schilder neu verteilen, wenn sich Städte, Auswahl oder die Größe der Karte ändern.
  // Braucht die echte Größe der Karte im Browser, daher useVisibleTask$; läuft nur kurz.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ track, cleanup }) => {
    track(() =>
      state.projects
        .map((p) => `${p.id}:${p.q},${p.r}:${p.name}:${level(p)}:${progress(p)}:${p.status}`)
        .join('|')
    );
    track(() => state.sel);
    track(() => state.onlyActive);
    track(() => maxName.value);
    const el = svg.value;
    if (!el) return;
    const run = () => layoutLabels(cam, el);
    const frame = requestAnimationFrame(run);
    const ro = new ResizeObserver(run);
    ro.observe(el);
    cleanup(() => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    });
  });

  // Straßen zwischen sichtbaren Städten, entlang der Felder. Ein Pfeil in der Mitte zeigt, wer wen
  // braucht (von der gebrauchten zur brauchenden Stadt).
  const shown = new Set(cities.map((c) => c.id));
  const roads = roadsOf(placed)
    .filter((r) => shown.has(r.from.id) && shown.has(r.to.id))
    .map((r) => {
      const pts = hexLine({ q: r.from.q!, r: r.from.r! }, { q: r.to.q!, r: r.to.r! }).map((h) =>
        toPixel(h.q, h.r)
      );
      const i = Math.max(0, Math.floor((pts.length - 1) / 2));
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[Math.min(i + 1, pts.length - 1)];
      return {
        key: `${r.from.id}>${r.to.id}`,
        pts: points(pts),
        built: r.built,
        sel: state.sel === r.from.id || state.sel === r.to.id,
        mx: (x1 + x2) / 2,
        my: (y1 + y2) / 2,
        ang: (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI,
      };
    });

  const fog = TERRAIN.filter(
    (h) => h.t !== 'sea' && !real.some((c) => hexDist(h, { q: c.q!, r: c.r! }) <= territory(c) + 2)
  );

  return (
    <>
      <svg
        id="map"
        class={{ zoomed: cam.zoom > MIN_ZOOM, dragging: drag.id !== -1 && drag.moved }}
        ref={svg}
        viewBox={untrack(() => viewBox(cam))}
        role="img"
        aria-label="Hexkarte, jede Stadt ist ein Projekt"
        preventdefault:wheel
        onWheel$={(ev, el) => {
          const r = el.getBoundingClientRect();
          const dx = wheelPixels(ev.deltaX, ev.deltaMode, r.width);
          const dy = wheelPixels(ev.deltaY, ev.deltaMode, r.height);
          // Seitliches Rad (oder Shift + Rad) verschiebt, normales Rad zoomt zum Mauszeiger.
          if (Math.abs(dx) > Math.abs(dy)) {
            moveCam(cam, panBy(cam, -dx, 0, unitsPerPixel(cam, r.width, r.height)), el);
            return;
          }
          const pt = toMapPoint(cam, ev.clientX - r.left, ev.clientY - r.top, r.width, r.height);
          moveCam(cam, zoomAt(cam, Math.exp(-dy * 0.002), ...pt), el);
        }}
        onPointerDown$={(ev) => {
          drag.moved = false;
          // Ohne Zoom gibt es nichts zu verschieben; auf dem Handy scrollt dann die Seite.
          if (cam.zoom <= MIN_ZOOM || ev.button !== 0) return;
          drag.id = ev.pointerId;
          drag.x = ev.clientX;
          drag.y = ev.clientY;
        }}
        onPointerMove$={(ev, el) => {
          if (ev.pointerId !== drag.id) return;
          const dx = ev.clientX - drag.x;
          const dy = ev.clientY - drag.y;
          if (!drag.moved) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            drag.moved = true;
            // Ab jetzt gehört der Zeiger der Karte, der Klick landet nicht mehr auf einer Stadt.
            el.setPointerCapture(ev.pointerId);
          }
          const r = el.getBoundingClientRect();
          moveCam(cam, panBy(cam, dx, dy, unitsPerPixel(cam, r.width, r.height)), el);
          drag.x = ev.clientX;
          drag.y = ev.clientY;
        }}
        onPointerUp$={(ev) => {
          if (ev.pointerId === drag.id) drag.id = -1;
        }}
        onPointerCancel$={(ev) => {
          if (ev.pointerId === drag.id) drag.id = -1;
        }}
      >
        {TERRAIN.map((h) => (
          <g key={hexKey(h.q, h.r)}>
            <polygon points={h.pts} fill={TERRAIN_FILL[h.t]} />
            {h.t === 'forest' && (
              <path
                d={`M${h.x - 8} ${h.y + 5}l5-10 5 10zM${h.x + 1} ${h.y + 7}l5-10 5 10z`}
                fill="#1b3326"
              />
            )}
            {h.t === 'hill' && (
              <path
                d={`M${h.x - 10} ${h.y + 5}l6-8 5 6 4-4 6 6`}
                fill="none"
                stroke="#5b5f52"
                stroke-width="2"
              />
            )}
          </g>
        ))}

        {terr.map((t) => (
          <polygon key={t.key} points={t.pts} fill={t.col} fill-opacity={t.op} />
        ))}
        {borders.map((b) => (
          <line
            key={b.key}
            x1={b.a[0]}
            y1={b.a[1]}
            x2={b.b[0]}
            y2={b.b[1]}
            stroke={b.col}
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-dasharray={b.paused ? '4 4' : undefined}
            stroke-opacity={b.paused ? 0.6 : 1}
          />
        ))}

        {fog.map((h) => (
          <polygon key={hexKey(h.q, h.r)} points={h.pts} fill="#060d16" fill-opacity="0.62" />
        ))}

        {roads.map((r) => (
          <g key={r.key} class={{ road: true, built: r.built, sel: r.sel }} aria-hidden="true">
            <polyline
              points={r.pts}
              fill="none"
              stroke="#241c14"
              stroke-opacity="0.85"
              stroke-width={r.sel ? 7 : 6}
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <polyline
              points={r.pts}
              fill="none"
              stroke={r.built ? 'var(--gold)' : '#b9a37a'}
              stroke-opacity={r.sel ? 1 : 0.85}
              stroke-width="2.2"
              stroke-dasharray={r.built ? undefined : '5 4'}
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path
              d="M-3.5 -4 L2.5 0 L-3.5 4"
              transform={`translate(${r.mx} ${r.my}) rotate(${r.ang})`}
              fill="none"
              stroke={r.built ? 'var(--gold)' : '#d9c79f'}
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </g>
        ))}

        {cities.map((c) => {
          const [x, y] = toPixel(c.q!, c.r!);
          const col = CATS[c.cat].c;
          const L = level(c);
          const P = progress(c);
          const stale = isStale(c, now);
          const nm = shortName(c.name, maxName.value);
          const tw = labelWidth(nm);
          const bar = L > 0 && L < 6;
          const ways = seawaysOf(c, state.sea ?? []);
          const also = ways.length
            ? `, auch in ${[...new Set(ways.map((w) => w.realmName))].join(', ')}`
            : '';
          const needs = needsOf(c, placed);
          const needText = needs.length ? `, braucht ${needs.map((n) => n.name).join(', ')}` : '';
          return (
            <g
              key={c.id}
              class="city-g"
              tabindex={0}
              role="button"
              aria-label={`${c.name}, ${LEVELS[L]}, ${P} Prozent${needText}${also}`}
              onClick$={() => {
                if (!drag.moved) selectCity(state, c.id);
              }}
              onKeyDown$={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') selectCity(state, c.id);
              }}
            >
              {state.sel === c.id && (
                <circle
                  class="spin"
                  cx={x}
                  cy={y}
                  r={S - 3}
                  fill="none"
                  stroke="var(--gold)"
                  stroke-width="2"
                  stroke-dasharray="5 4"
                />
              )}
              <circle class="ring" cx={x} cy={y} r={S - 6} fill="transparent" />
              <CityGlyph p={c} x={x} y={y} />
              {ways.length > 0 && <Anchor x={x + 15} y={y + 3} />}
              {c.status === 'pausiert' && (
                <g fill="var(--ink)">
                  <rect x={x + 11} y={y - 16} width="2.5" height="8" />
                  <rect x={x + 15} y={y - 16} width="2.5" height="8" />
                </g>
              )}
              {stale && (
                <>
                  {[0, 1, 2].map((i) => (
                    <circle
                      key={i}
                      class="smoke"
                      style={`animation-delay:${i * 1.05}s`}
                      cx={x - 6 + i * 5}
                      cy={y - 16}
                      r="3.5"
                      fill="#9aa4ad"
                    />
                  ))}
                  <circle cx={x - 15} cy={y - 14} r="6" fill="var(--bad)" />
                  <text
                    x={x - 15}
                    y={y - 10.5}
                    text-anchor="middle"
                    font-size="10"
                    font-weight="700"
                    fill="#fff"
                  >
                    !
                  </text>
                </>
              )}
              {/* Name und Fortschritt; Größe und Sichtbarkeit setzt layoutLabels(). */}
              <g
                class="city-label"
                data-id={c.id}
                data-x={x}
                data-y={y + 12}
                data-w={tw}
                data-h={bar ? 20.5 : 15}
                data-prio={labelPriority({
                  selected: state.sel === c.id,
                  stale,
                  level: L,
                  progress: P,
                })}
              >
                <rect
                  x={x - tw / 2}
                  y={y + 12}
                  width={tw}
                  height="15"
                  rx="3"
                  fill="#0b1724"
                  fill-opacity="0.9"
                  stroke={col}
                  stroke-opacity="0.7"
                />
                <text
                  x={x}
                  y={y + 23}
                  text-anchor="middle"
                  font-family="system-ui, sans-serif"
                  font-size="10"
                  font-weight="600"
                  fill="#e7eef5"
                >
                  {nm}
                </text>
                {bar && (
                  <>
                    <rect x={x - 18} y={y + 29} width="36" height="3.5" rx="1.5" fill="#0b1724" />
                    <rect
                      x={x - 18}
                      y={y + 29}
                      width={(36 * P) / 100}
                      height="3.5"
                      rx="1.5"
                      fill="var(--gold)"
                    />
                  </>
                )}
              </g>
            </g>
          );
        })}
      </svg>
      <div class="zoomctl">
        <button
          type="button"
          aria-label="Hineinzoomen"
          disabled={cam.zoom >= MAX_ZOOM}
          onClick$={() => moveCam(cam, zoomAt(cam, 1.5), svg.value)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Herauszoomen"
          disabled={cam.zoom <= MIN_ZOOM}
          onClick$={() => moveCam(cam, zoomAt(cam, 1 / 1.5), svg.value)}
        >
          −
        </button>
        <button
          type="button"
          aria-label="Ganze Karte zeigen"
          disabled={cam.zoom <= MIN_ZOOM}
          onClick$={() => moveCam(cam, fullView(), svg.value)}
        >
          ⤢
        </button>
      </div>
    </>
  );
});
