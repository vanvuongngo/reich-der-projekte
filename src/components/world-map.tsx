import { $, component$, sync$, useOnDocument, useSignal, useVisibleTask$ } from '@qwik.dev/core';

import { CATS } from '../lib/game';
import { HEXES, MAP_BOUNDS, corners, hexKey, points, toPixel } from '../lib/hex';
import { realmHref } from '../lib/realms';
import type { Island } from '../lib/world';
import {
  archipelago,
  cityHref,
  cityOffset,
  islandColor,
  islandSilhouette,
  islandStats,
  islandTurn,
  owners,
  rotateHex,
  routeCities,
  routeLabelWidth,
  routeMid,
  routePath,
  routeSign,
  routeSignLines,
} from '../lib/world';
import { CityGlyph, TERRAIN_FILL } from './realm-map';

export type { Island } from '../lib/world';

/** Kennung eines Seewegs, für den Eintrag in der Liste. */
const routeId = (r: { a: { id: string }; b: { id: string } }) => `seeweg-${r.a.id}-${r.b.id}`;

/**
 * Finger auf dem Schild: Es wird groß genug zum Lesen und rückt über den Finger. Auf dem Handy ist
 * die Karte stark verkleinert. Erst das Loslassen ist der Klick; wischt man weg, bricht der
 * Browser ab (pointercancel) und es passiert nichts. Synchron, damit es sofort reagiert.
 */
const pressSign = sync$((e: PointerEvent, el: SVGGraphicsElement) => {
  if (e.pointerType !== 'touch') return;
  const svg = el.ownerSVGElement;
  const ctm = svg?.getScreenCTM();
  if (!svg || !ctm) return;
  const big = el.querySelector<SVGGraphicsElement>('.sign-big');
  if (!big) return;
  const k = ctm.a; // Bildschirmpixel je Karteneinheit
  const vw = svg.viewBox.baseVal.width;
  const b = big.getBBox(); // volles Schild, mehrzeilig, solange unsichtbar
  // Schrift ca. 20px, aber nie breiter als die Karte.
  const s = Math.min(20 / (26 * k), (vw - 16) / b.width);
  if (20 / (26 * k) < 1.15) return; // groß genug, z. B. auf dem Desktop
  const w = b.width * s;
  const h = b.height * s;
  const touchY = (e.clientY - ctm.f) / k;
  const cx = Math.min(Math.max(b.x + b.width / 2, w / 2 + 4), vw - w / 2 - 4);
  const cy = Math.max(touchY - 36 / k - h / 2, h / 2 + 4);
  el.style.transform = `translate(${cx}px, ${cy}px) scale(${s}) translate(${-(b.x + b.width / 2)}px, ${-(b.y + b.height / 2)}px)`;
  el.classList.add('pressed');
  svg.classList.add('pressing');
  svg.dataset.pressAt = String(Date.now());
  el.setPointerCapture(e.pointerId);
});

/**
 * Finger weg oder abgebrochen: Schild wieder an seinen Platz. War es ein Loslassen auf dem
 * gehaltenen Schild, merkt es sich den Tipp (`data-tap`), den `onPointerUp$` dann ausführt.
 */
const releaseSign = sync$((e: PointerEvent, el: SVGGraphicsElement) => {
  if (e.type === 'pointerup' && el.classList.contains('pressed')) el.dataset.tap = '1';
  el.style.transform = '';
  el.classList.remove('pressed');
  el.ownerSVGElement?.classList.remove('pressing');
});

/**
 * Den Klick, den der Browser nach dem Tipp nachbaut, unterdrücken: Er würde dort landen, wo das
 * vergrößerte Schild gerade nicht mehr ist, im schlimmsten Fall auf der Insel darunter.
 */
const swallowTap = sync$((e: TouchEvent, el: SVGGraphicsElement) => {
  if (el.dataset.tap) e.preventDefault();
});

/**
 * Langes Drücken auf ein Schild öffnet sonst das Menü der Insel darunter, weil das Schild über den
 * Finger rückt. Kurz nach einem Halten also kein Kontextmenü; sonst bleibt es, wie es ist.
 */
const noMenuAfterPress = sync$((e: Event, svg: SVGSVGElement) => {
  if (Date.now() - Number(svg.dataset.pressAt ?? 0) < 3000) e.preventDefault();
});

/** Einmaliger Tipp zu den Schildern, pro Browser gemerkt. */
export const SIGN_TIP_KEY = 'reich-der-projekte:tipp-schild';

/** Scrollt die Liste zum Eintrag des Seewegs und hebt ihn kurz hervor. Per Tastatur geht der Fokus mit. */
const showRoute = $((id: string, keyboard = false) => {
  const li = document.getElementById(id);
  if (!li) return;
  document.dispatchEvent(new Event('seeweg-schild')); // Tipp hat sich erledigt
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  li.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
  li.classList.remove('flash');
  void li.offsetWidth; // Animation neu starten, auch beim zweiten Klick
  li.classList.add('flash');
  if (keyboard) li.querySelector('a')?.focus({ preventScroll: true });
});

