import { component$, useStore, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import {
  cloudIdle,
  cloudSync,
  commit,
  mergeInto,
  realmOf,
  resetRealm,
  setView,
  showToast,
  syncAll,
} from '../lib/actions';
import { exampleRealm, loadRealm, parseRealm } from '../lib/storage';
import { loadSyncConfig } from '../lib/cloud';
import { futureMessage, futureStamp } from '../lib/merge';
import { Cloud } from './cloud';
import { Pairing } from './pairing';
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
    deleted: {},
    cloud: cloudIdle(),
  });

  // localStorage gibt es nur im Browser, daher erst nach dem Laden lesen.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(() => {
    const saved = loadRealm();
    const realm = saved ?? exampleRealm();
    state.projects = realm.projects;
    state.chronicle = realm.chronicle;
    state.deleted = realm.deleted ?? {};
    state.loaded = true;
    if (!saved) commit(state);
    // Verknüpfte Repos im Hintergrund abgleichen, die Karte steht schon.
    void syncAll(state);
    // Mit dem Abgleich-Dienst beim Start, beim Zurückkehren in die App und wenn das Netz wieder da ist.
    if (loadSyncConfig()) {
      state.cloud.on = true;
      void cloudSync(state);
    }
    const again = () => {
      if (state.cloud.on && document.visibilityState === 'visible') void cloudSync(state);
    };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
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
          Gespeichert nur in diesem Browser. Gleiche mit deinen anderen Geräten ab oder sichere dein
          Reich als Datei.
        </span>
        <span class="row">
          <Pairing state={state} />
          <Cloud state={state} />
          <button
            class="btn ghost sm"
            type="button"
            onClick$={() => {
              const blob = new Blob([JSON.stringify(realmOf(state), null, 2)], {
                type: 'application/json',
              });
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
              let where: string | null;
              try {
                where = futureStamp(parseRealm(text));
              } catch {
                showToast(state, 'Die Datei ist kein gültiger Export des Reichs.');
                return;
              }
              if (where) {
                showToast(state, futureMessage(where, 'Die Datei'));
                return;
              }
              state.pendingImport = text;
              state.confirmReset = false;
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
              <b>Zusammenführen</b> übernimmt Neues aus der Datei und behält deine Städte.{' '}
              <b>Ersetzen</b> verwirft deine {state.projects.length} aktuellen Städte und die
              Chronik.
            </span>
            <span class="row">
              <button
                class="btn sm"
                type="button"
                onClick$={() => {
                  const summary = mergeInto(state, parseRealm(state.pendingImport!));
                  showToast(state, `Zusammengeführt: ${summary}`);
                  void syncAll(state);
                }}
              >
                Zusammenführen
              </button>
              <button
                class="btn danger sm"
                type="button"
                onClick$={() => {
                  const realm = parseRealm(state.pendingImport!);
                  state.projects = realm.projects;
                  state.chronicle = realm.chronicle;
                  state.deleted = realm.deleted ?? {};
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
