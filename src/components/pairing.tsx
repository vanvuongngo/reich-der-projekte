import type { NoSerialize } from '@qwik.dev/core';
import { $, component$, noSerialize, useSignal, useStore, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import { mergeInto, realmOf, showToast, syncAll } from '../lib/actions';
import { copyText } from '../lib/clipboard';
import { futureMessage, futureStamp } from '../lib/merge';
import {
  CodeError,
  LINK_HASH,
  RefusedError,
  cleanUrl,
  codeLink,
  extractCode,
  signalType,
} from '../lib/pairing';
import type { Peer } from '../lib/peer';
import { currentRealm, realmHref, scopedKey } from '../lib/realms';
import { parseRealm } from '../lib/storage';
import { QrCode, QrScanner } from './qr';

type Step = 'start' | 'offer' | 'join' | 'answer' | 'busy' | 'done' | 'error';

interface Ui {
  step: Step;
  /** Eigener Code. */
  code: string;
  /** Was im QR-Code steht und kopiert oder geteilt wird: ein Link zur App mit dem Code, wo das
   * geht, sonst der Code allein. */
  link: string;
  /** Eingefügter oder gescannter Code vom anderen Gerät. */
  input: string;
  scanning: boolean;
  hasCamera: boolean;
  /** Nur im eigenen Netz verbinden, ohne STUN-Server. */
  local: boolean;
  message: string;
  /** Rückmeldung zum Kopieren: kopiert, oder nur markiert (dann selbst kopieren). */
  copied: '' | 'ok' | 'marked';
  /** Seite läuft über HTTPS oder localhost; sonst fehlen Live-Kamera, Kopieren und Teilen. */
  secure: boolean;
  /** Die eigene Adresse erreichen andere Geräte nicht (localhost, Desktop-App). */
  unreachable: boolean;
  /** Warum hier kein direkter Abgleich geht (kein WebRTC); leer, wenn er geht. */
  unsupported: string;
  /** Selbst angegebene Adresse für Links, solange die eigene nicht erreichbar ist. */
  linkUrl: string;
}

const LOCAL_KEY = 'reich-der-projekte:p2p-local';
/** Merkt sich im Tab, dass eine Kopplung läuft, um ein Neuladen währenddessen zu erkennen. */
// Je Reich eigene: Eine Kopplung gehört zu dem Reich, in dem sie begonnen hat.
const PENDING_KEY = () => scopedKey('reich-der-projekte:pairing');
const CHANNEL = () => scopedKey('reich-der-projekte:pairing');
/** So lange wartet ein per Link geöffneter Tab, ob ein anderer Tab die Antwort übernimmt. */
const HANDOFF_MS = 1500;

/** Selbst angegebene Adresse der App für andere Geräte, wenn die eigene nicht erreichbar ist. */
export const LINK_URL_KEY = 'reich-der-projekte:link-url';

/**
 * Eigene Adresse der App, wenn andere Geräte sie erreichen können. Null in der Desktop-App und
 * auf localhost: Ein Link dorthin führt auf dem Handy ins Leere.
 */
export function ownUrl(): string | null {
  const { protocol, hostname, origin, pathname } = location;
  if (protocol !== 'https:' && protocol !== 'http:') return null;
  if (/^(localhost|127\.0\.0\.1|\[::1\]|tauri\.localhost)$/.test(hostname)) return null;
  // Die App hat nur eine Seite: deren Verzeichnis, z. B. /reich-der-projekte/.
  return origin + pathname.replace(/[^/]*$/, '');
}

/**
 * Adresse für Links in QR-Codes: die eigene, sonst die selbst angegebene. Mit dem geöffneten
 * Reich (`?reich=arbeit`), damit der Abgleich auf dem anderen Gerät im selben Reich landet.
 */
export function appUrl(): string | null {
  let base: string | null;
  try {
    base = ownUrl() ?? cleanUrl(localStorage.getItem(LINK_URL_KEY) ?? '');
  } catch {
    base = null;
  }
  return base && base.replace(/[?#].*$/, '') + realmHref(currentRealm().slug);
}

const markPending = (on: boolean) => {
  try {
    if (on) sessionStorage.setItem(PENDING_KEY(), String(Date.now()));
    else sessionStorage.removeItem(PENDING_KEY());
  } catch {
    // ohne sessionStorage keine Erkennung
  }
};

/** Schritte, in denen eine Verbindung offen ist oder aufgebaut wird. */
const ACTIVE: Step[] = ['offer', 'answer', 'busy'];

const errorText = (e: unknown) =>
  e instanceof CodeError
    ? e.message
    : e instanceof SyntaxError || (e instanceof Error && /Projektliste/.test(e.message))
      ? 'Das andere Gerät hat keine gültigen Daten geschickt.'
      : 'Die Verbindung hat nicht geklappt. Versuch es noch einmal.';

/**
 * Abgleich mit einem anderen Gerät, direkt und ohne Server. Ein Gerät zeigt einen Code, das
 * andere antwortet mit einem eigenen. Beide Codes gehen per QR-Code oder als Text hinüber, damit
 * es auch auf Geräten ohne Kamera geht.
 */
export const Pairing = component$<{ state: RealmState }>(({ state }) => {
  const dialog = useSignal<HTMLDialogElement>();
  const peer = useSignal<NoSerialize<Peer>>();
  const ui = useStore<Ui>({
    step: 'start',
    code: '',
    link: '',
    input: '',
    scanning: false,
    hasCamera: false,
    local: false,
    message: '',
    copied: '',
    secure: true,
    unreachable: false,
    unsupported: '',
    linkUrl: '',
  });

  const reset = $(() => {
    peer.value?.close();
    peer.value = undefined;
    ui.step = 'start';
    ui.code = '';
    ui.link = '';
    ui.input = '';
    ui.scanning = false;
    ui.message = '';
    ui.copied = '';
    markPending(false);
  });

  const fail = $((e: unknown) => {
    peer.value?.close();
    peer.value = undefined;
    ui.scanning = false;
    ui.step = 'error';
    ui.message = errorText(e);
    markPending(false);
  });

  /** Läuft auf beiden Geräten, sobald die Codes ausgetauscht sind. */
  const exchange = $(async (p: Peer) => {
    try {
      const theirs = await p.exchange(JSON.stringify(realmOf(state)), {
        onOpen: () => {
          ui.step = 'busy';
          ui.message = 'Verbunden. Die Reiche werden abgeglichen …';
        },
        // Erst prüfen, dann bestätigen: Lehnt eine Seite ab, übernimmt keine etwas.
        validate: (json) => {
          let where: string | null;
          try {
            where = futureStamp(parseRealm(json));
          } catch {
            throw new RefusedError(
              'Das andere Gerät hat keine gültigen Daten geschickt.',
              'format'
            );
          }
          if (where) throw new RefusedError(futureMessage(where, 'Das andere Gerät'), 'data');
        },
      });
      if (peer.value !== p) return; // inzwischen abgebrochen
      const summary = mergeInto(state, parseRealm(theirs));
      p.close();
      peer.value = undefined;
      markPending(false);
      ui.step = 'done';
      ui.message = `Abgeglichen: ${summary}.`;
      showToast(state, `Abgeglichen: ${summary}`);
      void syncAll(state);
    } catch (e) {
      if (peer.value === p) await fail(e);
    }
  });

  const newPeer = $(async () => {
    const { Peer, peerSupported, peerUnsupportedMessage } = await import('../lib/peer');
    if (!peerSupported()) {
      throw new CodeError(peerUnsupportedMessage());
    }
    peer.value?.close();
    const p = new Peer({ stun: !ui.local });
    peer.value = noSerialize(p);
    return p;
  });

  const startOffer = $(async () => {
    ui.step = 'busy';
    ui.message = 'Code wird erzeugt …';
    try {
      const p = await newPeer();
      ui.code = await p.offer();
      const url = appUrl();
      ui.link = url ? codeLink(ui.code, url) : ui.code;
      markPending(true);
      ui.input = '';
      ui.message = '';
      ui.step = 'offer';
      void exchange(p);
    } catch (e) {
      await fail(e);
    }
  });

  /** Erstes Gerät: Antwort eingetragen oder gescannt. */
  const acceptAnswer = $(async (code: string) => {
    const p = peer.value;
    if (!p) return;
    ui.scanning = false;
    if (signalType(code) === 'offer') {
      ui.message = 'Das ist ein Code zum Beginnen. Hier gehört die Antwort vom anderen Gerät hin.';
      return;
    }
    try {
      await p.accept(code);
      ui.step = 'busy';
      ui.message = 'Verbinde …';
    } catch (e) {
      ui.message = errorText(e);
    }
  });

  /** Zweites Gerät: Code vom ersten eingetragen oder gescannt. */
  const answerOffer = $(async (code: string) => {
    ui.scanning = false;
    if (signalType(code) === 'answer') {
      ui.message = 'Das ist ein Antwort-Code. Hier gehört der Code vom ersten Gerät hin.';
      return;
    }
    ui.step = 'busy';
    ui.message = 'Antwort wird erzeugt …';
    try {
      const p = await newPeer();
      ui.code = await p.answer(code);
      const url = appUrl();
      ui.link = url ? codeLink(ui.code, url) : ui.code;
      markPending(true);
      ui.step = 'answer';
      ui.message = '';
      void exchange(p);
    } catch (e) {
      ui.step = 'join';
      ui.message = errorText(e);
      peer.value?.close();
      peer.value = undefined;
    }
  });

  const copy = $(async () => {
    // Über HTTP bleibt der Code markiert, wenn das Kopieren scheitert: zum Selbstkopieren.
    const el = document.getElementById('pair-code') as HTMLTextAreaElement | null;
    ui.copied = (await copyText(ui.link, el)) ? 'ok' : 'marked';
  });

  const share = $(async () => {
    try {
      await navigator.share({ text: ui.link });
    } catch {
      // abgebrochen
    }
  });

  const openDialog = $(async () => {
    ui.local = localStorage.getItem(LOCAL_KEY) === '1';
    ui.secure = window.isSecureContext;
    ui.unreachable = !ownUrl();
    ui.linkUrl = localStorage.getItem(LINK_URL_KEY) ?? '';
    // Ohne WebRTC gleich beim Öffnen sagen, nicht erst nach „Dieses Gerät beginnt“.
    const { peerSupported, peerUnsupportedMessage } = await import('../lib/peer');
    ui.unsupported = peerSupported() ? '' : peerUnsupportedMessage();
    if (!dialog.value?.open) dialog.value?.showModal();
    // Den Knopf fürs Live-Kamerabild gibt es nur mit Kamera und HTTPS.
    try {
      const devs = await navigator.mediaDevices?.enumerateDevices();
      ui.hasCamera = !!devs?.some((d) => d.kind === 'videoinput');
    } catch {
      ui.hasCamera = false;
    }
  });

  /**
   * Links aus QR-Codes und Messengern (…#pair=RDP1,…), Weitergabe zwischen Tabs und Erkennen eines
   * Neuladens. Läuft sofort, nicht erst wenn der Knopf zu sehen ist.
   */
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(
    ({ cleanup }) => {
      const channel =
        typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL()) : null;

      // Ein anderer Tab hat einen Antwort-Link geöffnet: Gehört die Antwort zu unserem Angebot?
      channel?.addEventListener('message', (e: MessageEvent) => {
        const d = e.data as { k?: string; code?: string; id?: string };
        if (d?.k !== 'answer' || typeof d.code !== 'string' || ui.step !== 'offer' || !peer.value) {
          return;
        }
        channel.postMessage({ k: 'taken', id: d.id });
        ui.input = d.code;
        void openDialog().then(() => acceptAnswer(d.code!));
      });

      const handleLink = async () => {
        if (!location.hash.startsWith(LINK_HASH)) return false;
        let raw = location.hash.slice(LINK_HASH.length);
        try {
          raw = decodeURIComponent(raw);
        } catch {
          // so lassen
        }
        // Den Code aus der Adresszeile nehmen, damit ein Neuladen ihn nicht noch einmal verwendet.
        history.replaceState(null, '', location.pathname + location.search);
        const code = extractCode(raw);
        const type = code ? signalType(code) : null;
        if (!code || !type) return false;

        if (type === 'offer') {
          // Läuft hier schon eine Kopplung, nicht dazwischenfunken.
          if (ACTIVE.includes(ui.step) && peer.value) return true;
          await reset();
          await openDialog();
          ui.step = 'join';
          ui.input = code;
          await answerOffer(code);
          return true;
        }

        // Antwort: Gehört sie zu diesem Tab, direkt verbinden …
        if (ui.step === 'offer' && peer.value) {
          await openDialog();
          ui.input = code;
          await acceptAnswer(code);
          return true;
        }
        // … sonst an den Tab weitergeben, in dem die Kopplung begonnen hat.
        await reset();
        await openDialog();
        ui.step = 'busy';
        ui.message = 'Antwort wird an die offene Kopplung übergeben …';
        const id = Math.random().toString(36).slice(2);
        const taken = await new Promise<boolean>((res) => {
          if (!channel) return res(false);
          const t = setTimeout(() => res(false), HANDOFF_MS);
          channel.addEventListener('message', (e: MessageEvent) => {
            const d = e.data as { k?: string; id?: string };
            if (d?.k === 'taken' && d.id === id) {
              clearTimeout(t);
              res(true);
            }
          });
          channel.postMessage({ k: 'answer', code, id });
        });
        ui.step = taken ? 'done' : 'error';
        ui.message = taken
          ? 'Antwort übergeben. Der Abgleich läuft im anderen Tab weiter, diesen kannst du schließen.'
          : 'Zu dieser Antwort gibt es hier keine offene Kopplung mehr. Wurde die Seite auf diesem Gerät zwischendurch neu geladen? Fang dann bitte auf beiden Geräten neu an.';
        return true;
      };

      void (async () => {
        let pendingSince = 0;
        try {
          pendingSince = Number(sessionStorage.getItem(PENDING_KEY())) || 0;
        } catch {
          pendingSince = 0;
        }
        if (await handleLink()) return;
        // Lief beim letzten Laden dieses Tabs eine Kopplung, hat der Browser die Seite neu geladen,
        // etwa weil eine andere App (Kamera) den Speicher brauchte. Die Verbindung ist dann weg.
        if (pendingSince && Date.now() - pendingSince < 30 * 60_000) {
          await reset();
          await openDialog();
          ui.step = 'error';
          ui.message =
            'Der Browser hat die Seite neu geladen, während du in einer anderen App warst (das tun Handys, um Speicher zu sparen). Die Verbindung ist dabei verloren gegangen. Fang bitte auf beiden Geräten neu an. Tipp: Den QR-Code mit der Kamera-App scannen und den Link öffnen, dann musst du nicht zurückwechseln.';
        }
      })();

      // Öffnet die Kamera-App den Link im selben Tab, ändert sich nur der Anker.
      const onHash = () => void handleLink();
      window.addEventListener('hashchange', onHash);
      cleanup(() => {
        window.removeEventListener('hashchange', onHash);
        channel?.close();
      });
    },
    { strategy: 'document-ready' }
  );

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const ownCode = (
    <>
      <div class="pair-code">
        <QrCode text={ui.link} label="QR-Code zum Scannen mit dem anderen Gerät" />
        <div class="pair-text">
          <label class="f" for="pair-code">
            {ui.link !== ui.code
              ? 'Oder als Link: schicken und auf dem anderen Gerät antippen'
              : 'Oder als Text, für Geräte ohne Kamera'}
          </label>
          <textarea
            id="pair-code"
            class="inp mono"
            readOnly
            rows={4}
            value={ui.link}
            onFocus$={(_, el) => el.select()}
          />
          <span class="row gap-top-sm">
            <button class="btn ghost sm" type="button" onClick$={copy}>
              {ui.copied === 'ok' ? 'Kopiert' : 'Kopieren'}
            </button>
            {canShare && (
              <button class="btn ghost sm" type="button" onClick$={share}>
                Teilen …
              </button>
            )}
          </span>
          {ui.copied === 'marked' && (
            <p class="hint gap-top-sm">
              Der Code ist markiert. Kopiere ihn über das Menü (lange tippen → Kopieren).
            </p>
          )}
        </div>
      </div>
    </>
  );

  const codeInput = (onSubmit: typeof acceptAnswer, label: string, button: string) => (
    <div class="gap-top">
      <label class="f" for="pair-input">
        {label}
      </label>
      {ui.scanning ? (
        <QrScanner
          onCode$={onSubmit}
          onError$={(msg) => {
            ui.scanning = false;
            ui.message = msg;
          }}
        />
      ) : (
        <textarea
          id="pair-input"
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
            onClick$={() => onSubmit(ui.input)}
          >
            {button}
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
  );

  return (
    <>
      <button
        class="btn ghost sm"
        type="button"
        aria-haspopup="dialog"
        data-tour="p2p"
        onClick$={async () => {
          // Läuft noch eine Kopplung (Dialog versehentlich geschlossen), dort weitermachen.
          if (ACTIVE.includes(ui.step) && peer.value) {
            dialog.value?.showModal();
            return;
          }
          await reset();
          await openDialog();
        }}
      >
        {ACTIVE.includes(ui.step) && peer.value ? 'Abgleich fortsetzen …' : 'Mit Gerät abgleichen'}
      </button>

      <dialog
        ref={dialog}
        class="profile pair"
        aria-labelledby="pair-title"
        // Kein Schließen per Tipp daneben: Auf dem Handy trifft man beim Zurückwechseln aus einer
        // anderen App leicht die Fläche neben dem Dialog. Zurück-Taste und Esc schließen nur,
        // solange keine Kopplung läuft; die Verbindung endet nur mit „Abbrechen“.
        preventdefault:cancel={ACTIVE.includes(ui.step)}
        onClose$={() => {
          if (!ACTIVE.includes(ui.step)) void reset();
        }}
      >
        <div class="pair-body">
          <h2 id="pair-title">Mit einem anderen Gerät abgleichen</h2>

          {ui.step === 'start' && (
            <>
              <p class="muted">
                Die Geräte verbinden sich direkt miteinander, ohne Server dazwischen. Beide Reiche
                werden zusammengeführt: Neues kommt dazu, Gelöschtes verschwindet, bei Änderungen
                gewinnt die jüngere. Beide Geräte brauchen dafür gleichzeitig diesen Dialog.
              </p>
              {!ui.secure && (
                <p class="hint">
                  Diese Seite läuft ohne HTTPS. Der Browser erlaubt dann kein Kamerabild in der
                  Seite, kein Teilen und nur eingeschränktes Kopieren. Scanne den QR-Code mit der
                  Kamera-App und öffne den Link, oder öffne die Seite über HTTPS.
                </p>
              )}
              {ui.unsupported && (
                <p class="hint bad" role="alert">
                  {ui.unsupported}
                </p>
              )}
              <div class="pair-choice">
                <button class="btn" type="button" disabled={!!ui.unsupported} onClick$={startOffer}>
                  Dieses Gerät beginnt
                </button>
                <button
                  class="btn ghost"
                  type="button"
                  disabled={!!ui.unsupported}
                  onClick$={() => {
                    ui.step = 'join';
                    ui.input = '';
                    ui.message = '';
                  }}
                >
                  Code vom anderen Gerät eingeben
                </button>
              </div>
              {ui.unreachable && (
                <div class="gap-top">
                  <label class="f" for="pair-url">
                    Adresse der App für andere Geräte
                  </label>
                  <input
                    id="pair-url"
                    class="inp"
                    type="url"
                    inputMode="url"
                    placeholder="z. B. http://192.168.x.y:8080/"
                    disabled={!!ui.unsupported}
                    value={ui.linkUrl}
                    onChange$={(_, el) => {
                      const url = cleanUrl(el.value);
                      ui.linkUrl = url ?? el.value.trim();
                      if (url || !el.value.trim()) localStorage.setItem(LINK_URL_KEY, url ?? '');
                    }}
                  />
                  <p class={['hint', 'gap-top-sm', ui.linkUrl && !cleanUrl(ui.linkUrl) && 'bad']}>
                    {ui.linkUrl && !cleanUrl(ui.linkUrl)
                      ? 'Das ist keine gültige Adresse.'
                      : ui.linkUrl
                        ? 'Der QR-Code wird ein Link zu dieser Adresse. Die Kamera-App des anderen Geräts öffnet ihn direkt. Nimm dieselbe Adresse, die das andere Gerät sonst nutzt, damit der Abgleich in dessen Daten landet.'
                        : 'Diese Seite läuft unter localhost oder in der Desktop-App. Andere Geräte erreichen diese Adresse nicht, deshalb enthält der QR-Code nur den Code. Gib hier an, unter welcher Adresse sie die App öffnen (etwa dein Homelab), dann wird er ein Link.'}
                  </p>
                </div>
              )}
              <label class="check gap-top">
                <input
                  type="checkbox"
                  checked={ui.local}
                  disabled={!!ui.unsupported}
                  onChange$={(_, el) => {
                    ui.local = el.checked;
                    localStorage.setItem(LOCAL_KEY, el.checked ? '1' : '0');
                  }}
                />
                <span>
                  Nur im eigenen Netz verbinden
                  <small>
                    Ohne öffentlichen STUN-Server (Cloudflare, Google). Der hilft Geräten in
                    verschiedenen Netzen, sich zu finden, und sieht dabei nur die IP-Adresse.
                  </small>
                </span>
              </label>
            </>
          )}

          {ui.step === 'offer' && (
            <>
              <p>
                <b>1.</b> Mit dem anderen Gerät diesen QR-Code scannen (die Kamera-App erkennt den
                Link und öffnet die App) oder den Link hinüberschicken und dort antippen.
              </p>
              {ownCode}
              {codeInput(acceptAnswer, '2. Antwort vom anderen Gerät', 'Verbinden')}
            </>
          )}

          {ui.step === 'join' &&
            codeInput(answerOffer, 'Code vom ersten Gerät', 'Antwort erzeugen')}

          {ui.step === 'answer' && (
            <>
              <p>
                Jetzt diese Antwort mit dem ersten Gerät scannen oder den Link dorthin schicken und
                antippen (oder dort einfügen). Der Abgleich startet von selbst.
              </p>
              {ownCode}
              <p class="muted gap-top">
                Warte auf das andere Gerät … Du kannst zwischendurch in eine andere App wechseln,
                der Dialog bleibt offen.
              </p>
            </>
          )}

          {ui.step === 'busy' && (
            <p class="gap-top" role="status">
              {ui.message}
            </p>
          )}

          {ui.message && ['offer', 'join', 'done', 'error'].includes(ui.step) && (
            <p class={['hint', 'gap-top', ui.step !== 'done' && 'bad']} role="status">
              {ui.message}
            </p>
          )}

          <div class="row gap-top">
            {(ui.step === 'error' || ui.step === 'join' || ui.step === 'offer') && (
              <button class="btn ghost sm" type="button" onClick$={reset}>
                Von vorn
              </button>
            )}
            <button
              class="btn ghost sm"
              type="button"
              onClick$={async () => {
                await reset();
                dialog.value?.close();
              }}
            >
              {ui.step === 'done' ? 'Fertig' : 'Abbrechen'}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
});
