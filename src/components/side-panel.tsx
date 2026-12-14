import { $, component$, useSignal, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState, RepoCheck } from '../lib/actions';
import {
  addMilestone,
  addNeed,
  addRepoMilestone,
  canWrite,
  checkRepo,
  createProject,
  deleteProject,
  foundElsewhere,
  moveProject,
  removeMilestone,
  renameMilestone,
  removeNeed,
  selectCity,
  setManualProgress,
  setSeaTopic,
  setStatus,
  setView,
  syncProject,
  toggleMilestone,
  unlinkRepo,
  linkRepo,
  updateFields,
} from '../lib/actions';
import { CATEGORY_KEYS, CATS, LEVELS, STAT, advisors, daysAgo, level, progress } from '../lib/game';
import { PROFILES } from '../lib/profiles';
import { currentRealm, listRealms, realmHref } from '../lib/realms';
import type { RealmInfo } from '../lib/realms';
import {
  KIND_NAME,
  milestoneWebUrl,
  milestonesWebUrl,
  parseRepoUrl,
  repoLabel,
  repoWebUrl,
} from '../lib/repo';
import type { Server } from '../lib/repo';
import type { CategoryKey, Project, Status, View } from '../lib/types';
import { MS_TEXT_MAX, SEA_MAX } from '../lib/storage';
import type { Seaway } from '../lib/world';
import { cityHref, nameKey, seaKeys, seaSummary, seawaysOf } from '../lib/world';
import { ExternalLink } from './external-link';
import { Portrait } from './portraits';
import { isDone, needCandidates, neededBy, needsOf, waitingFor } from '../lib/roads';
import { RepoToken } from './repo-token';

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
            data-tour={t.v === 'neu' ? 'gruenden' : undefined}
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
  // Umschalten lohnt nur mit aktiven Städten; ein gesetzter Filter lässt sich immer lösen.
  const canFilter =
    !!state.onlyActive || state.projects.some((p) => p.status === 'aktiv' && p.q != null);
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
          <div
            class={{ 'adv-filter': a.key === 'fokus' && canFilter }}
            title={
              a.key === 'fokus' && canFilter
                ? state.onlyActive
                  ? 'Klicken, um alle Städte zu zeigen'
                  : 'Klicken, um nur aktive Städte zu zeigen'
                : undefined
            }
            onClick$={(ev) => {
              if (a.key !== 'fokus' || !canFilter) return;
              // Der Link auf eine Stadt soll die Stadt öffnen, nicht den Filter umschalten.
              if ((ev.target as Element).closest('.linkbtn, .filter-toggle')) return;
              state.onlyActive = !state.onlyActive;
            }}
          >
            <h3>
              {a.name}
              <small>{a.role}</small>
              {a.key === 'fokus' && canFilter && (
                <button
                  type="button"
                  class="filter-toggle"
                  aria-pressed={!!state.onlyActive}
                  onClick$={() => (state.onlyActive = !state.onlyActive)}
                >
                  {state.onlyActive ? 'Alle zeigen' : 'Nur aktive'}
                </button>
              )}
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
            {a.key === 'fokus' && state.onlyActive && (
              <p class="muted filter-note">Die Karte zeigt nur aktive Städte.</p>
            )}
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
            {c.by && (
              <span class="by" title={`Geändert von ${c.by}`}>
                KI
              </span>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
});

type ImportMode = 'link' | 'copy' | 'none';