const LAND = HEXES.filter((h) => h.t !== 'sea');

/** Eine Insel: Gelände, Gebiet der Städte und die Städte selbst, um `turn` · 60° gedreht. */
const IslandShape = ({
  isl,
  cx,
  cy,
  color,
}: {
  isl: Island;
  cx: number;
  cy: number;
  color: string;
}) => {
  const turn = islandTurn(isl.id || isl.slug);
  const outline = islandSilhouette(turn);
  const owner = owners(isl.projects);
  const stats = islandStats(isl.projects);
  const cities = isl.projects.filter((p) => p.q != null);
  return (
    <a
      class="island"
      href={realmHref(isl.slug)}
      aria-label={`${isl.name}: ${stats.cities} ${stats.cities === 1 ? 'Stadt' : 'Städte'}, öffnen`}
    >
      <g transform={`translate(${cx} ${cy})`}>
        {/* Breiter Strich hinter dem Gelände: Sichtbar bleibt nur ein Küstensaum in der Inselfarbe. */}
        <path class="island-shore" d={outline} stroke={color} />
        {LAND.map((h) => {
          const r = rotateHex(h.q, h.r, turn);
          const [x, y] = toPixel(r.q, r.r);
          const c = owner.get(hexKey(h.q, h.r));
          return (
            <g key={hexKey(h.q, h.r)}>
              <polygon points={points(corners(x, y, 30.6))} fill={TERRAIN_FILL[h.t]} />
              {c && (
                <polygon
                  points={points(corners(x, y))}
                  fill={CATS[c.cat].c}
                  fill-opacity={c.status === 'pausiert' ? 0.1 : 0.24}
                />
              )}
            </g>
          );
        })}
        <path class="island-tint" d={outline} fill={color} />
        {cities.map((p) => {
          const [x, y] = cityOffset(p, turn);
          return <CityGlyph key={p.id} p={p} x={x} y={y} />;
        })}
        <text class="island-name" fill={color} x={0} y={MAP_BOUNDS.h / 2 + 52} text-anchor="middle">
          {isl.name}
        </text>
        <text class="island-stats" x={0} y={MAP_BOUNDS.h / 2 + 88} text-anchor="middle">
          {stats.cities
            ? `${stats.cities} ${stats.cities === 1 ? 'Stadt' : 'Städte'} · ${stats.active} aktiv${stats.stale ? ` · ${stats.stale} Unruhe` : ''}`
            : 'noch unbesiedelt'}
        </text>
      </g>
    </a>
  );
};

