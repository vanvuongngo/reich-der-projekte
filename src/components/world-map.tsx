import { component$ } from '@qwik.dev/core';

import { CATS } from '../lib/game';
import { HEXES, MAP_BOUNDS, corners, hexKey, points, toPixel } from '../lib/hex';
import { realmHref } from '../lib/realms';
import type { Island } from '../lib/world';
import {
  archipelago,
  cityOffset,
  islandColor,
  islandSilhouette,
  islandStats,
  islandTurn,
  owners,
  rotateHex,
  routePath,
} from '../lib/world';
import { CityGlyph, TERRAIN_FILL } from './realm-map';

export type { Island } from '../lib/world';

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
          <title>{`${r.label}: ${r.a.realmName} ↔ ${r.b.realmName}`}</title>
          <path d={routePath(r)} />
          <circle cx={r.a.x} cy={r.a.y} r="7" />
          <circle cx={r.b.x} cy={r.b.y} r="7" />
        </g>
      ))}
    </svg>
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
            {routes.map((r) => (
              <li key={`${r.a.id}|${r.b.id}`}>
                <b>{r.label}</b>
                <span class="muted">
                  {r.a.realmName} ↔ {r.b.realmName}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="muted">Noch keine.</p>
        )}
        <p class="hint">
          Seewege verbinden Städte in verschiedenen Reichen, die gleich heißen oder mit demselben
          Repo verknüpft sind, zum Beispiel wenn du privat und bei der Arbeit am selben Thema baust.
        </p>
      </div>
    </aside>
  );
});
