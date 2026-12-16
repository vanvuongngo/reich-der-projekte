import type { QRL } from '@qwik.dev/core';
import { $, component$, useSignal, useStore } from '@qwik.dev/core';

import { CONFIG_KEY, saveSyncConfig } from '../lib/cloud';
import type { RealmInfo } from '../lib/realms';
import {
  NAME_MAX,
  REALM_RENAMED,
  SLUG_MAX,
  createRealm,
  currentRealm,
  deleteRealm,
  listRealms,
  realmHref,
  scopedKey,
  slugify,
  updateRealm,
} from '../lib/realms';
import { REALM_KEY } from '../lib/storage';
import { WORLD_HREF } from '../lib/world';

/** Name und Kurzname des geöffneten Reichs, für Knopf, Titel und Adresse. */
export interface Here {
  name: string;
  slug: string;
}

/** Hat dieses Reich einen Abgleich-Dienst eingerichtet? Dann bleibt dort ein Stand. */
const hasCloud = (id: string) => {
  try {
    return localStorage.getItem(scopedKey(CONFIG_KEY, id)) !== null;
  } catch {
    return false;
  }
};

/** Titel des Browser-Tabs, damit Lesezeichen gleich richtig heißen. */
export function showHere(here: Here, r: RealmInfo) {
  here.name = r.name;
  here.slug = r.slug;
  document.title = `${r.name} · Reich der Projekte`;
  history.replaceState(history.state, '', realmHref(r.slug) + location.hash);
}

/**
 * Reiche wechseln, anlegen, umbenennen und löschen. Gewechselt wird per Link: Die Seite lädt
 * mit `?reich=…` neu, so lässt sich jedes Reich als Lesezeichen speichern.
 */