/** Alle Reiche auf einem Meer. Ein Klick auf eine Insel öffnet das Reich. */
export const WorldMap = component$<{ islands: Island[] }>(({ islands }) => {
  const { centers, width, height, routes } = archipelago(islands);
  return (
    <svg
      id="world"
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label="Inselkarte: jedes Reich ist eine Insel"
      onContextMenu$={noMenuAfterPress}
    >
      <rect width={width} height={height} fill="var(--t-sea)" />
      {islands.map((isl, i) => (
        <IslandShape
          key={`i:${isl.id}`}
          isl={isl}
          cx={centers[i][0]}
          cy={centers[i][1]}
          color={islandColor(i)}
        />
      ))}
      {routes.map((r) => (
        <g key={`${r.a.id}|${r.b.id}`} class="route">
          <title>{`${r.a.name} in ${r.a.realmName} ↔ ${r.b.name} in ${r.b.realmName}`}</title>
          <path d={routePath(r)} />
          {/* Jedes Ende des Seewegs öffnet die Stadt in ihrem Reich. */}
          {[r.a, r.b].map((c) => (
            <a
              key={c.id}
              class="route-end"
              href={cityHref(c.slug, c.id)}
              aria-label={`${c.name} in ${c.realmName} öffnen`}
            >
              <title>{`${c.name} in ${c.realmName} öffnen`}</title>
              <circle cx={c.x} cy={c.y} r="22" class="route-hit" />
              <circle cx={c.x} cy={c.y} r="7" />
            </a>
          ))}
        </g>
      ))}
      {/* Namen der Seewege obenauf, damit keine Linie und keine Insel sie verdeckt. Ein Klick zeigt den Eintrag in der Liste. */}
      {routes.map((r) => {
        const [x, y] = routeMid(r);
        const text = routeSign(r);
        const w = routeLabelWidth(text, 26) + 36;
        const id = routeId(r);
        const lines = routeSignLines(r);
        const bigW = Math.max(...lines.map((l) => routeLabelWidth(l, 26))) + 36;
        const bigH = lines.length * 32 + 12;
        return (
          <g
            key={`l:${r.a.id}|${r.b.id}`}
            class="route-label"
            role="button"
            tabindex={0}
            aria-label={`Seeweg ${text} in der Liste zeigen`}
            onClick$={() => showRoute(id)}
            onPointerDown$={pressSign}
            onPointerUp$={[
              releaseSign,
              $((_: PointerEvent, el: SVGGraphicsElement) => {
                if (!el.dataset.tap) return;
                delete el.dataset.tap;
                showRoute(id);
              }),
            ]}
            onTouchEnd$={swallowTap}
            onPointerCancel$={releaseSign}
            onKeyDown$={[
              // Leertaste soll die Seite nicht scrollen: preventDefault geht nur synchron.
              sync$((e: KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') e.preventDefault();
              }),
              $((e: KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') showRoute(id, true);
              }),
            ]}
          >
            <title>Zum Eintrag in der Liste</title>
            <rect x={x - w / 2} y={y - 22} width={w} height="44" rx="22" />
            <text x={x} y={y + 9} text-anchor="middle">
              {text}
            </text>
            {/* Volles Schild, mehrzeilig: nur sichtbar, solange ein Finger darauf liegt. */}
            <g class="sign-big">
              <rect x={x - bigW / 2} y={y - bigH / 2} width={bigW} height={bigH} rx="22" />
              <text x={x} y={y - bigH / 2 + 31} text-anchor="middle">
                {lines.map((l, i) => (
                  <tspan key={i} x={x} dy={i ? 32 : 0}>
                    {l}
                  </tspan>
                ))}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
});

/**
 * Einmaliger Hinweis auf der Inselkarte, sobald dort Seewege zu sehen sind: Schilder lassen sich
 * halten und antippen. Verschwindet mit „Verstanden“ oder beim ersten Tipp auf ein Schild, für
 * immer. Nur bei Touch: Mit Maus zeigen Zeiger, Hover und Tooltip das Schild schon (CSS).
 */
export const SignTip = component$<{ islands: Island[] }>(({ islands }) => {
  const show = useSignal(false);
  const routes = archipelago(islands).routes.length;
  const done = $(() => {
    show.value = false;
    try {
      localStorage.setItem(SIGN_TIP_KEY, '1');
    } catch {
      // Speicher gesperrt: Der Tipp kommt dann beim nächsten Mal wieder, mehr nicht.
    }
  });
  useOnDocument('seeweg-schild', done);
  // Ob der Tipp schon gesehen wurde, steht in localStorage, das gibt es nur im Browser.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ track }) => {
    track(() => routes);
    try {
      show.value = routes > 0 && !localStorage.getItem(SIGN_TIP_KEY);
    } catch {
      show.value = false;
    }
  });
  if (!show.value) return null;
  return (
    <div class="sign-tip" role="note">
      <span>
        <b>Tipp:</b> Halte ein Schild auf einem Seeweg, dann siehst du beide Städte groß. Loslassen
        zeigt den Seeweg in der Liste.
      </span>
      <button class="btn ghost sm" type="button" onClick$={done}>
        Verstanden
      </button>
    </div>
  );
});

/** Neben der Karte: jedes Reich mit seinen Zahlen und die Seewege als Liste. */
export const WorldList = component$<{ islands: Island[] }>(({ islands }) => {
  const { routes } = archipelago(islands);
  return (
    <aside class="side">
      <div class="pane">
        <h2 class="world-h">Deine Reiche</h2>
        <ul class="world-list">
          {islands.map((isl, i) => {
            const s = islandStats(isl.projects);
            return (
              <li key={`w:${isl.id}`} style={`--isl:${islandColor(i)}`}>
                <a href={realmHref(isl.slug)}>
                  <b>{isl.name}</b>
                  <span class="muted">
                    {s.cities} {s.cities === 1 ? 'Stadt' : 'Städte'} · {s.active} aktiv · {s.week}{' '}
                    Meilensteine in 7 Tagen
                    {s.wonders ? ` · ${s.wonders} ${s.wonders === 1 ? 'Wunder' : 'Wunder'}` : ''}
                    {s.stale ? ` · ${s.stale} Unruhe` : ''}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>

        <h2 class="world-h gap-top">Seewege</h2>
        {routes.length ? (
          <ul class="world-routes">
            {routes.map((r) => {
              const names = routeCities(r);
              // Thema oder Repo nur nennen, wenn es nicht schon einer der Städtenamen ist.
              const via = names.some((n) => n === r.label.trim()) ? '' : r.label;
              return (
                <li key={`${r.a.id}|${r.b.id}`} id={routeId(r)}>
                  <b>{names.join(' ↔ ')}</b>
                  <span class="muted">
                    <a href={cityHref(r.a.slug, r.a.id)} title={`${r.a.name} in ${r.a.realmName}`}>
                      {r.a.realmName}
                    </a>{' '}
                    ↔{' '}
                    <a href={cityHref(r.b.slug, r.b.id)} title={`${r.b.name} in ${r.b.realmName}`}>
                      {r.b.realmName}
                    </a>
                    {via && ` · über ${via}`}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p class="muted">Noch keine.</p>
        )}
        <p class="hint">
          Seewege verbinden Städte in verschiedenen Reichen, die gleich heißen oder mit demselben
          Repo verknüpft sind, zum Beispiel wenn du privat und bei der Arbeit am selben Thema baust.
          Ein Klick auf ein Ende oder einen Reichsnamen öffnet die Stadt dort, ein Klick auf das
          Schild auf der Karte zeigt den Seeweg hier in der Liste.
        </p>
      </div>
    </aside>
  );
});
