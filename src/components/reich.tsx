import { component$, useStore, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import { commit, resetRealm, setView, showToast, syncAll } from '../lib/actions';
import { exampleRealm, loadRealm, parseRealm } from '../lib/storage';
import { RealmMap } from './realm-map';
import { SidePanel } from './side-panel';
import { Legend, TopBar } from './top-bar';

/** Die ganze App als eine Qwik-Insel, damit Karte und Seitenleiste denselben Zustand teilen. */
export const Reich = component$(() => {
  const state = useStore<RealmState>({
    loaded: false,
    storageOk: true,
    projects: [],
    chronicle: [],
    view: 'rat',
    sel: null,
    confirmDel: false,
    confirmEx: false,
    confirmReset: false,
    toast: '',
    toastSeq: 0,
    pendingImport: null,
    syncing: [],
  });

  // localStorage gibt es nur im Browser, daher erst nach dem Laden lesen.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(() => {
    const saved = loadRealm();
    const realm = saved ?? exampleRealm();
    state.projects = realm.projects;
    state.chronicle = realm.chronicle;
    state.loaded = true;
    if (!saved) commit(state);
    // Verknüpfte Repos im Hintergrund abgleichen, die Karte steht schon.
    void syncAll(state);
  });

  const empty = state.loaded && state.projects.length === 0;

  return (
    <>
      <TopBar state={state} />
      <div class="main">
        <section class="mapwrap" aria-label="Karte deiner Projekte">
          <RealmMap state={state} />
          {(!state.loaded || empty) && (
            <div class="empty">
              <div class="box">
                <h2>{state.loaded ? 'Dein Reich ist noch leer' : 'Karte wird geladen …'}</h2>
                <p>
                  {state.loaded
                    ? 'Jedes Nebenprojekt wird eine Stadt. Sie wächst mit jedem erledigten Meilenstein.'
                    : 'Deine Städte erscheinen gleich.'}
                </p>
                {state.loaded && (
                  <button class="btn" type="button" onClick$={() => setView(state, 'neu')}>
                    Erste Stadt gründen
                  </button>
                )}
              </div>
            </div>
          )}
          <Legend />
        </section>
        <SidePanel state={state} />
      </div>

      <footer class="foot">
        <span class="muted">
          Gespeichert nur in diesem Browser. Sichere dein Reich regelmäßig als Datei.
        </span>
        <span class="row">
          <button
            class="btn ghost sm"
            type="button"
            onClick$={() => {
              const blob = new Blob(
                [
                  JSON.stringify(
                    {
                      version: 1,
                      projects: state.projects,
                      chronicle: state.chronicle,
                    },
                    null,
                    2
                  ),
                ],
                { type: 'application/json' }
              );
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `reich-der-projekte-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }}
          >
            Exportieren
          </button>
          <label class="btn ghost sm" for="import-file">
            Importieren
          </label>
          <input
            id="import-file"
            type="file"
            accept="application/json,.json"
            hidden
            onChange$={async (_, el) => {
              const file = el.files?.[0];
              el.value = '';
              if (!file) return;
              const text = await file.text();
              try {
                parseRealm(text);
                state.pendingImport = text;
                state.confirmReset = false;
              } catch {
                showToast(state, 'Die Datei ist kein gültiger Export des Reichs.');
              }
            }}
          />
          <button
            class="btn ghost sm"
            type="button"
            disabled={!state.projects.length && !state.chronicle.length}
            onClick$={() => {
              state.confirmReset = true;
              state.pendingImport = null;
            }}
          >
            Zurücksetzen
          </button>
        </span>
        {state.confirmReset && (
          <div class="banner wide" role="alert">
            <span>
              <b>Alles löschen?</b> {state.projects.length}{' '}
              {state.projects.length === 1 ? 'Stadt' : 'Städte'} und die ganze Chronik werden
              gelöscht. Das lässt sich nicht rückgängig machen. Exportiere vorher, wenn du sie
              behalten willst.
            </span>
            <span class="row">
              <button class="btn danger sm" type="button" onClick$={() => resetRealm(state)}>
                Ja, alles löschen
              </button>
              <button
                class="btn ghost sm"
                type="button"
                onClick$={() => (state.confirmReset = false)}
              >
                Abbrechen
              </button>
            </span>
          </div>
        )}
        {state.pendingImport && (
          <div class="banner wide">
            <span>
              Der Import ersetzt deine {state.projects.length} aktuellen Städte und die Chronik.
            </span>
            <span class="row">
              <button
                class="btn danger sm"
                type="button"
                onClick$={() => {
                  const realm = parseRealm(state.pendingImport!);
                  state.projects = realm.projects;
                  state.chronicle = realm.chronicle;
                  state.pendingImport = null;
                  setView(state, 'rat');
                  commit(state);
                  showToast(state, `${realm.projects.length} Städte importiert`);
                  void syncAll(state);
                }}
              >
                Ersetzen
              </button>
              <button
                class="btn ghost sm"
                type="button"
                onClick$={() => (state.pendingImport = null)}
              >
                Abbrechen
              </button>
            </span>
          </div>
        )}
      </footer>

      {state.toast && (
        <div class="toast" role="status">
          {state.toast}
        </div>
      )}
    </>
  );
});
