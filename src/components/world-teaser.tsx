import { component$ } from '@qwik.dev/core';

import { MAP_BOUNDS } from '../lib/hex';
import type { RealmInfo } from '../lib/realms';
import { WORLD_HREF, islandColor, islandSilhouette, islandTurn, layoutIslands } from '../lib/world';

/**
 * Kleine Inselkarte in der Ecke der Karte: alle Reiche als Umrisse in ihren Farben, das
 * geöffnete mit goldenem Rand.
 * Ein Klick öffnet die große Inselkarte.
 */
export const WorldTeaser = component$<{ realms: RealmInfo[]; cur: string }>(({ realms, cur }) => {
  if (!realms.length) return null;
  const { centers, width } = layoutIslands(realms.length);
  // Nur die Inseln, ohne den Platz für Namen darunter.
  const height = centers[centers.length - 1][1] + MAP_BOUNDS.h / 2 + 60;
  return (
    <a
      class="world-teaser"
      href={WORLD_HREF}
      title="Inselkarte: alle Reiche auf einen Blick"
      aria-label={`Inselkarte öffnen (${realms.length} ${realms.length === 1 ? 'Reich' : 'Reiche'})`}
    >
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        {realms.map((r, i) => {
          const d = islandSilhouette(islandTurn(r.id || r.slug));
          const at = `translate(${centers[i][0]} ${centers[i][1]})`;
          return (
            <g key={`t:${r.id}`} transform={at}>
              {/* Geöffnetes Reich: goldener Rand (breiter Strich dahinter). */}
              {r.slug === cur && <path class="here" d={d} />}
              <path d={d} fill={islandColor(i)} />
            </g>
          );
        })}
      </svg>
      <span>Inselkarte</span>
    </a>
  );
});