export const RealmMenu = component$<{ here: Here }>(({ here }) => {
  const dialog = useSignal<HTMLDialogElement>();
  const ui = useStore({
    list: [] as RealmInfo[],
    cur: '',
    /**
     * Reich, das gerade bearbeitet wird; 'neu' für ein neues, null für keins. Nicht '' für
     * keins: Das ist die Kennung des ersten Reichs.
     */
    edit: null as string | null,
    name: '',
    slug: '',
    /** Eigener Kurzname eingegeben, nicht mehr aus dem Namen ableiten. */
    ownSlug: false,
    confirmDel: null as string | null,
  });

  const refresh = $(() => {
    ui.list = listRealms();
    ui.cur = currentRealm().id;
  });

  const open = $(async () => {
    await refresh();
    ui.edit = null;
    ui.confirmDel = null;
    if (!dialog.value?.open) dialog.value?.showModal();
  });

  const startEdit = $((r: RealmInfo | null) => {
    ui.edit = r ? r.id : 'neu';
    ui.name = r?.name ?? '';
    ui.slug = r?.slug ?? '';
    ui.ownSlug = !!r;
    ui.confirmDel = null;
  });

  const save = $(async () => {
    const name = ui.name.trim();
    if (!name) return;
    if (ui.edit === 'neu') {
      const r = createRealm(name, ui.ownSlug ? ui.slug : undefined);
      location.href = realmHref(r.slug);
      return;
    }
    if (ui.edit === null) return;
    const r = updateRealm(ui.edit, name, ui.slug || name);
    // Der Name geht beim Abgleich mit: speichern und abgleichen (reich.tsx).
    if (r && r.id === ui.cur)
      window.dispatchEvent(new CustomEvent(REALM_RENAMED, { detail: 'hier' }));
    ui.edit = null;
    await refresh();
  });

  const others = ui.list.filter((r) => r.id !== ui.cur);

  return (
    <>
      <button
        class="realm-btn"
        type="button"
        aria-haspopup="dialog"
        title="Reich wechseln oder ein neues anlegen"
        onClick$={open}
      >
        <span>{here.name || 'Reich'}</span>
        <span aria-hidden="true">▾</span>
      </button>

      <dialog ref={dialog} class="profile pair" aria-labelledby="realms-title">
        <div class="pair-body">
          <h2 id="realms-title">Deine Reiche</h2>
          <p class="muted">
            Trenne zum Beispiel Arbeit und Privat. Jedes Reich hat eigene Städte, eine eigene
            Chronik und eine eigene Adresse: Speichere es als Lesezeichen, dann öffnet es sich
            direkt.
          </p>

          <a class="btn ghost sm" href={WORLD_HREF}>
            Inselkarte: alle Reiche auf einen Blick
          </a>

          <ul class="realm-list">
            {ui.list.map((r) => (
              <li key={`r:${r.id}`} class={{ cur: r.id === ui.cur }}>
                {ui.edit === r.id ? (
                  <RealmForm ui={ui} onSave$={save} />
                ) : ui.confirmDel === r.id ? (
                  <div class="realm-del" role="alert">
                    <p>
                      <b>„{r.name}“ löschen?</b> Alle Städte und die Chronik dieses Reichs werden in
                      diesem Browser gelöscht.{' '}
                      {hasCloud(r.id)
                        ? 'Auf dem Abgleich-Dienst und deinen anderen Geräten bleibt es erhalten.'
                        : 'Exportiere es vorher, wenn du es behalten willst.'}
                    </p>
                    <span class="row">
                      <button
                        class="btn danger sm"
                        type="button"
                        onClick$={async () => {
                          const cloud = hasCloud(r.id);
                          if (!deleteRealm(r.id, [REALM_KEY, CONFIG_KEY])) return;
                          // In der App auch den Sync-Schlüssel aus dem sicheren Speicher.
                          if (cloud) await saveSyncConfig(null, r.id);
                          if (r.id === ui.cur) {
                            location.href = realmHref(listRealms()[0].slug);
                            return;
                          }
                          ui.confirmDel = null;
                          await refresh();
                        }}
                      >
                        Ja, löschen
                      </button>
                      <button
                        class="btn ghost sm"
                        type="button"
                        onClick$={() => (ui.confirmDel = null)}
                      >
                        Abbrechen
                      </button>
                    </span>
                  </div>
                ) : (
                  <div class="realm-row">
                    {/* Der Link deckt die ganze Zeile ab (CSS), die Knöpfe liegen darüber. */}
                    <a
                      href={realmHref(r.slug)}
                      aria-current={r.id === ui.cur ? 'page' : undefined}
                      // Das geöffnete Reich nicht neu laden, nur das Fenster schließen.
                      preventdefault:click={r.id === ui.cur}
                      onClick$={() => {
                        if (r.id === ui.cur) dialog.value?.close();
                      }}
                    >
                      <b>{r.name}</b>
                      <small>?reich={r.slug}</small>
                    </a>
                    <span class="row nowrap">
                      <button
                        class="btn ghost sm"
                        type="button"
                        aria-label={`Einstellungen von ${r.name}`}
                        onClick$={() => startEdit(r)}
                      >
                        Einstellungen
                      </button>
                      {ui.list.length > 1 && (
                        <button
                          class="btn ghost sm"
                          type="button"
                          onClick$={() => {
                            ui.confirmDel = r.id;
                            ui.edit = null;
                          }}
                        >
                          Löschen
                        </button>
                      )}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>

          {ui.edit === 'neu' ? (
            <div class="gap-top">
              <RealmForm ui={ui} onSave$={save} />
            </div>
          ) : (
            <button class="btn gap-top" type="button" onClick$={() => startEdit(null)}>
              Neues Reich
            </button>
          )}

          <p class="hint gap-top">
            Jedes Reich gleicht für sich ab, mit eigenem Sync-Code. Dein Zugang zum Abgleich-Dienst
            erlaubt bis zu drei Reiche.
            {others.length > 0 && ' Zum Wechseln einfach anklicken.'}
          </p>

          <div class="row gap-top">
            <button class="btn ghost sm" type="button" onClick$={() => dialog.value?.close()}>
              Schließen
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
});

interface FormUi {
  edit: string | null;
  name: string;
  slug: string;
  ownSlug: boolean;
}

/** Name und Kurzname; der Kurzname folgt dem Namen, bis man ihn selbst ändert. */
const RealmForm = component$<{ ui: FormUi; onSave$: QRL<() => void> }>(({ ui, onSave$ }) => {
  const isNew = ui.edit === 'neu';
  const slug = ui.ownSlug ? ui.slug : slugify(ui.name || 'neues-reich');
  return (
    <form
      class="realm-form"
      preventdefault:submit
      onSubmit$={() => {
        if (!ui.ownSlug) ui.slug = slug;
        onSave$();
      }}
    >
      <label class="f" for="realm-name">
        Name
      </label>
      <input
        id="realm-name"
        class="inp"
        type="text"
        maxLength={NAME_MAX}
        placeholder="z. B. Arbeit"
        value={ui.name}
        autoFocus
        onInput$={(_, el) => (ui.name = el.value)}
      />
      <label class="f gap-top" for="realm-slug">
        Kurzname in der Adresse
      </label>
      <input
        id="realm-slug"
        class="inp mono"
        type="text"
        maxLength={SLUG_MAX}
        autoComplete="off"
        autoCapitalize="off"
        spellcheck={false}
        value={slug}
        onInput$={(_, el) => {
          ui.slug = el.value;
          ui.ownSlug = true;
        }}
      />
      <p class="hint">
        Erscheint als <code>?reich={slugify(slug || 'reich')}</code>.
        {!isNew && ' Änderst du ihn, führen alte Lesezeichen nicht mehr hierher.'}
      </p>
      <span class="row gap-top">
        <button class="btn sm" type="submit" disabled={!ui.name.trim()}>
          {isNew ? 'Anlegen und öffnen' : 'Speichern'}
        </button>
        <button class="btn ghost sm" type="button" onClick$={() => (ui.edit = null)}>
          Abbrechen
        </button>
      </span>
    </form>
  );
});
