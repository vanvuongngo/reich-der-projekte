import { component$, useSignal, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import {
  addMilestone,
  createProject,
  deleteProject,
  removeMilestone,
  selectCity,
  setManualProgress,
  setStatus,
  setView,
  toggleMilestone,
  updateFields,
} from '../lib/actions';
import { CATEGORY_KEYS, CATS, LEVELS, STAT, advisors, daysAgo, level, progress } from '../lib/game';
import { PROFILES } from '../lib/profiles';
import type { CategoryKey, Status, View } from '../lib/types';
import { Portrait } from './portraits';

const MOOD_VAR = {
  ok: 'var(--ok)',
  warn: 'var(--warn)',
  bad: 'var(--bad)',
  gold: 'var(--gold)',
  muted: 'var(--muted)',
} as const;

const TABS: { v: View; label: string }[] = [
  { v: 'rat', label: 'Ratssaal' },
  { v: 'chronik', label: 'Chronik' },
  { v: 'neu', label: '+ Gründen' },
];

/** Unter dieser Breite steht die Seitenleiste unter der Karte (siehe global.css). */
const MOBILE_QUERY = '(max-width: 699px)';

export const SidePanel = component$<{ state: RealmState }>(({ state }) => {
  const aside = useSignal<HTMLElement>();

  // Auf dem Handy liegt die Seitenleiste unter der Karte. Öffnet man "Gründen" oder eine
  // Stadt, würde man sonst nichts sehen, also dorthin scrollen.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ track }) => {
    const view = track(() => state.view);
    track(() => state.sel);
    if (view !== 'neu' && view !== 'stadt') return;
    // Erst nach dem Rendern, damit das Formular schon im DOM steht.
    requestAnimationFrame(() => {
      if (window.matchMedia(MOBILE_QUERY).matches) {
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        aside.value?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
      }
      if (view === 'neu') document.getElementById('n-name')?.focus({ preventScroll: true });
    });
  });

  return (
    <aside class="side" ref={aside}>
      <div class="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.v}
            role="tab"
            type="button"
            aria-selected={state.view === t.v}
            onClick$={() => setView(state, t.v)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div class="pane" id="pane">
        {state.view === 'rat' && <Council state={state} />}
        {state.view === 'chronik' && <Chronicle state={state} />}
        {state.view === 'neu' && <NewCity state={state} />}
        {state.view === 'stadt' && <CityPanel state={state} />}
      </div>
    </aside>
  );
});

