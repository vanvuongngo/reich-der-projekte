import { component$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import { removeExamples } from '../lib/actions';
import { CATS, DAY, MAX_FRONTS, isStale, isoWeek, milestonesBetween } from '../lib/game';

export const TopBar = component$<{ state: RealmState }>(({ state }) => {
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
    },
    { v: week, l: 'Meilensteine 7 Tage', c: week > 0 ? 'good' : '' },
    { v: ps.filter((p) => p.status === 'fertig').length, l: 'Wunder', c: '' },
    { v: stale, l: 'Unruhe', c: stale ? 'bad' : '' },
  ];
  const d = new Date();
  return (
    <>
      <header class="top">
        <div>
          <h1 class="brand">Reich der Projekte</h1>
          <div class="turn" title="Runde = Kalenderwoche">
            Runde {isoWeek(d)} · {d.getFullYear()}
          </div>
        </div>
        <div class="res">
          {chips.map((c) => (
            <div key={c.l} class={['chip', c.c]}>
              <b>{state.loaded ? String(c.v) : '–'}</b>
              <span>{c.l}</span>
            </div>
          ))}
        </div>
      </header>
      {ps.some((p) => p.example) && (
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
              <button class="btn ghost sm" type="button" onClick$={() => (state.confirmEx = false)}>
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
});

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
  </div>
);