const NewCity = component$<{ state: RealmState }>(({ state }) => {
  const name = useSignal('');
  const cat = useSignal<CategoryKey>('code');
  const status = useSignal<Status>('aktiv');
  const ms = useSignal('');
  const repoUrl = useSignal('');
  /** Ergebnis der letzten Prüfung, samt der geprüften Adresse. */
  const found = useSignal<(RepoCheck & { url: string }) | null>(null);
  const checking = useSignal(false);
  const mode = useSignal<ImportMode>('link');

  /** Prüft die Adresse, wenn sie sich seit der letzten Prüfung geändert hat. Liefert true, wenn neu geprüft wurde. */
  const check = $(async () => {
    const url = repoUrl.value.trim();
    if (!url) {
      found.value = null;
      return false;
    }
    // Nach einem Fehler neu prüfen (vielleicht ist inzwischen ein Token da).
    if ((found.value?.url === url && found.value.ok) || checking.value) return false;
    checking.value = true;
    const res = await checkRepo(url);
    checking.value = false;
    // Inzwischen weitergetippt: Ergebnis gehört nicht mehr zur Adresse.
    if (repoUrl.value.trim() !== url) return false;
    found.value = { ...res, url };
    mode.value = 'link';
    if (res.ok && !name.value.trim()) name.value = res.where.name;
    return true;
  });

  const hit = found.value?.ok && found.value.url === repoUrl.value.trim() ? found.value : null;
  // Server der eingetippten Adresse: Den Token gibt es gleich dazu, ohne erst zu prüfen.
  const typed = parseRepoUrl(repoUrl.value);
  const typedServer: Server | null = typed ? { kind: typed.kind, origin: typed.origin } : null;
  // Nicht lesbar: vielleicht privat. Dann das Token-Feld gleich offen zeigen.
  const failed = !!found.value && !found.value.ok && found.value.url === repoUrl.value.trim();
  const n = hit ? hit.remote.milestones.length : 0;
  const reached = hit ? hit.remote.milestones.filter((m) => m.done).length : 0;

  return (
    <form
      preventdefault:submit
      onSubmit$={async () => {
        // Neue Adresse: erst zeigen, was im Repo steht, dann bewusst gründen.
        if (await check()) return;
        const f = found.value;
        if (repoUrl.value.trim() && !f?.ok) return;
        createProject(state, {
          name: name.value,
          cat: cat.value,
          status: status.value,
          milestones: ms.value,
          repo:
            f?.ok && mode.value !== 'none'
              ? { where: f.where, remote: f.remote, mode: mode.value }
              : undefined,
        });
      }}
    >
      <h2 class="pane-title">Neue Stadt gründen</h2>
      <label class="f" for="n-repo">
        Repository (optional)
      </label>
      <div class="row nowrap" data-tour="repo">
        <input
          class="inp"
          id="n-repo"
          placeholder="besitzer/repo oder Gitea-Adresse"
          maxLength={300}
          bind:value={repoUrl}
          onChange$={() => check()}
        />
        <button
          class="btn ghost sm"
          type="button"
          disabled={checking.value || !repoUrl.value.trim()}
          onClick$={() => check()}
        >
          {checking.value ? 'Prüfe …' : 'Prüfen'}
        </button>
      </div>
      {failed && (
        <p class="hint bad" role="alert">
          {found.value!.ok ? '' : found.value!.error}
        </p>
      )}
      {typedServer && (
        <RepoToken
          key={typedServer.origin}
          state={state}
          server={typedServer}
          open={failed && state.tokens?.logins[typedServer.origin] == null}
          compact
          onSaved$={$(() => check())}
        />
      )}
      {hit && (
        <div class="repo-found" role="status">
          <p>
            <b>{repoLabel(hit.where)}</b> ({KIND_NAME[hit.where.kind]}):{' '}
            {n === 0
              ? 'keine Meilensteine.'
              : `${n} ${n === 1 ? 'Meilenstein' : 'Meilensteine'}, davon ${reached} erreicht.`}
            {hit.remote.archived && ' Das Repo ist archiviert.'}
          </p>
          {n > 0 && (
            <ul class="found-ms">
              {hit.remote.milestones.slice(0, 5).map((m) => (
                <li key={m.remote} class={{ done: m.done }}>
                  {m.done ? '✓ ' : '○ '}
                  {m.t}
                </li>
              ))}
              {n > 5 && <li class="muted">… und {n - 5} weitere</li>}
            </ul>
          )}
          <fieldset class="opts">
            <legend class="sr-only">Was soll mit dem Repo passieren?</legend>
            {(
              [
                [
                  'link',
                  n > 0 ? `Verbinden und ${n} übernehmen` : 'Mit dem Repo verbinden',
                  'Gepflegt im Repo, abgeglichen beim Öffnen. Auch Aktivität und Archivierung kommen an.',
                ],
                ...(n > 0
                  ? [
                      [
                        'copy',
                        'Einmalig kopieren',
                        'Als eigene Meilensteine, hier abhakbar. Keine Verbindung zum Repo.',
                      ],
                    ]
                  : []),
                ['none', n > 0 ? 'Nicht übernehmen' : 'Nicht verbinden', ''],
              ] as [ImportMode, string, string][]
            ).map(([v, label, help]) => (
              <label key={v}>
                <input
                  type="radio"
                  name="n-import"
                  value={v}
                  checked={mode.value === v}
                  onChange$={() => (mode.value = v)}
                />
                <span>
                  {label}
                  {help && <small>{help}</small>}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      )}

      <label class="f" for="n-name">
        Projektname
      </label>
      <input
        class="inp"
        id="n-name"
        data-tour="name"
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
          <option key={k} value={k} selected={k === cat.value}>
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
        <option value="aktiv" selected={status.value === 'aktiv'}>
          Aktiv – sofort gründen
        </option>
        <option value="idee" selected={status.value === 'idee'}>
          Idee – erst mal im Nebel
        </option>
        <option value="pausiert" selected={status.value === 'pausiert'}>
          Pausiert
        </option>
      </select>

      <label class="f" for="n-ms">
        {hit && mode.value !== 'none' && n > 0
          ? 'Weitere eigene Meilensteine (einer pro Zeile)'
          : 'Meilensteine (einer pro Zeile)'}
      </label>
      <textarea
        class="inp"
        id="n-ms"
        placeholder={'Konzept schreiben\nPrototyp bauen\nVeröffentlichen'}
        bind:value={ms}
      />
      <div class="row gap-top">
        <button class="btn" type="submit" disabled={checking.value}>
          Gründen
        </button>
      </div>
    </form>
  );
});

const CityPanel = component$<{ state: RealmState }>(({ state }) => {
  const newMs = useSignal('');
  /** Neue Meilensteine einer verknüpften Stadt im Repo anlegen (nur mit Token). */
  const msInRepo = useSignal(true);
  /** Andere Reiche zum Umsiedeln; null, solange die Auswahl zu ist. */
  const moveTo = useSignal<RealmInfo[] | null>(null);
  const target = useSignal('');
  const moveBox = useSignal<HTMLElement>();
  /** Meilenstein, dessen Text gerade bearbeitet wird, und der Text im Feld. */
  const editMs = useSignal<string | null>(null);
  const editText = useSignal('');
  const editBox = useSignal<HTMLInputElement>();

  // Das Feld zum Umbenennen erscheint erst nach dem Klick: dann fokussieren und markieren.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ track }) => {
    if (!track(() => editMs.value)) return;
    const el = editBox.value;
    el?.focus();
    // Nur markieren, solange noch nichts getippt wurde.
    if (el && el.value === editText.value) el.select();
  });

  // Die Auswahl erscheint unten in der Seitenleiste: dorthin scrollen und die Liste fokussieren.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ track }) => {
    if (!track(() => !!moveTo.value)) return;
    requestAnimationFrame(() => {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      moveBox.value?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'nearest' });
      moveBox.value?.querySelector<HTMLElement>('select, button')?.focus({ preventScroll: true });
    });
  });
  const p = state.projects.find((x) => x.id === state.sel);
  if (!p) return <p class="muted">Diese Stadt gibt es nicht mehr.</p>;
  const id = p.id;
  const P = progress(p);
  const L = level(p);
  const col = CATS[p.cat].c;
  const ago = daysAgo(p.last);
  const allDone = p.ms.length > 0 && p.ms.every((m) => m.done) && p.status !== 'fertig';
  const ways = seawaysOf(p, state.sea ?? []);
  const waiting = waitingFor(p, state.projects);
  /** Mit Token: verknüpfte Meilensteine lassen sich hier im Repo ändern. */
  const writable = canWrite(state, p.repo);
  const syncBusy = state.syncing.includes(id);
  const toRepo = writable && msInRepo.value;
  const adding = (state.writing ?? []).includes(id);
  const saveName = $((msId: string) => {
    // Escape hat schon abgebrochen; das Feld verschwindet danach und meldet noch blur.
    if (editMs.value !== msId) return;
    editMs.value = null;
    if (editText.value.trim()) renameMilestone(state, id, msId, editText.value);
  });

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

      {waiting.length > 0 && p.status !== 'fertig' && (
        <p class="waits gap-top-sm">
          Wartet auf{' '}
          {waiting.map((w, i) => (
            <span key={w.id}>
              {i > 0 && ', '}
              <button class="linkbtn" type="button" onClick$={() => selectCity(state, w.id)}>
                {w.name}
              </button>
            </span>
          ))}
        </p>
      )}

      {ways.length > 0 && (
        <>
          <nav class="seaways gap-top-sm" aria-label="Seewege in andere Reiche">
            <span class="seaways-h">Seeweg nach</span>
            {ways.map((w) => (
              <a
                key={`${w.realm}:${w.id}`}
                class="seaway"
                href={cityHref(w.slug, w.id)}
                title={
                  w.via === 'repo'
                    ? `${w.name} in ${w.realmName}, gleiches Repo ${w.repo}`
                    : `${w.name} in ${w.realmName}`
                }
              >
                {w.realmName}
                {nameKey(w.name) !== nameKey(p.name) && <small> · {w.name}</small>} →
              </a>
            ))}
          </nav>
          <SeaTotal p={p} ways={ways} />
        </>
      )}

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
        {p.ms.map((m) => {
          const linked = m.remote != null && p.repo;
          const pending = (state.writing ?? []).includes(m.id);
          const locked = !!linked && (!writable || pending || syncBusy);
          const meta = [
            m.due && !m.done && `fällig ${shortDate(m.due)}`,
            m.openIssues && `${m.openIssues} offen`,
          ].filter(Boolean);
          return (
            <li key={m.id} class={{ done: m.done, linked: !!linked, locked }}>
              <input
                type="checkbox"
                checked={m.done}
                disabled={locked}
                aria-label={m.t}
                aria-busy={pending || undefined}
                title={
                  linked
                    ? writable
                      ? `Ändert den Meilenstein auf ${KIND_NAME[p.repo!.kind]}`
                      : `Wird auf ${KIND_NAME[p.repo!.kind]} gepflegt. Mit Token hier abhakbar.`
                    : undefined
                }
                onChange$={(_, el) => toggleMilestone(state, id, m.id, el.checked)}
              />
              {editMs.value === m.id ? (
                <input
                  ref={editBox}
                  class="inp ms-edit"
                  value={editText.value}
                  maxLength={MS_TEXT_MAX}
                  aria-label={`„${m.t}“ umbenennen`}
                  onInput$={(_, el) => (editText.value = el.value)}
                  onKeyDown$={(e) => {
                    if (e.key === 'Enter') void saveName(m.id);
                    else if (e.key === 'Escape') editMs.value = null;
                  }}
                  onBlur$={() => saveName(m.id)}
                />
              ) : linked ? (
                <span>{m.t}</span>
              ) : (
                <button
                  class="ms-t"
                  type="button"
                  title="Zum Umbenennen klicken"
                  onClick$={() => {
                    editText.value = m.t;
                    editMs.value = m.id;
                  }}
                >
                  {m.t}
                </button>
              )}
              {meta.length > 0 && <small class="ms-meta">{meta.join(' · ')}</small>}
              {!linked && (
                <button
                  class="x"
                  type="button"
                  aria-label="Meilenstein löschen"
                  onClick$={() => removeMilestone(state, id, m.id)}
                >
                  ×
                </button>
              )}
              {linked && (
                // Löschen und Umbenennen geht nur im Repo: dorthin führen.
                <ExternalLink
                  class="x"
                  href={milestoneWebUrl(p.repo!, m.remote!)}
                  aria-label={`„${m.t}“ auf ${KIND_NAME[p.repo!.kind]} öffnen`}
                  title={`Auf ${KIND_NAME[p.repo!.kind]} öffnen, dort bearbeiten oder löschen`}
                >
                  ↗
                </ExternalLink>
              )}
            </li>
          );
        })}
      </ul>
      <form
        class="row nowrap gap-top-sm"
        preventdefault:submit
        onSubmit$={async () => {
          const t = newMs.value;
          if (toRepo) {
            if (!t.trim()) return;
            await addRepoMilestone(state, id, t);
            // Fehlgeschlagen: Text stehen lassen, damit man es noch einmal versuchen kann.
            if (state.projects.find((x) => x.id === id)?.ms.some((m) => m.t === t.trim())) {
              newMs.value = '';
            }
            return;
          }
          addMilestone(state, id, t);
          newMs.value = '';
        }}
      >
        <input
          class="inp"
          id="ms-new"
          placeholder={
            toRepo
              ? `Neuer Meilenstein auf ${KIND_NAME[p.repo!.kind]}`
              : p.repo
                ? 'Eigener Meilenstein (nur hier)'
                : 'Neuer Meilenstein'
          }
          maxLength={120}
          bind:value={newMs}
        />
        <button class="btn ghost sm" type="submit" disabled={toRepo && adding}>
          {toRepo && adding ? 'Lege an …' : 'Hinzufügen'}
        </button>
      </form>
      {writable && (
        <label class="check gap-top-sm">
          <input
            type="checkbox"
            checked={msInRepo.value}
            onChange$={(_, el) => (msInRepo.value = el.checked)}
          />
          <span>Im Repo anlegen</span>
        </label>
      )}

      <RoadSection state={state} p={p} />

      <RepoSection state={state} p={p} />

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
          <option key={k} value={k} selected={k === p.cat}>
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

      <SeaSection state={state} p={p} />

      {moveTo.value ? (
        <div class="move gap-top" ref={moveBox}>
          {moveTo.value.length ? (
            <>
              <label class="f" for="c-move">
                Umsiedeln nach
              </label>
              <select
                class="inp"
                id="c-move"
                value={target.value}
                onChange$={(_, el) => (target.value = el.value)}
              >
                {moveTo.value.map((r) => (
                  <option key={`r:${r.id}`} value={r.id} selected={r.id === target.value}>
                    {r.name}
                  </option>
                ))}
              </select>
              <p class="hint">
                Meilensteine, Notizen und das verknüpfte Repo kommen mit. Hier verschwindet die
                Stadt, die Chronik behält ihre Geschichte.
              </p>
            </>
          ) : (
            <p class="hint">
              Es gibt noch kein anderes Reich. Lege oben über den Namen des Reichs eins an.
            </p>
          )}
          <span class="row">
            {moveTo.value.length > 0 && (
              <button
                class="btn sm"
                type="button"
                onClick$={() => {
                  const r = moveTo.value?.find((x) => x.id === target.value);
                  if (!r) return;
                  const to = { id: r.id, name: r.name, href: realmHref(r.slug) };
                  if (moveProject(state, id, to, currentRealm().name)) moveTo.value = null;
                }}
              >
                Umsiedeln
              </button>
            )}
            <button class="btn ghost sm" type="button" onClick$={() => (moveTo.value = null)}>
              Abbrechen
            </button>
          </span>
        </div>
      ) : null}

      <div class="row gap-top">
        {!state.confirmDel && !moveTo.value && (
          <button
            class="btn ghost sm"
            type="button"
            onClick$={() => {
              const others = listRealms().filter((r) => r.id !== currentRealm().id);
              moveTo.value = others;
              target.value = others[0]?.id ?? '';
            }}
          >
            In anderes Reich umsiedeln
          </button>
        )}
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