const Council = component$<{ state: RealmState }>(({ state }) => {
  /** Berater, dessen Profil gerade offen ist. */
  const shown = useSignal<string | null>(null);
  const dialog = useSignal<HTMLDialogElement>();

  if (!state.loaded) return <p class="muted">Der Rat versammelt sich …</p>;
  const profile = shown.value ? PROFILES[shown.value] : undefined;
  return (
    <>
      {advisors(state.projects).map((a) => (
        <div key={a.key} class="adv">
          <button
            type="button"
            class="port"
            style={`--mood:${MOOD_VAR[a.mood]}`}
            aria-label={`Profil von ${a.name}`}
            aria-haspopup="dialog"
            onClick$={() => {
              shown.value = a.key;
              dialog.value?.showModal();
            }}
          >
            <Portrait k={a.key} mono={a.mono} />
          </button>
          <div>
            <h3>
              {a.name}
              <small>{a.role}</small>
            </h3>
            <p>
              {a.before}
              {a.link && (
                <button
                  class="linkbtn"
                  type="button"
                  onClick$={() => selectCity(state, a.link!.id)}
                >
                  {a.link.name}
                </button>
              )}
              {a.after}
            </p>
          </div>
        </div>
      ))}

      <dialog
        ref={dialog}
        class="profile"
        aria-labelledby="profile-name"
        onClose$={() => (shown.value = null)}
        onClick$={(ev, el) => {
          // Klick auf den abgedunkelten Hintergrund schließt das Profil.
          if (ev.target === el) el.close();
        }}
      >
        {shown.value && profile && (
          <div class="profile-body">
            <div class="profile-pic">
              <Portrait k={shown.value} mono={profile.name[0]} square />
            </div>
            <div class="profile-text">
              <small>{profile.role}</small>
              <h2 id="profile-name">{profile.name}</h2>
              <blockquote>„{profile.quote}“</blockquote>
              {profile.bio.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
              <h3>Worauf {profile.name.split(' ').pop()} achtet</h3>
              <p>{profile.watches}</p>
              <button class="btn ghost sm" type="button" onClick$={() => dialog.value?.close()}>
                Schließen
              </button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
});

const Chronicle = component$<{ state: RealmState }>(({ state }) => {
  if (!state.chronicle.length) {
    return (
      <p class="muted">
        Noch keine Einträge. Jeder erledigte Meilenstein, jede Gründung und jeder Aufstieg landet
        hier.
      </p>
    );
  }
  return (
    <ol class="chron">
      {state.chronicle.slice(0, 60).map((c) => (
        <li key={c.id}>
          <time>
            {new Date(c.ts).toLocaleDateString('de-DE', {
              day: '2-digit',
              month: '2-digit',
            })}
          </time>
          <div>
            <span class="dot" style={`background:${c.cat ? CATS[c.cat].c : 'var(--muted)'}`} />
            {c.text}
          </div>
        </li>
      ))}
    </ol>
  );
});

const NewCity = component$<{ state: RealmState }>(({ state }) => {
  const name = useSignal('');
  const cat = useSignal<CategoryKey>('code');
  const status = useSignal<Status>('aktiv');
  const ms = useSignal('');
  return (
    <form
      preventdefault:submit
      onSubmit$={() =>
        createProject(state, {
          name: name.value,
          cat: cat.value,
          status: status.value,
          milestones: ms.value,
        })
      }
    >
      <h2 class="pane-title">Neue Stadt gründen</h2>
      <label class="f" for="n-name">
        Projektname
      </label>
      <input
        class="inp"
        id="n-name"
        required
        maxLength={60}
        placeholder="z. B. Fotobuch 2026"
        bind:value={name}
      />
      <label class="f" for="n-cat">
        Provinz
      </label>
      <select
        class="inp"
        id="n-cat"
        value={cat.value}
        onChange$={(_, el) => (cat.value = el.value as CategoryKey)}
      >
        {CATEGORY_KEYS.map((k) => (
          <option key={k} value={k}>
            {CATS[k].n}
          </option>
        ))}
      </select>
      <label class="f" for="n-st">
        Status
      </label>
      <select
        class="inp"
        id="n-st"
        value={status.value}
        onChange$={(_, el) => (status.value = el.value as Status)}
      >
        <option value="aktiv">Aktiv – sofort gründen</option>
        <option value="idee">Idee – erst mal im Nebel</option>
        <option value="pausiert">Pausiert</option>
      </select>
      <label class="f" for="n-ms">
        Meilensteine (einer pro Zeile)
      </label>
      <textarea
        class="inp"
        id="n-ms"
        placeholder={'Konzept schreiben\nPrototyp bauen\nVeröffentlichen'}
        bind:value={ms}
      />
      <div class="row gap-top">
        <button class="btn" type="submit">
          Gründen
        </button>
      </div>
    </form>
  );
});

const CityPanel = component$<{ state: RealmState }>(({ state }) => {
  const newMs = useSignal('');
  const p = state.projects.find((x) => x.id === state.sel);
  if (!p) return <p class="muted">Diese Stadt gibt es nicht mehr.</p>;
  const id = p.id;
  const P = progress(p);
  const L = level(p);
  const col = CATS[p.cat].c;
  const ago = daysAgo(p.last);
  const allDone = p.ms.length > 0 && p.ms.every((m) => m.done) && p.status !== 'fertig';

  return (
    <div class="city">
      <div class="row between">
        <button class="linkbtn" type="button" onClick$={() => setView(state, 'rat')}>
          ← Ratssaal
        </button>
        <span class="lvl" style={`color:${col}`}>
          {CATS[p.cat].n}
        </span>
      </div>
      <h2>{p.name}</h2>
      <div class="lvl">
        {LEVELS[L]} · {STAT[p.status]} · zuletzt vor {ago} {ago === 1 ? 'Tag' : 'Tagen'}
      </div>
      <div class="bar">
        <div style={`width:${P}%`} />
      </div>
      <div class="pct">
        {P} %{L > 0 && L < 5 ? ` · nächste Stufe bei ${L * 20} %` : ''}
      </div>

      {allDone && (
        <div class="banner gap-top">
          <span>Alle Meilensteine erreicht.</span>
          <button class="btn sm" type="button" onClick$={() => setStatus(state, id, 'fertig')}>
            Zum Weltwunder erklären
          </button>
        </div>
      )}

      <span class="f">Status</span>
      <div class="seg">
        {(Object.keys(STAT) as Status[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={p.status === k}
            onClick$={() => setStatus(state, id, k)}
          >
            {STAT[k]}
          </button>
        ))}
      </div>

      <span class="f">Meilensteine</span>
      <ul class="ms">
        {p.ms.length === 0 && <li class="none">Noch keine Meilensteine.</li>}
        {p.ms.map((m) => (
          <li key={m.id} class={{ done: m.done }}>
            <input
              type="checkbox"
              checked={m.done}
              aria-label={m.t}
              onChange$={(_, el) => toggleMilestone(state, id, m.id, el.checked)}
            />
            <span>{m.t}</span>
            <button
              class="x"
              type="button"
              aria-label="Meilenstein löschen"
              onClick$={() => removeMilestone(state, id, m.id)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        class="row nowrap gap-top-sm"
        preventdefault:submit
        onSubmit$={() => {
          addMilestone(state, id, newMs.value);
          newMs.value = '';
        }}
      >
        <input
          class="inp"
          id="ms-new"
          placeholder="Neuer Meilenstein"
          maxLength={120}
          bind:value={newMs}
        />
        <button class="btn ghost sm" type="submit">
          Hinzufügen
        </button>
      </form>

      {p.ms.length === 0 && p.status !== 'fertig' && (
        <>
          <label class="f" for="pr">
            Fortschritt ohne Meilensteine: {P} %
          </label>
          <input
            type="range"
            id="pr"
            class="range"
            min="0"
            max="100"
            step="5"
            value={P}
            onChange$={(_, el) => setManualProgress(state, id, Number(el.value))}
          />
        </>
      )}

      <label class="f" for="c-name">
        Name
      </label>
      <input
        class="inp"
        id="c-name"
        value={p.name}
        maxLength={60}
        onChange$={(_, el) => {
          const v = el.value.trim();
          if (v) updateFields(state, id, { name: v });
        }}
      />
      <label class="f" for="c-cat">
        Provinz
      </label>
      <select
        class="inp"
        id="c-cat"
        value={p.cat}
        onChange$={(_, el) => updateFields(state, id, { cat: el.value as CategoryKey })}
      >
        {CATEGORY_KEYS.map((k) => (
          <option key={k} value={k}>
            {CATS[k].n}
          </option>
        ))}
      </select>
      <label class="f" for="c-note">
        Notizen
      </label>
      <textarea
        class="inp"
        id="c-note"
        maxLength={2000}
        value={p.note}
        onChange$={(_, el) => updateFields(state, id, { note: el.value })}
      />

      <div class="row gap-top">
        {state.confirmDel ? (
          <>
            <span>Stadt wirklich aufgeben?</span>
            <button class="btn danger sm" type="button" onClick$={() => deleteProject(state, id)}>
              Ja, löschen
            </button>
            <button class="btn ghost sm" type="button" onClick$={() => (state.confirmDel = false)}>
              Nein
            </button>
          </>
        ) : (
          <button class="btn danger sm" type="button" onClick$={() => (state.confirmDel = true)}>
            Stadt aufgeben
          </button>
        )}
      </div>
    </div>
  );
});
