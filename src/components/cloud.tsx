import { $, component$, useSignal, useStore, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import { cloudConnect, cloudDisconnect, cloudSync, syncAll } from '../lib/actions';
import type { ClientCert } from '../lib/client-cert';
import { clientCert, importClientCert, importMessage, removeClientCert } from '../lib/client-cert';
import type { SyncConfig } from '../lib/cloud';
import {
  INTERVAL_CHOICES,
  INTERVAL_DEFAULT,
  SYNC_HASH,
  checkServer,
  cleanServer,
  cryptoAvailable,
  intervalLabel,
  joinElsewhere,
  loadSyncConfig,
  loadSyncInterval,
  newSyncKey,
  parseSyncCode,
  peekRealm,
  saveSyncInterval,
  syncCode,
  syncLink,
} from '../lib/cloud';
import type { JoinTarget } from '../lib/realms';
import { currentRealm, joinTargets, realmHref } from '../lib/realms';
import { copyText } from '../lib/clipboard';
import { inTauri } from '../lib/platform';
import { appUrl } from './pairing';
import { QrCode, QrScanner } from './qr';

type Step = 'off' | 'new' | 'join' | 'confirm' | 'on' | 'share' | 'leave' | 'cert';

interface Ui {
  step: Step;
  server: string;
  /** Zugangscode vom Betreiber, nur zum Anlegen eines neuen Reichs. */
  code: string;
  /** Der Dienst verlangt zum Anlegen einen Zugangscode (fast immer). */
  needsCode: boolean;
  input: string;
  /** Aus einem Link oder Code, wartet auf Bestätigung. */
  pending: SyncConfig | null;
  /** Was dort liegt, bevor verbunden wird: Name und Zahl der Städte, und wohin es hier soll. */
  peek: Peek;
  scanning: boolean;
  hasCamera: boolean;
  /** Abstand für den Abgleich im Hintergrund, in Minuten; 0 = aus. */
  interval: number;
  busy: boolean;
  message: string;
  /** Code oder Link für weitere Geräte. */
  link: string;
  copied: boolean;
  crypto: boolean;
  /** In der App (Desktop oder Handy): Client-Zertifikat für mTLS lässt sich importieren. */
  app: boolean;
  cert: ClientCert | null;
  /** Formular zum Import: Adresse und Passwort (die Datei liest der Import aus dem Feld). */
  certServer: string;
  certPassword: string;
  certForm: boolean;
  certNote: string;
}

interface Peek {
  busy: boolean;
  /** Dort liegt schon ein Stand. */
  found: boolean;
  name: string;
  cities: number;
  targets: JoinTarget[];
}

const noPeek = (): Peek => ({ busy: false, found: false, name: '', cities: 0, targets: [] });

const cities = (n: number) => (n === 1 ? '1 Stadt' : `${n} Städten`);
const count = (n: number) => (n === 1 ? '1 Stadt' : `${n} Städte`);

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Eine Seite über HTTPS darf keinen Dienst über HTTP fragen (gemischte Inhalte). */
const mixed = (server: string) =>
  typeof location !== 'undefined' &&
  location.protocol === 'https:' &&
  server.startsWith('http:') &&
  !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(server);

function since(ts: number) {
  if (!ts) return 'noch nie';
  const m = Math.round((Date.now() - ts) / 60_000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  return new Date(ts).toLocaleDateString('de-DE');
}

/**
 * Abgleich über den eigenen Abgleich-Dienst (server/sync-server.ts), für unterwegs: Die Geräte
 * müssen nicht gleichzeitig online sein. Der Dienst sieht nur verschlüsselte Daten.
 */
export const Cloud = component$<{ state: RealmState }>(({ state }) => {
  const dialog = useSignal<HTMLDialogElement>();
  const ui = useStore<Ui>({
    step: 'off',
    server: '',
    code: '',
    needsCode: true,
    input: '',
    pending: null,
    peek: noPeek(),
    scanning: false,
    hasCamera: false,
    interval: INTERVAL_DEFAULT,
    busy: false,
    message: '',
    link: '',
    copied: false,
    crypto: true,
    app: false,
    cert: null,
    certServer: '',
    certPassword: '',
    certForm: false,
    certNote: '',
  });

  const home = $(() => {
    ui.step = state.cloud.on ? 'on' : 'off';
    ui.message = '';
    ui.scanning = false;
    ui.copied = false;
    ui.pending = null;
    ui.peek = noPeek();
  });

  const openDialog = $(async () => {
    ui.crypto = cryptoAvailable();
    ui.interval = loadSyncInterval();
    ui.app = inTauri();
    if (ui.app) ui.cert = await clientCert();
    await home();
    if (!dialog.value?.open) dialog.value?.showModal();
    try {
      const devs = await navigator.mediaDevices?.enumerateDevices();
      ui.hasCamera = !!devs?.some((d) => d.kind === 'videoinput');
    } catch {
      ui.hasCamera = false;
    }
  });

  const connect = $(async (cfg: SyncConfig, code = '') => {
    ui.busy = true;
    ui.message = '';
    const ok = await cloudConnect(state, cfg, { code: code.trim() || undefined });
    ui.busy = false;
    if (ok) {
      ui.pending = null;
      ui.step = 'on';
      void syncAll(state);
    } else {
      ui.message = state.cloud.error;
    }
  });

  /** Neues Reich auf dem Dienst: Adresse prüfen, Schlüssel erzeugen, hochladen. */
  const create = $(async () => {
    const server = cleanServer(ui.server);
    if (!server) {
      ui.message = 'Das ist keine gültige Adresse.';
      return;
    }
    ui.server = server;
    ui.busy = true;
    ui.message = '';
    try {
      const { needsCode } = await checkServer(server);
      ui.needsCode = needsCode;
      if (needsCode && !ui.code.trim()) {
        ui.busy = false;
        ui.message =
          'Dieser Dienst verlangt einen Zugangscode. Du bekommst ihn vom Betreiber des Dienstes.';
        return;
      }
    } catch (e) {
      ui.busy = false;
      ui.message = (e as Error).message;
      return;
    }
    await connect({ server, key: newSyncKey() }, ui.code);
  });

  /** Nachsehen, welches Reich dort liegt: Danach richtet sich, wohin es auf diesem Gerät soll. */
  const look = $(async (cfg: SyncConfig) => {
    ui.peek = { ...noPeek(), busy: true };
    try {
      const remote = await peekRealm(cfg);
      if (ui.pending?.key !== cfg.key) return;
      ui.peek = {
        busy: false,
        found: !!remote,
        name: remote?.meta?.name ?? '',
        cities: remote?.projects.length ?? 0,
        targets: joinTargets(remote ? { name: remote.meta?.name } : null),
      };
      // Heißt es wie das geöffnete Reich, gibt es nichts zu fragen: gleich verbinden. Außer
      // dieses Reich ist schon verbunden, dann nicht ungefragt ersetzen.
      if (remote?.meta?.name && ui.peek.targets.length === 1 && !state.cloud.on) {
        await connect(cfg);
      }
    } catch (e) {
      if (ui.pending?.key !== cfg.key) return;
      // Verbinden zeigt den Fehler dann genauer; bis dahin nur ins geöffnete Reich.
      ui.peek = { ...noPeek(), targets: joinTargets(null) };
      ui.message = (e as Error).message;
    }
  });

  /** Code oder Link vom anderen Gerät: erst zeigen, wohin es geht, dann verbinden. */
  const review = $((text: string) => {
    ui.scanning = false;
    const cfg = parseSyncCode(text);
    if (!cfg) {
      ui.message = 'Darin steckt kein Sync-Code. Er beginnt mit RDS1.';
      return;
    }
    ui.pending = cfg;
    ui.message = '';
    ui.step = 'confirm';
    // Im Hintergrund: Der Schritt steht schon, die Wahl kommt nach.
    void look(cfg);
  });

  /** Verbinden: hier gleich, sonst das andere Reich verbinden und dorthin wechseln. */
  const join = $(async (t: JoinTarget) => {
    const cfg = ui.pending!;
    if (t.kind === 'hier') return connect(cfg);
    ui.busy = true;
    const slug = await joinElsewhere(cfg, t);
    location.href = realmHref(slug);
  });

  const share = $(() => {
    const cfg = loadSyncConfig();
    if (!cfg) return;
    const url = appUrl();
    ui.link = url ? syncLink(cfg, url) : syncCode(cfg);
    ui.copied = false;
    ui.step = 'share';
  });

  const openCert = $(() => {
    ui.certServer = ui.cert?.origin ?? loadSyncConfig()?.server ?? cleanServer(ui.server) ?? '';
    ui.certPassword = '';
    ui.certForm = !ui.cert;
    ui.certNote = '';
    ui.message = '';
    ui.step = 'cert';
  });

  /** .p12/.pfx aus dem Dateifeld lesen und in Rust übernehmen; die Datei bleibt nicht liegen. */
  const importCert = $(async () => {
    const file = (document.getElementById('cert-file') as HTMLInputElement | null)?.files?.[0];
    const server = cleanServer(ui.certServer);
    if (!server) {
      ui.message = 'Das ist keine gültige Adresse.';
      return;
    }
    if (!file) {
      ui.message = 'Bitte die Datei mit dem Zertifikat wählen (.p12 oder .pfx).';
      return;
    }
    ui.busy = true;
    ui.message = '';
    try {
      ui.cert = await importClientCert(
        server,
        new Uint8Array(await file.arrayBuffer()),
        ui.certPassword
      );
      ui.certForm = false;
      ui.certNote = 'Zertifikat gespeichert.';
    } catch (e) {
      ui.message = importMessage(e);
    } finally {
      ui.certPassword = '';
      ui.busy = false;
    }
  });

  const dropCert = $(async () => {
    ui.busy = true;
    try {
      await removeClientCert();
      ui.cert = null;
      ui.certForm = true;
      ui.certNote = 'Zertifikat entfernt.';
    } catch (e) {
      ui.message = importMessage(e);
    } finally {
      ui.busy = false;
    }
  });

  const copy = $(async () => {
    const el = document.getElementById('cloud-code') as HTMLTextAreaElement | null;
    ui.copied = await copyText(ui.link, el);
  });

  // Links mit #sync=… (aus dem QR-Code eines anderen Geräts): Dialog mit Bestätigung öffnen.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(
    ({ cleanup }) => {
      const handle = async () => {
        if (!location.hash.startsWith(SYNC_HASH)) return;
        const raw = location.hash;
        // Der Schlüssel soll nicht in der Adresszeile stehen bleiben.
        history.replaceState(null, '', location.pathname + location.search);
        await openDialog();
        await review(raw);
        if (ui.step !== 'confirm') ui.step = 'join';
      };
      void handle();
      const onHash = () => void handle();
      window.addEventListener('hashchange', onHash);
      cleanup(() => window.removeEventListener('hashchange', onHash));
    },
    { strategy: 'document-ready' }
  );

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const c = state.cloud;

  return (
    <>
      <button
        class="btn ghost sm"
        type="button"
        aria-haspopup="dialog"
        data-tour="dienst"
        title={c.on ? `Abgleich-Dienst, zuletzt ${since(c.last)}` : undefined}
        onClick$={openDialog}
      >
        Abgleich-Dienst
        {c.on && (
          <span
            class={['cloud-dot', c.busy ? 'busy' : c.error ? 'bad' : 'ok']}
            aria-hidden="true"
          />
        )}
      </button>

      <dialog
        ref={dialog}
        class="profile pair"
        aria-labelledby="cloud-title"
        preventdefault:cancel={ui.busy}
        onClose$={() => {
          ui.scanning = false;
        }}
      >
        <div class="pair-body">
          <h2 id="cloud-title">Abgleich-Dienst</h2>

          {!ui.crypto && (
            <p class="hint bad">
              Diese Seite läuft ohne HTTPS. Ohne HTTPS erlaubt der Browser keine Verschlüsselung,
              und ohne die gibt es keinen Abgleich über den Dienst. Öffne die App über HTTPS.
            </p>
          )}

          {ui.step === 'off' && (
            <>
              <p class="muted">
                Der Abgleich-Dienst hält einen Stand deines Reichs bereit. So gleichen deine Geräte
                auch unterwegs ab, ohne gleichzeitig online zu sein. Alles wird auf dem Gerät
                verschlüsselt: Der Dienst sieht weder Städte noch Notizen.
              </p>
              <div class="pair-choice">
                <button
                  class="btn"
                  type="button"
                  disabled={!ui.crypto}
                  onClick$={() => {
                    ui.step = 'new';
                    ui.message = '';
                  }}
                >
                  Dieses Gerät zuerst einrichten
                </button>
                <button
                  class="btn ghost"
                  type="button"
                  disabled={!ui.crypto}
                  onClick$={() => {
                    ui.step = 'join';
                    ui.input = '';
                    ui.message = '';
                  }}
                >
                  Sync-Code von einem Gerät eingeben
                </button>
              </div>
              <p class="hint gap-top">
                Für das erste Gerät brauchst du die Adresse des Dienstes und deinen Zugangscode.
                Beides bekommst du vom Betreiber.
              </p>
            </>
          )}

          {ui.step === 'new' && (
            <>
              <label class="f" for="cloud-server">
                Adresse des Dienstes
              </label>
              <input
                id="cloud-server"
                class="inp"
                type="url"
                inputMode="url"
                placeholder="z. B. https://sync.example.org/"
                value={ui.server}
                onInput$={(_, el) => {
                  ui.server = el.value;
                  ui.message = '';
                }}
              />
              {cleanServer(ui.server) && mixed(cleanServer(ui.server)!) && (
                <p class="hint bad gap-top-sm">
                  Diese Seite läuft über HTTPS, der Dienst über HTTP: Das blockiert der Browser.
                  Stell den Dienst hinter HTTPS.
                </p>
              )}
              <label class="f gap-top" for="cloud-code-input">
                Zugangscode {ui.needsCode ? '' : '(dieser Dienst braucht keinen)'}
              </label>
              <input
                id="cloud-code-input"
                class="inp mono"
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                spellcheck={false}
                placeholder="rda_…"
                value={ui.code}
                onInput$={(_, el) => {
                  ui.code = el.value;
                  ui.message = '';
                }}
              />
              <p class="hint gap-top-sm">
                Den Zugangscode bekommst du vom Betreiber des Dienstes. Er wird nur hier beim ersten
                Gerät gebraucht und nicht gespeichert. Dein Reich wird verschlüsselt abgelegt;
                weitere Geräte verbindest du danach mit einem Sync-Code.
              </p>
              <span class="row gap-top">
                <button
                  class="btn sm"
                  type="button"
                  disabled={ui.busy || !ui.server.trim()}
                  onClick$={create}
                >
                  {ui.busy ? 'Verbinde …' : 'Einrichten'}
                </button>
              </span>
            </>
          )}

          {ui.step === 'join' && (
            <div>
              <p class="muted">
                Auf einem Gerät, das schon verbunden ist: Abgleich-Dienst → „Weiteres Gerät
                verbinden“. Den QR-Code mit der Kamera-App scannen öffnet die App direkt.
              </p>
              <label class="f gap-top" for="cloud-input">
                Sync-Code
              </label>
              {ui.scanning ? (
                <QrScanner
                  kind="sync"
                  onCode$={review}
                  onError$={(msg) => {
                    ui.scanning = false;
                    ui.message = msg;
                  }}
                />
              ) : (
                <textarea
                  id="cloud-input"
                  class="inp mono"
                  rows={3}
                  placeholder="Code oder Link einfügen"
                  value={ui.input}
                  onInput$={(_, el) => {
                    ui.input = el.value;
                    ui.message = '';
                  }}
                />
              )}
              <span class="row gap-top-sm">
                {!ui.scanning && (
                  <button
                    class="btn sm"
                    type="button"
                    disabled={!ui.input.trim()}
                    onClick$={() => review(ui.input)}
                  >
                    Weiter
                  </button>
                )}
                {ui.hasCamera && (
                  <button
                    class="btn ghost sm"
                    type="button"
                    onClick$={() => {
                      ui.scanning = !ui.scanning;
                      ui.message = '';
                    }}
                  >
                    {ui.scanning ? 'Scannen beenden' : 'Mit Kamera scannen'}
                  </button>
                )}
              </span>
            </div>
          )}

          {ui.step === 'confirm' && ui.pending && (
            <>
              <p>
                Mit dem Abgleich-Dienst <b>{host(ui.pending.server)}</b> verbinden?
              </p>
              {ui.peek.busy ? (
                <p class="muted" role="status">
                  Sehe nach, welches Reich dort liegt …
                </p>
              ) : ui.peek.found ? (
                <p>
                  Dort liegt {ui.peek.name ? <>das Reich „{ui.peek.name}“</> : 'ein Reich'} mit{' '}
                  {cities(ui.peek.cities)}.{' '}
                  {ui.peek.targets.length > 1
                    ? 'Wohin soll es auf diesem Gerät?'
                    : ui.busy
                      ? 'Verbinde mit deinem gleichnamigen Reich hier …'
                      : 'Es kommt in dein gleichnamiges Reich hier.'}
                </p>
              ) : null}
              <p class="muted">
                {ui.peek.targets.length > 1 ? 'Das gewählte Reich' : 'Dein Reich'} auf diesem Gerät
                wird mit dem Stand dort zusammengeführt und danach laufend abgeglichen. Verbinde nur
                mit Codes von deinen eigenen Geräten: Wer den Code hat, kann dein Reich lesen und
                ändern.
              </p>
              {state.cloud.on && ui.peek.targets.some((t) => t.kind === 'hier') && (
                <p class="hint">
                  Verbindest du „{currentRealm().name}“, wird dessen bisherige Verbindung ersetzt.
                </p>
              )}
              {mixed(ui.pending.server) && (
                <p class="hint bad">
                  Diese Seite läuft über HTTPS, der Dienst über HTTP: Das blockiert der Browser.
                </p>
              )}
              <div class="pair-choice gap-top">
                {ui.peek.targets.map((t, i) => (
                  <button
                    key={t.kind}
                    class={['btn sm', i > 0 && 'ghost']}
                    type="button"
                    disabled={ui.busy || ui.peek.busy || !ui.crypto}
                    onClick$={() => join(t)}
                  >
                    {ui.busy && t.kind === 'hier'
                      ? 'Verbinde …'
                      : t.kind === 'hier'
                        ? ui.peek.targets.length === 1
                          ? 'Verbinden'
                          : ui.peek.found
                            ? `In dieses Reich: „${t.realm.name}“ (${count(state.projects.length)})`
                            : `„${t.realm.name}“ verbinden`
                        : t.kind === 'anderes'
                          ? `In „${t.realm.name}“ auf diesem Gerät`
                          : ui.peek.name
                            ? `Neues Reich „${t.name}“ anlegen`
                            : 'Als neues Reich anlegen'}
                  </button>
                ))}
              </div>
            </>
          )}

          {ui.step === 'on' && (
            <>
              <p>
                Verbunden mit <b>{host(loadSyncConfig()?.server ?? '')}</b>. Änderungen gehen von
                selbst hinüber; Neues von deinen anderen Geräten kommt beim Öffnen der App und im
                gewählten Abstand.
              </p>
              <p class="muted" role="status">
                {c.busy ? 'Gleicht gerade ab …' : `Zuletzt abgeglichen: ${since(c.last)}`}
              </p>
              {c.error && <p class="hint bad">{c.error}</p>}
              <label class="f gap-top" for="cloud-interval">
                Nachsehen, solange die App offen ist
              </label>
              <select
                class="inp"
                id="cloud-interval"
                value={String(ui.interval)}
                onChange$={(_, el) => {
                  ui.interval = Number(el.value);
                  saveSyncInterval(ui.interval);
                }}
              >
                {INTERVAL_CHOICES.map((m) => (
                  <option key={m} value={String(m)} selected={m === ui.interval}>
                    {intervalLabel(m)}
                  </option>
                ))}
              </select>
              <span class="row gap-top">
                <button
                  class="btn sm"
                  type="button"
                  disabled={c.busy}
                  onClick$={() => cloudSync(state, { manual: true })}
                >
                  Jetzt abgleichen
                </button>
                <button class="btn ghost sm" type="button" onClick$={share}>
                  Weiteres Gerät verbinden
                </button>
                <button
                  class="btn ghost sm"
                  type="button"
                  onClick$={() => {
                    ui.step = 'leave';
                  }}
                >
                  Trennen …
                </button>
              </span>
            </>
          )}

          {ui.step === 'share' && (
            <>
              <p>
                {ui.link.includes(SYNC_HASH)
                  ? 'Mit der Kamera-App des anderen Geräts diesen QR-Code scannen oder den Link hinüberschicken.'
                  : 'Auf dem anderen Gerät unter Abgleich-Dienst → „Sync-Code eingeben“ diesen QR-Code scannen oder den Code einfügen.'}{' '}
                Er enthält den Schlüssel zu deinem Reich: <b>Nur an eigene Geräte geben.</b>
              </p>
              <div class="pair-code">
                <QrCode text={ui.link} label="QR-Code für ein weiteres Gerät" />
                <div class="pair-text">
                  <label class="f" for="cloud-code">
                    {ui.link.includes(SYNC_HASH) ? 'Oder als Link' : 'Oder als Text'}
                  </label>
                  <textarea
                    id="cloud-code"
                    class="inp mono"
                    readOnly
                    rows={4}
                    value={ui.link}
                    onFocus$={(_, el) => el.select()}
                  />
                  <span class="row gap-top-sm">
                    <button class="btn ghost sm" type="button" onClick$={copy}>
                      {ui.copied ? 'Kopiert' : 'Kopieren'}
                    </button>
                    {canShare && (
                      <button
                        class="btn ghost sm"
                        type="button"
                        onClick$={async () => {
                          try {
                            await navigator.share({ text: ui.link });
                          } catch {
                            // abgebrochen
                          }
                        }}
                      >
                        Teilen …
                      </button>
                    )}
                  </span>
                </div>
              </div>
            </>
          )}

          {ui.step === 'leave' && (
            <>
              <p>Dieses Gerät vom Abgleich-Dienst trennen?</p>
              <p class="muted">
                Dein Reich bleibt auf diesem Gerät, auf dem Dienst und auf den anderen Geräten. Es
                gleicht nur nicht mehr ab. Zum erneuten Verbinden brauchst du einen Sync-Code von
                einem anderen Gerät.
              </p>
              <span class="row gap-top">
                <button
                  class="btn danger sm"
                  type="button"
                  onClick$={() => {
                    cloudDisconnect(state);
                    ui.step = 'off';
                  }}
                >
                  Trennen
                </button>
              </span>
            </>
          )}

          {ui.step === 'cert' && (
            <>
              <p class="muted">
                Steht der Abgleich-Dienst hinter einem Proxy mit Client-Zertifikat (mTLS), braucht
                die App das Zertifikat als .p12- oder .pfx-Datei mit Passwort. Du bekommst es vom
                Betreiber. Es liegt danach verschlüsselt im Schlüsselspeicher des Geräts und geht
                nur an die Adresse des Dienstes; die Datei selbst behält die App nicht.
              </p>
              {ui.cert && (
                <p>
                  Gespeichert: <b>{ui.cert.subject || 'Zertifikat'}</b>
                  {ui.cert.issuer && <> (ausgestellt von {ui.cert.issuer})</>} für{' '}
                  <b>{host(ui.cert.origin)}</b>.
                </p>
              )}
              {ui.certNote && (
                <p class="hint" role="status">
                  {ui.certNote}
                </p>
              )}
              {ui.certForm ? (
                <>
                  <label class="f gap-top" for="cert-server">
                    Adresse des Dienstes
                  </label>
                  <input
                    id="cert-server"
                    class="inp"
                    type="url"
                    inputMode="url"
                    placeholder="z. B. https://sync.example.org/"
                    value={ui.certServer}
                    onInput$={(_, el) => {
                      ui.certServer = el.value;
                      ui.message = '';
                    }}
                  />
                  <label class="f gap-top" for="cert-file">
                    Datei (.p12 oder .pfx)
                  </label>
                  <input
                    id="cert-file"
                    class="inp"
                    type="file"
                    accept=".p12,.pfx,application/x-pkcs12"
                    onChange$={() => {
                      ui.message = '';
                    }}
                  />
                  <label class="f gap-top" for="cert-password">
                    Passwort der Datei
                  </label>
                  <input
                    id="cert-password"
                    class="inp"
                    type="password"
                    autoComplete="off"
                    value={ui.certPassword}
                    onInput$={(_, el) => {
                      ui.certPassword = el.value;
                      ui.message = '';
                    }}
                  />
                  <span class="row gap-top">
                    <button class="btn sm" type="button" disabled={ui.busy} onClick$={importCert}>
                      {ui.busy ? 'Lese Datei …' : 'Importieren'}
                    </button>
                  </span>
                </>
              ) : (
                <span class="row gap-top">
                  <button
                    class="btn ghost sm"
                    type="button"
                    disabled={ui.busy}
                    onClick$={() => {
                      ui.certForm = true;
                      ui.certNote = '';
                    }}
                  >
                    Ersetzen …
                  </button>
                  <button
                    class="btn danger sm"
                    type="button"
                    disabled={ui.busy}
                    onClick$={dropCert}
                  >
                    Entfernen
                  </button>
                </span>
              )}
            </>
          )}

          {ui.message && (
            <p class="hint bad gap-top" role="status">
              {ui.message}
            </p>
          )}

          <div class="row gap-top">
            {['new', 'join', 'confirm', 'share', 'leave', 'cert'].includes(ui.step) && (
              <button class="btn ghost sm" type="button" disabled={ui.busy} onClick$={home}>
                Zurück
              </button>
            )}
            {ui.app && ['off', 'new', 'join', 'on'].includes(ui.step) && (
              <button class="btn ghost sm" type="button" disabled={ui.busy} onClick$={openCert}>
                Client-Zertifikat
              </button>
            )}
            <button
              class="btn ghost sm"
              type="button"
              disabled={ui.busy}
              onClick$={() => dialog.value?.close()}
            >
              Schließen
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
});