/** Zusammen über alle Reiche, die ein Seeweg verbindet. */
const SeaTotal = ({ p, ways }: { p: Project; ways: Seaway[] }) => {
  const t = seaSummary(p, ways);
  const ago = daysAgo(t.last);
  const when = ago === 0 ? 'heute' : `vor ${ago} ${ago === 1 ? 'Tag' : 'Tagen'}`;
  return (
    <p class="sea-total">
      Zusammen {t.total > 0 ? `${t.done} von ${t.total} Meilensteinen in ` : 'in '}
      {t.realms} Reichen · zuletzt {when} {t.lastIn ? `in ${t.lastIn}` : 'hier'}
    </p>
  );
};

/** Seewege einstellen (automatisch, eigenes Thema, verbinden, keine) und dieselbe Stadt in
 * einem anderen Reich gründen. */
const SeaSection = component$<{ state: RealmState; p: Project }>(({ state, p }) => {
  /** Reiche zum Gründen; null, solange die Auswahl zu ist. */
  const targets = useSignal<RealmInfo[] | null>(null);
  const target = useSignal('');
  const box = useSignal<HTMLElement>();
  const id = p.id;

  // Die Auswahl erscheint unten in der Seitenleiste: dorthin scrollen und fokussieren.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ track }) => {
    if (!track(() => !!targets.value)) return;
    requestAnimationFrame(() => {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      box.value?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'nearest' });
      box.value?.querySelector<HTMLElement>('select, button')?.focus({ preventScroll: true });
    });
  });
  const others = state.sea ?? [];
  const ways = seawaysOf(p, others);
  const linked = new Set(ways.map((w) => `${w.realm}:${w.id}`));
  // Verbinden mit Städten, die noch keinen Seeweg hierher haben und selbst welche wollen.
  const candidates = others.filter((c) => c.sea !== '' && !linked.has(`${c.realm}:${c.id}`));
  const mode = p.sea == null ? 'auto' : p.sea === '' ? 'aus' : 'thema';

  return (
    <div class="sea-set">
      <label class="f" for="c-sea">
        Seewege
      </label>
      <select
        class="inp"
        id="c-sea"
        onChange$={(_, el) => {
          const v = el.value;
          if (v === 'auto') setSeaTopic(state, id, undefined);
          else if (v === 'aus') setSeaTopic(state, id, '');
          else if (v === 'thema') setSeaTopic(state, id, p.sea || p.name);
          else {
            const c = others.find((x) => `c:${x.realm}:${x.id}` === v);
            if (c) setSeaTopic(state, id, seaKeys(c).label);
          }
        }}
      >
        <option value="auto" selected={mode === 'auto'}>
          {`Automatisch: gleicher Name${p.repo ? ' oder Repo' : ''}`}
        </option>
        <option value="thema" selected={mode === 'thema'}>
          Eigenes Thema
        </option>
        <option value="aus" selected={mode === 'aus'}>
          Keine Seewege
        </option>
        {candidates.length > 0 && (
          <optgroup label="Verbinden mit">
            {candidates.map((c) => (
              <option key={`${c.realm}:${c.id}`} value={`c:${c.realm}:${c.id}`}>
                {`${c.realmName} · ${c.name}`}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {mode === 'thema' && (
        <input
          class="inp gap-top-sm"
          id="c-sea-topic"
          aria-label="Thema des Seewegs"
          value={p.sea}
          maxLength={SEA_MAX}
          onChange$={(_, el) => setSeaTopic(state, id, el.value.trim() || undefined)}
        />
      )}
      <p class="hint">
        {mode === 'aus'
          ? 'Diese Stadt ist mit keinem anderen Reich verbunden, auch nicht über das Repo.'
          : mode === 'thema'
            ? 'Verbunden mit Städten, die so heißen oder dasselbe Thema haben' +
              (p.repo ? ', und über das Repo.' : '.')
            : 'Verbunden mit gleichnamigen Städten in anderen Reichen' +
              (p.repo ? ' und mit Städten am selben Repo.' : '.')}
      </p>

      {targets.value ? (
        <div class="move" ref={box}>
          {targets.value.length ? (
            <>
              <label class="f" for="c-found">
                Auch gründen in
              </label>
              <select class="inp" id="c-found" onChange$={(_, el) => (target.value = el.value)}>
                {targets.value.map((r) => (
                  <option key={`f:${r.id}`} value={r.id} selected={r.id === target.value}>
                    {r.name}
                  </option>
                ))}
              </select>
              <p class="hint">
                Name, Provinz{p.repo ? ', Repo' : ''} und Thema kommen mit. Eigene Meilensteine und
                Notizen bleiben hier.
              </p>
            </>
          ) : (
            <p class="hint">
              {mode === 'aus'
                ? 'Diese Stadt hat keine Seewege. Stell oben erst „Automatisch“ oder ein Thema ein.'
                : 'In jedem anderen Reich gibt es diese Stadt schon, oder es gibt noch kein anderes Reich.'}
            </p>
          )}
          <span class="row">
            {targets.value.length > 0 && (
              <button
                class="btn sm"
                type="button"
                onClick$={() => {
                  const r = targets.value?.find((x) => x.id === target.value);
                  if (!r) return;
                  if (foundElsewhere(state, id, r, currentRealm().name)) targets.value = null;
                }}
              >
                Gründen
              </button>
            )}
            <button class="btn ghost sm" type="button" onClick$={() => (targets.value = null)}>
              Abbrechen
            </button>
          </span>
        </div>
      ) : (
        <button
          class="btn ghost sm"
          type="button"
          onClick$={() => {
            const has = new Set(ways.map((w) => w.realm));
            const free =
              mode === 'aus'
                ? []
                : listRealms().filter((r) => r.id !== currentRealm().id && !has.has(r.id));
            targets.value = free;
            target.value = free[0]?.id ?? '';
          }}
        >
          Auch in anderem Reich gründen
        </button>
      )}
    </div>
  );
});

const shortDate = (t: number) =>
  new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });

function since(t: number, now = Date.now()) {
  const min = Math.max(0, Math.round((now - t) / 60_000));
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} Min.`;
  const h = Math.round(min / 60);
  if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24);
  return `vor ${d} ${d === 1 ? 'Tag' : 'Tagen'}`;
}

/** Straßen: was diese Stadt braucht, wer sie braucht, und eine neue Straße bauen. */
const RoadSection = component$<{ state: RealmState; p: Project }>(({ state, p }) => {
  const pick = useSignal('');
  const id = p.id;
  const needs = needsOf(p, state.projects);
  const users = neededBy(p, state.projects);
  const cand = needCandidates(p, state.projects);
  if (!needs.length && !users.length && !cand.length) return null;

  return (
    <>
      <span class="f">Straßen</span>
      {needs.length > 0 && (
        <div class="roads">
          <span class="roads-h">Braucht</span>
          {needs.map((n) => (
            <span key={n.id} class={{ 'road-chip': true, 'done': isDone(n) }}>
              <button
                class="linkbtn"
                type="button"
                title={isDone(n) ? `${n.name} ist fertig` : `${n.name} ist noch nicht fertig`}
                onClick$={() => selectCity(state, n.id)}
              >
                {n.name}
              </button>
              {isDone(n) && (
                <span class="road-done" aria-label="fertig">
                  ✓
                </span>
              )}
              <button
                class="x"
                type="button"
                aria-label={`Straße von ${n.name} abreißen`}
                title="Straße abreißen"
                onClick$={() => removeNeed(state, id, n.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {users.length > 0 && (
        <div class="roads">
          <span class="roads-h">Gebraucht von</span>
          {users.map((u) => (
            <span key={u.id} class="road-chip">
              <button class="linkbtn" type="button" onClick$={() => selectCity(state, u.id)}>
                {u.name}
              </button>
            </span>
          ))}
        </div>
      )}
      {cand.length > 0 && (
        <form
          class="row nowrap gap-top-sm road-add"
          preventdefault:submit
          onSubmit$={() => {
            if (!pick.value) return;
            addNeed(state, id, pick.value);
            pick.value = '';
          }}
        >
          <select
            class="inp"
            aria-label="Diese Stadt braucht …"
            value={pick.value}
            onChange$={(_, el) => (pick.value = el.value)}
          >
            <option value="" selected={pick.value === ''}>
              Braucht …
            </option>
            {cand.map((c) => (
              <option key={c.id} value={c.id} selected={c.id === pick.value}>
                {c.name}
              </option>
            ))}
          </select>
          <button class="btn ghost sm" type="submit" disabled={!pick.value}>
            Straße bauen
          </button>
        </form>
      )}
      <p class="hint">
        Braucht dieses Projekt ein anderes, führt von dort eine Straße hierher. Gestrichelt, bis das
        andere fertig ist.
      </p>
    </>
  );
});

const RepoSection = component$<{ state: RealmState; p: Project }>(({ state, p }) => {
  const url = useSignal('');
  const id = p.id;
  const busy = state.syncing.includes(id);

  if (!p.repo) {
    return (
      <>
        <label class="f" for="repo-url">
          Repository
        </label>
        <form
          class="row nowrap"
          preventdefault:submit
          onSubmit$={async () => {
            const v = url.value;
            url.value = '';
            await linkRepo(state, id, v);
          }}
        >
          <input
            class="inp"
            id="repo-url"
            placeholder="besitzer/repo oder Gitea-Adresse"
            maxLength={300}
            bind:value={url}
          />
          <button class="btn ghost sm" type="submit" disabled={busy}>
            Verbinden
          </button>
        </form>
        <p class="hint">
          Repos auf GitHub oder Gitea. Die Meilensteine von dort erscheinen hier und werden beim
          Öffnen abgeglichen. Private Repos brauchen einen Token, den du nach dem Verbinden
          hinterlegst.
        </p>
      </>
    );
  }

  const r = p.repo;
  const facts = [
    KIND_NAME[r.kind],
    r.syncedAt ? `abgeglichen ${since(r.syncedAt)}` : 'noch nicht abgeglichen',
    r.pushedAt && `letzte Änderung ${since(r.pushedAt)}`,
    r.openIssues && `${r.openIssues} offene Issues`,
    r.archived && 'archiviert',
  ].filter(Boolean);

  return (
    <>
      <span class="f">Repository</span>
      <div class="repo">
        <ExternalLink href={repoWebUrl(r)}>{repoLabel(r)}</ExternalLink>
        <small>{facts.join(' · ')}</small>
        <div class="row gap-top-sm">
          <button
            class="btn ghost sm"
            type="button"
            disabled={busy}
            onClick$={() => syncProject(state, id, { manual: true })}
          >
            {busy ? 'Gleiche ab …' : 'Abgleichen'}
          </button>
          <ExternalLink
            class="btn ghost sm"
            href={milestonesWebUrl(r)}
            title="Dort bearbeiten oder löschen, danach hier abgleichen"
          >
            Meilensteine auf {KIND_NAME[r.kind]}
          </ExternalLink>
          <button class="btn ghost sm" type="button" onClick$={() => unlinkRepo(state, id)}>
            Trennen
          </button>
        </div>
      </div>
      <RepoToken state={state} server={{ kind: r.kind, origin: r.origin }} />
    </>
  );
});
