import { component$ } from '@qwik.dev/core';

import { AppVersion } from './app-version';
import { ExternalLink } from './external-link';
import type { Here } from './realm-menu';
import { RealmMenu } from './realm-menu';
import { WindowControls } from './window-controls';
import type { RealmState } from '../lib/actions';
import { removeExamples } from '../lib/actions';
import {
  CATS,
  DAY,
  MAX_FRONTS,
  isStale,
  isoWeek,
  isoWeekYear,
  milestonesBetween,
} from '../lib/game';

/** `world`: auf der Inselkarte; die Zahlen gelten dann für alle Reiche zusammen. */
export const TopBar = component$<{ state: RealmState; here: Here; world?: boolean }>(
  ({ state, here, world }) => {
    const now = Date.now();
    const ps = state.projects;
    const active = ps.filter((p) => p.status === 'aktiv').length;
    const week = milestonesBetween(ps, now - 7 * DAY, now + 1);
    const stale = ps.filter((p) => isStale(p, now)).length;
    const chips = [
      { v: ps.filter((p) => p.status !== 'idee').length, l: 'Städte', c: '' },
      {
        v: active,
        l: active === 1 ? 'Aktive Front' : 'Aktive Fronten',
        // Mehr als die empfohlenen Fronten: rot, der Ratssaal rät dann zum Pausieren.
        c: active > MAX_FRONTS ? 'bad' : '',
        filter: true,
      },
      { v: week, l: 'Meilensteine 7 Tage', c: week > 0 ? 'good' : '' },
      { v: ps.filter((p) => p.status === 'fertig').length, l: 'Wunder', c: '' },
      { v: stale, l: 'Unruhe', c: stale ? 'bad' : '' },
    ];
    // Wie bei Kanzlerin Vera: schaltet die Karte auf nur aktive Städte. Nicht auf der Inselkarte.
    const canFilter = !world && state.loaded && (!!state.onlyActive || active > 0);
    const d = new Date();
    return (
      <>
        <header class="top">
          <div>
            <h1 class="brand">Reich der Projekte</h1>
            <div class="sub">
              <RealmMenu here={here} />
              <span class="turn" title="Runde = Kalenderwoche">
                Runde {isoWeek(d)} · {isoWeekYear(d)}
              </span>
            </div>
          </div>
          <div class="res">
            <ExternalLink
              class="repo"
              href="https://github.com/vanvuongngo/reich-der-projekte"
              title="Quellcode auf GitHub"
              aria-label="Quellcode auf GitHub"
            >
              <svg viewBox="0 0 16 16" width="22" height="22" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
                />
              </svg>
            </ExternalLink>
            {chips.map((c) =>
              'filter' in c && canFilter ? (
                <button
                  key={c.l}
                  type="button"
                  class={['chip', 'chip-btn', c.c]}
                  data-tour="filter"
                  aria-pressed={!!state.onlyActive}
                  title={
                    state.onlyActive
                      ? 'Karte zeigt nur aktive Städte. Klicken, um alle zu zeigen.'
                      : 'Klicken, um nur aktive Städte zu zeigen'
                  }
                  onClick$={() => (state.onlyActive = !state.onlyActive)}
                >
                  <b>{String(c.v)}</b>
                  <span>{c.l}</span>
                </button>
              ) : (
                <div
                  key={c.l}
                  class={['chip', c.c]}
                  data-tour={'filter' in c && !world ? 'filter' : undefined}
                >
                  <b>{state.loaded ? String(c.v) : '–'}</b>
                  <span>{c.l}</span>
                </div>
              )
            )}
          </div>
          <AppVersion />
          <WindowControls />
        </header>
        {!world && ps.some((p) => p.example) && (
          <div class="banner">
            <span>
              Das sind <b>Beispielstädte</b>, damit du siehst, wie es aussieht. Gründe deine eigenen
              und entferne diese.
            </span>
            {state.confirmEx ? (
              <span class="row">
                <button class="btn danger sm" type="button" onClick$={() => removeExamples(state)}>
                  Ja, alle Beispiele löschen
                </button>
                <button
                  class="btn ghost sm"
                  type="button"
                  onClick$={() => (state.confirmEx = false)}
                >
                  Abbrechen
                </button>
              </span>
            ) : (
              <button class="btn ghost sm" type="button" onClick$={() => (state.confirmEx = true)}>
                Beispiele entfernen
              </button>
            )}
          </div>
        )}
      </>
    );
  }
);

export const Legend = () => (
  <div class="legend">
    {Object.values(CATS).map((c) => (
      <span key={c.n}>
        <i style={`background:${c.c}`} />
        {c.n}
      </span>
    ))}
    <span>· Türme = Stufe (je 20 %)</span>
    <span>· Rauch = 14 Tage ohne Fortschritt</span>
    <span>· ? = Idee im Nebel</span>
    <span>· Anker = Seeweg</span>
    <span>· Straße = braucht (gestrichelt, bis fertig)</span>
  </div>
);
