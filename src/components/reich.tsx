import { component$, useStore, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import {
  absorbStored,
  cloudIdle,
  cloudSync,
  commit,
  mergeInto,
  realmOf,
  resetRealm,
  selectCity,
  setView,
  showToast,
  syncAll,
} from '../lib/actions';
import { REALM_KEY, exampleRealm, loadRealm, parseRealm } from '../lib/storage';
import type { RealmInfo } from '../lib/realms';
import {
  MISSING_ID,
  REALM_RENAMED,
  createRealm,
  currentRealm,
  listRealms,
  openRealm,
  realmHref,
  scopedKey,
  setCurrentRealm,
} from '../lib/realms';
import { cityFromHash, hashFor, isWorld, seaCities } from '../lib/world';
import {
  INTERVAL_CHANGED,
  INTERVAL_KEY,
  loadSyncConfig,
  loadSyncInterval,
  loadSyncKey,
} from '../lib/cloud';
import { futureMessage, futureStamp } from '../lib/merge';
import { shouldStartTour } from '../lib/tour';
import { Cloud } from './cloud';
import { LINK_FAILED } from './external-link';
import { Pairing } from './pairing';
import { RealmMap } from './realm-map';
import { WorldTeaser } from './world-teaser';
import type { Here } from './realm-menu';
import { showHere } from './realm-menu';
import { loadTokens } from '../lib/tokens';
import { SidePanel } from './side-panel';
import { Legend, TopBar } from './top-bar';
import type { TourState } from './tour';
import { Tour } from './tour';
import type { Island } from './world-map';
import { SignTip, WorldList, WorldMap } from './world-map';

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
  const here = useStore<Here>({ name: '', slug: '' });
  /** Die Adresse nennt ein Reich, das es hier nicht gibt: dessen Kurzname, und wohin sonst. */
  const missing = useStore({ slug: '', fallbackSlug: '', fallbackName: '' });
  /** Inselkarte (?ansicht=inseln): alle Reiche, nur zum Ansehen. */
  const world = useStore({ on: false, islands: [] as Island[] });
  /** Alle Reiche für die kleine Inselkarte in der Ecke. */
  const realms = useStore({ list: [] as RealmInfo[] });
  /** Anleitung beim ersten Besuch, später über den Knopf „Anleitung“. */
  const tour = useStore<TourState>({ step: -1 });

  // localStorage gibt es nur im Browser, daher erst nach dem Laden lesen.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(() => {
    if (isWorld(location.search)) {
      // Kein Reich geöffnet: Nichts darf hier gespeichert werden (saveRealm prüft MISSING_ID).
      setCurrentRealm({ id: MISSING_ID, slug: '', name: 'Inselkarte' });
      here.name = 'Inselkarte';
      document.title = 'Inselkarte · Reich der Projekte';
      world.islands = listRealms().map((r) => ({
        ...r,
        projects: loadRealm(r.id)?.projects ?? [],
      }));
      world.on = true;
      // Für die Zahlen oben: alle Reiche zusammen.
      state.projects = world.islands.flatMap((i) => i.projects);
      state.loaded = true;
      return;
    }
    const opened = openRealm(location.search);
    if (!opened.realm) {
      // Nichts laden: Erst fragen, ob das Reich hier angelegt werden soll.
      missing.slug = opened.missing;
      missing.fallbackSlug = opened.fallback.slug;
      missing.fallbackName = opened.fallback.name;
      here.name = opened.missing;
      return;
    }
    showHere(here, opened.realm);
    realms.list = listRealms();
    const hereId = opened.realm.id;
    // Städte der anderen Reiche, für die Seewege. Gespeichert wird dort nichts.
    const readSea = () => {
      state.sea = seaCities(
        listRealms().map((r) => ({ ...r, projects: loadRealm(r.id)?.projects ?? [] })),
        hereId
      );
    };
    readSea();
    const saved = loadRealm();
    // Beispielstädte nur im ersten Reich, neue Reiche beginnen leer.
    const realm = saved ?? (opened.realm.id ? { projects: [], chronicle: [] } : exampleRealm());
    state.projects = realm.projects;
    state.chronicle = realm.chronicle;
    state.deleted = ('deleted' in realm && realm.deleted) || {};
    state.loaded = true;
    if (!saved) commit(state);
    // Link auf eine Stadt (#stadt=<id>), z. B. über einen Seeweg aus einem anderen Reich.
    const openCity = () => {
      const want = cityFromHash(location.hash);
      if (!want) return;
      if (state.projects.some((p) => p.id === want)) {
        selectCity(state, want);
        return;
      }
      showToast(state, 'Diese Stadt gibt es in diesem Reich nicht (mehr).');
      history.replaceState(history.state, '', location.pathname + location.search);
    };
    openCity();
    window.addEventListener('hashchange', openCity);
    if (shouldStartTour({ saved: !!saved, firstRealm: !opened.realm.id, hash: location.hash })) {
      tour.step = 0;
    }
    // Verknüpfte Repos im Hintergrund abgleichen, die Karte steht schon. Vorher die Tokens
    // holen (Desktop-App: aus dem Schlüsselbund), damit auch private Repos ankommen.
    void loadTokens().then((t) => {
      state.tokens = t;
      return syncAll(state);
    });
    // Mit dem Abgleich-Dienst beim Start, beim Zurückkehren in die App, wenn das Netz wieder da ist
    // und im eingestellten Abstand, solange die App sichtbar ist (etwa für Änderungen der KI).
    // In der App liegt der Sync-Schlüssel im sicheren Speicher: erst holen.
    void loadSyncKey().then(() => {
      if (!loadSyncConfig()) return;
      state.cloud.on = true;
      void cloudSync(state);
    });
    const again = () => {
      if (state.cloud.on && document.visibilityState === 'visible') void cloudSync(state);
    };
    document.addEventListener('visibilitychange', again);
    let ticker: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      clearInterval(ticker);
      const minutes = loadSyncInterval();
      ticker = minutes ? setInterval(again, minutes * 60_000) : undefined;
    };
    tick();
    window.addEventListener(INTERVAL_CHANGED, tick);
    // Ein anderer Tab hat dieses Reich gespeichert: übernehmen statt überschreiben.
    const key = scopedKey(REALM_KEY);
    window.addEventListener('storage', (e) => {
      if (e.key === key && e.newValue) absorbStored(state, e.newValue);
      // Abstand in einem anderen Tab geändert.
      else if (e.key === INTERVAL_KEY) tick();
      // Ein anderes Reich hat sich geändert (anderer Tab): Seewege neu bestimmen.
      else if (e.key?.startsWith(REALM_KEY) || e.key === null) readSea();
    });
    window.addEventListener('online', again);
    // Desktop-App: Ein Link ließ sich nicht im Browser öffnen.
    window.addEventListener(LINK_FAILED, (e) =>
      showToast(state, (e as CustomEvent<string>).detail)
    );
    // Neuer Name: Knopf, Tab-Titel und Adresse nachziehen. Hier umbenannt: speichern (andere
    // Tabs sehen es) und abgleichen (andere Geräte).
    window.addEventListener(REALM_RENAMED, (e) => {
      showHere(here, currentRealm());
      if ((e as CustomEvent).detail === 'hier') commit(state);
    });
  });

  // Die gewählte Stadt steht im Anker der Adresse: So lässt sie sich teilen und merken.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ track }) => {
    const sel = track(() => state.sel);
    if (!track(() => state.loaded) || world.on || missing.slug) return;
    const next = hashFor(location.hash, sel);
    if (next != null)
      history.replaceState(history.state, '', location.pathname + location.search + next);
  });

  const empty = state.loaded && state.projects.length === 0;

  return (
    <>
      <TopBar state={state} here={here} world={world.on} />
      {world.on ? (
        <div class="main">
          <section class="mapwrap" aria-label="Inselkarte deiner Reiche">
            <WorldMap islands={world.islands} />
            <SignTip islands={world.islands} />
          </section>
          <WorldList islands={world.islands} />
        </div>
      ) : (
        <div class="main">
          <section class="mapwrap" aria-label="Karte deiner Projekte">
            <RealmMap state={state} />
            {missing.slug && (
              <div class="empty">
                <div class="box">
                  <h2>Das Reich „{missing.slug}“ gibt es hier noch nicht</h2>
                  <p>
                    Die Adresse führt zu einem Reich, das in diesem Browser nicht angelegt ist, zum
                    Beispiel aus einem Lesezeichen oder Link von einem anderen Gerät.
                  </p>
                  <span class="row center">
                    <button
                      class="btn"
                      type="button"
                      onClick$={() => {
                        const name = missing.slug.charAt(0).toUpperCase() + missing.slug.slice(1);
                        // Name nur vorläufig: Beim ersten Abgleich gewinnt der vom anderen Gerät.
                        const r = createRealm(name, missing.slug, false);
                        // Den Anker mitnehmen: Ein Abgleich-Link läuft dann im neuen Reich weiter.
                        location.href = realmHref(r.slug) + location.hash;
                      }}
                    >
                      Hier anlegen
                    </button>
                    <a class="btn ghost" href={realmHref(missing.fallbackSlug)}>
                      Zu „{missing.fallbackName}“
                    </a>
                  </span>
                </div>
              </div>
            )}
            {!missing.slug && (!state.loaded || empty) && (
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
            {/* Die kleine Inselkarte hängt an der Oberkante der Legende: unten rechts auf der Karte. */}
            <div class="map-foot">
              <WorldTeaser realms={realms.list} cur={here.slug} />
              <Legend />
            </div>
          </section>
          <SidePanel state={state} />
        </div>
      )}

      {/* Nicht, solange unklar ist, welches Reich gemeint ist (und nicht auf der Inselkarte):
          Abgleich-Links und Importe würden sonst im falschen Reich landen. */}
      {!missing.slug && !world.on && (
        <footer class="foot">
          <span class="muted" data-tour="privat">
            Gespeichert nur in diesem Browser. Gleiche mit deinen anderen Geräten ab oder sichere
            dein Reich als Datei.
          </span>
          <span class="row">
            <button
              class="btn ghost sm"
              type="button"
              data-tour="anleitung"
              onClick$={() => (tour.step = 0)}
            >
              Anleitung
            </button>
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
                a.download = `reich-der-projekte-${here.slug || 'reich'}-${new Date().toISOString().slice(0, 10)}.json`;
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
      )}

      {tour.step >= 0 && !missing.slug && !world.on && <Tour state={state} tour={tour} />}

      {state.toast && (
        <div class="toast" role="status">
          {state.toast}
          {state.toastLink && (
            <>
              {' '}
              <a href={state.toastLink.href}>{state.toastLink.label}</a>
            </>
          )}
        </div>
      )}
    </>
  );
});
