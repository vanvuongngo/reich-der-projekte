/**
 * Abgleich über den eigenen Abgleich-Dienst (server/sync-server.ts): für unterwegs, wenn die
 * Geräte nicht gleichzeitig online sind oder sich nicht direkt erreichen.
 *
 * Ablauf: Stand vom Dienst holen, entschlüsseln, mit dem eigenen zusammenführen (mergeRealm),
 * verschlüsseln und zurücklegen. Hat ein anderes Gerät inzwischen abgelegt, meldet der Dienst
 * einen Konflikt, und es geht mit dessen Stand von vorn los.
 *
 * Alles ist Ende-zu-Ende verschlüsselt. Aus dem Sync-Schlüssel (32 Zufallsbytes, nur auf den
 * Geräten) werden per HKDF drei Dinge abgeleitet: die Kennung des Reichs auf dem Dienst, der
 * Zugangs-Token und der AES-GCM-Schlüssel. Der Dienst sieht nie den Schlüssel und nie den Inhalt.
 */
import { certRejected, syncFetch } from './client-cert';
import { MAX_CLOCK_SKEW, canonical, futureMessage, futureStamp, mergeRealm } from './merge';
import { cleanUrl } from './pairing';
import type { JoinTarget } from './realms';
import { createRealm, currentRealm, scopedKey } from './realms';
import { parseRealm } from './storage';
import type { Realm } from './types';

export interface SyncConfig {
  /** Adresse des Dienstes mit Schrägstrich am Ende, z. B. https://sync.example.org/ */
  server: string;
  /** Sync-Schlüssel, 43 Zeichen base64url. */
  key: string;
}

export class CloudError extends Error {}

/** Grundschlüssel; je Reich eigener Sync-Schlüssel (scopedKey). */
export const CONFIG_KEY = 'reich-der-projekte:sync';
const PREFIX = 'RDS1';
const SALT = 'reich-der-projekte/sync/v1';
/** Kopf vor den verschlüsselten Daten: Formatversion und ob gzip-komprimiert. */
const FORMAT = 1;
const GZIP = 1;

/** Bytes mit gewöhnlichem ArrayBuffer, wie WebCrypto sie verlangt. */
type Bytes = Uint8Array<ArrayBuffer>;

const b64url = (bytes: Bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

function fromB64url(s: string): Bytes {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** btoa verträgt keine großen Arrays am Stück. */
function bigB64url(bytes: Bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const KEY_RE = /^[A-Za-z0-9_-]{43}$/;

export function newSyncKey(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export const cryptoAvailable = () =>
  typeof crypto !== 'undefined' && typeof crypto.subtle?.importKey === 'function';

/** Prüft die Adresse eines Dienstes und ergänzt den Schrägstrich. Null, wenn ungültig. */
export const cleanServer = cleanUrl;

/** Text für QR-Code und Link: RDS1,<schlüssel>,<adresse des dienstes> */
export const syncCode = (cfg: SyncConfig) => `${PREFIX},${cfg.key},${cfg.server}`;

/** Anker in Links, die ein Gerät mit dem Abgleich-Dienst verbinden. */
export const SYNC_HASH = '#sync=';

/** Link zur App, der dieses Reich auf dem anderen Gerät verbindet. Der Anker geht an keinen Server. */
export const syncLink = (cfg: SyncConfig, appUrl: string) =>
  `${appUrl}${SYNC_HASH}${syncCode(cfg)}`;

/** Liest Schlüssel und Dienst aus einem Code oder Link. Null, wenn keiner drin ist. */
export function parseSyncCode(text: string): SyncConfig | null {
  let t = text.replace(/\s+/g, '');
  if (/%2C/i.test(t)) {
    try {
      t = decodeURIComponent(t);
    } catch {
      // so lassen
    }
  }
  const i = t.indexOf(PREFIX + ',');
  if (i < 0) return null;
  const [, key, ...rest] = t.slice(i).split(',');
  const server = cleanServer(rest.join(','));
  if (!KEY_RE.test(key ?? '') || !server) return null;
  return { key, server };
}

// --- Gespeicherte Verbindung -----------------------------------------------------------------
//
// Je Reich im localStorage: die Adresse des Dienstes und der Sync-Schlüssel. In der App liegt der
// Schlüssel stattdessen im Schlüsselbund des Systems (Rust-Befehle `sync_key_*`); im
// localStorage steht dann nur `{ server, secure }`.
// Beim Start lädt `loadSyncKey` ihn in den Arbeitsspeicher, danach liest `loadSyncConfig`
// synchron wie bisher. Ohne Schlüsselbund (Browser, Linux ohne Secret Service)
// bleibt alles im localStorage; ein solcher Eintrag gilt weiter, auch in der App.

interface StoredConfig {
  server?: string;
  key?: string;
  /** Der Schlüssel liegt im sicheren Speicher. */
  secure?: boolean;
}

/** Sicherer Speicher für Sync-Schlüssel, je Reich (interne Kennung). */
export interface KeyStore {
  get(realm: string): Promise<string | null>;
  set(realm: string, key: string): Promise<void>;
  delete(realm: string): Promise<void>;
}

const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

const tauriStore: KeyStore = {
  get: (realm) => invoke<string | null>('sync_key_get', { realm }),
  set: (realm, key) => invoke('sync_key_set', { realm, key }),
  delete: (realm) => invoke('sync_key_delete', { realm }),
};

let storeOverride: KeyStore | null | undefined;
const keyStore = (): KeyStore | null =>
  storeOverride !== undefined ? storeOverride : inTauri() ? tauriStore : null;

/** Nur für Tests: anderen Speicher nehmen (`null`: keinen); `undefined` stellt zurück. */
export function setKeyStore(store: KeyStore | null | undefined) {
  storeOverride = store;
  keys.clear();
}

/** Schlüssel aus dem sicheren Speicher, je Reich. */
const keys = new Map<string, string>();
/** Laufende Zugriffe auf den sicheren Speicher, je Reich nacheinander. */
const queues = new Map<string, Promise<void>>();

function queue(realm: string, job: () => Promise<void>): Promise<void> {
  const next = (queues.get(realm) ?? Promise.resolve()).then(job).catch(() => {
    // Sicherer Speicher nicht erreichbar: Es bleibt beim localStorage.
  });
  queues.set(realm, next);
  return next;
}

function readStored(realm: string): StoredConfig | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(scopedKey(CONFIG_KEY, realm)) ?? 'null');
    return raw && typeof raw === 'object' ? (raw as StoredConfig) : null;
  } catch {
    return null;
  }
}

function writeStored(realm: string, value: StoredConfig | null) {
  try {
    const k = scopedKey(CONFIG_KEY, realm);
    if (value) localStorage.setItem(k, JSON.stringify(value));
    else localStorage.removeItem(k);
  } catch {
    // ohne localStorage nur für diese Sitzung
  }
}

/** Legt den Schlüssel in den sicheren Speicher und nimmt ihn aus dem localStorage. */
function moveToStore(store: KeyStore, realm: string, cfg: SyncConfig): Promise<void> {
  return queue(realm, async () => {
    await store.set(realm, cfg.key);
    // Inzwischen getrennt oder anders verbunden: nichts überschreiben.
    const now = readStored(realm);
    if (now?.key !== cfg.key || now.server !== cfg.server) return;
    keys.set(realm, cfg.key);
    writeStored(realm, { server: cfg.server, secure: true });
  });
}

/** Holt beim Start den Schlüssel des geöffneten Reichs aus dem sicheren Speicher. */
export async function loadSyncKey(): Promise<void> {
  const store = keyStore();
  const realm = currentRealm().id;
  const raw = readStored(realm);
  if (!store || !raw?.secure) return;
  try {
    const key = await store.get(realm);
    if (key) keys.set(realm, key);
    // Nicht mehr da (etwa von Hand aus dem Schlüsselbund gelöscht): neu verbinden.
    else writeStored(realm, null);
  } catch {
    // Speicher gerade nicht erreichbar: bis zum nächsten Start getrennt, die Adresse bleibt.
  }
}

export function loadSyncConfig(): SyncConfig | null {
  const realm = currentRealm().id;
  const raw = readStored(realm);
  if (!raw) return null;
  const server = cleanServer(raw.server ?? '');
  const key = raw.secure ? keys.get(realm) : raw.key;
  return server && KEY_RE.test(key ?? '') ? { server, key: key! } : null;
}

/**
 * Speichert die Verbindung, `null` trennt. `id`: für ein anderes Reich als das geöffnete (beim
 * Verbinden in ein anderes Reich). Gilt sofort; der Umzug in den sicheren Speicher folgt, das
 * Versprechen ist erfüllt, wenn er durch ist.
 */
export function saveSyncConfig(cfg: SyncConfig | null, id?: string): Promise<void> {
  const realm = id ?? currentRealm().id;
  const store = keyStore();
  if (!cfg) {
    keys.delete(realm);
    writeStored(realm, null);
    return store ? queue(realm, () => store.delete(realm)) : Promise.resolve();
  }
  // Erst im localStorage, damit nichts verloren geht, wenn die App vorher beendet wird.
  keys.delete(realm);
  writeStored(realm, { server: cfg.server, key: cfg.key });
  return store ? moveToStore(store, realm, cfg) : Promise.resolve();
}

/** Wie oft eine sichtbare App beim Dienst nachsieht, in Minuten; 0 = nie. Gilt fürs Gerät. */
export const INTERVAL_KEY = 'reich-der-projekte:sync-interval';
export const INTERVAL_CHOICES = [0, 2, 5, 15, 60, 1440] as const;
export const INTERVAL_DEFAULT = 2;

/** Text für die Auswahl: „Alle 2 Minuten“, „Jede Stunde“, „Einmal am Tag“. */
export function intervalLabel(minutes: number): string {
  if (!minutes) return 'Aus – nur beim Öffnen und nach Änderungen';
  if (minutes === 1440) return 'Einmal am Tag';
  if (minutes === 60) return 'Jede Stunde';
  return `Alle ${minutes} Minuten`;
}
/** Ereignis am window: Der Abstand wurde auf diesem Gerät geändert. */
export const INTERVAL_CHANGED = 'reich-abgleich-takt';

export function loadSyncInterval(): number {
  try {
    const raw = localStorage.getItem(INTERVAL_KEY);
    return INTERVAL_CHOICES.find((m) => String(m) === raw) ?? INTERVAL_DEFAULT;
  } catch {
    return INTERVAL_DEFAULT;
  }
}

export function saveSyncInterval(minutes: number) {
  if (!(INTERVAL_CHOICES as readonly number[]).includes(minutes)) return;
  try {
    localStorage.setItem(INTERVAL_KEY, String(minutes));
  } catch {
    // ohne localStorage nur bis zum Neuladen
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(INTERVAL_CHANGED));
}

/**
 * Verbindet ein anderes Reich dieses Geräts, oder ein neues, mit dem Dienst. Geöffnet wird es
 * danach über seine Adresse und gleicht beim Start ab. Liefert seinen Kurznamen.
 */
export async function joinElsewhere(
  cfg: SyncConfig,
  target: Exclude<JoinTarget, { kind: 'hier' }>
): Promise<string> {
  // Der Name ist nur übernommen: Beim Abgleich gilt der vom anderen Gerät mit seiner Zeit.
  const r = target.kind === 'neu' ? createRealm(target.name, undefined, false) : target.realm;
  // Abwarten: Gleich danach wird die Seite neu geladen.
  await saveSyncConfig(cfg, r.id);
  return r.slug;
}

interface Keys {
  id: string;
  token: string;
  aes: CryptoKey;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export async function deriveKeys(key: string): Promise<Keys> {
  if (!cryptoAvailable()) {
    throw new CloudError(
      'Verschlüsselung ist hier nicht verfügbar. Der Abgleich-Dienst braucht die App über HTTPS.'
    );
  }
  if (!KEY_RE.test(key)) throw new CloudError('Der Sync-Schlüssel ist ungültig.');
  const master = await crypto.subtle.importKey('raw', fromB64url(key), 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ]);
  const params = (info: string) => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: enc.encode(SALT),
    info: enc.encode(info),
  });
  const bits = async (info: string) =>
    b64url(new Uint8Array(await crypto.subtle.deriveBits(params(info), master, 256)));
  const aes = await crypto.subtle.deriveKey(
    params('daten'),
    master,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return { id: await bits('kennung'), token: await bits('zugang'), aes };
}

async function pipe(data: Bytes, stream: GenericTransformStream): Promise<Bytes> {
  const out = new Blob([data]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const canGzip = () => typeof CompressionStream === 'function';

export async function encryptRealm(keys: Keys, realm: Realm): Promise<string> {
  let plain: Bytes = enc.encode(JSON.stringify(realm));
  const flags = canGzip() ? GZIP : 0;
  if (flags & GZIP) plain = await pipe(plain, new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      // Die Kennung des Reichs gehört mit zur Prüfsumme: Daten lassen sich nicht unter ein
      // anderes Reich schieben.
      { name: 'AES-GCM', iv, additionalData: enc.encode(keys.id) },
      keys.aes,
      plain
    )
  );
  const out = new Uint8Array(2 + iv.length + cipher.length);
  out.set([FORMAT, flags]);
  out.set(iv, 2);
  out.set(cipher, 2 + iv.length);
  return bigB64url(out);
}

export async function decryptRealm(keys: Keys, data: string): Promise<Realm> {
  let bytes: Bytes;
  try {
    bytes = fromB64url(data);
  } catch {
    throw new CloudError('Der Stand auf dem Abgleich-Dienst ist beschädigt.');
  }
  if (bytes[0] !== FORMAT || bytes.length < 2 + 12 + 16) {
    throw new CloudError('Der Stand auf dem Abgleich-Dienst hat ein unbekanntes Format.');
  }
  let plain: Bytes;
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes.subarray(2, 14), additionalData: enc.encode(keys.id) },
        keys.aes,
        bytes.subarray(14)
      )
    );
  } catch {
    throw new CloudError(
      'Der Stand auf dem Abgleich-Dienst lässt sich nicht entschlüsseln: falscher Schlüssel oder verändert.'
    );
  }
  if (bytes[1] & GZIP) {
    if (!canGzip()) throw new CloudError('Dieser Browser kann den Stand nicht entpacken.');
    plain = await pipe(plain, new DecompressionStream('gzip'));
  }
  return parseRealm(dec.decode(plain));
}

const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 120) return m === 1 ? '1 Minute' : `${m} Minuten`;
  const h = Math.round(ms / 3_600_000);
  return h < 48 ? `${h} Stunden` : `${Math.round(ms / 86_400_000)} Tage`;
};

type Fetch = typeof fetch;

interface Reply {
  status: number;
  body: {
    ok?: boolean;
    version?: number;
    data?: string;
    now?: number;
    error?: string;
    invite?: boolean;
  };
}

const CERT_MESSAGE =
  'Der Abgleich-Dienst verlangt ein gültiges Client-Zertifikat (mTLS). In der App lässt es sich ' +
  'unter Abgleich-Dienst → „Client-Zertifikat“ importieren.';

async function call(fetchFn: Fetch, url: string, init: RequestInit = {}): Promise<Reply> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, cache: 'no-store' });
  } catch (e) {
    if (certRejected(e)) throw new CloudError(CERT_MESSAGE);
    throw new CloudError('Der Abgleich-Dienst ist nicht erreichbar. Bist du online?');
  }
  const text = await res.text().catch(() => '');
  // nginx mit ssl_verify_client beantwortet fehlende oder abgelehnte Zertifikate mit 400 und einer
  // HTML-Seite („No required SSL certificate was sent“, „The SSL certificate error“).
  if (res.status === 400 && /SSL certificate/i.test(text)) throw new CloudError(CERT_MESSAGE);
  let body: Reply['body'] = {};
  try {
    body = JSON.parse(text) as Reply['body'];
  } catch {
    body = {};
  }
  return { status: res.status, body };
}

/** Fehlermeldung für eine Antwort des Dienstes. Seine eigenen Texte zeigen wir nicht an. */
function failure(r: Reply): CloudError {
  const e = r.body.error ?? '';
  const limit = /höchstens (\d+)/.exec(e)?.[1];
  const text =
    r.status === 403 && /code/i.test(e)
      ? 'Der Zugangscode fehlt oder ist falsch. Du bekommst ihn vom Betreiber des Abgleich-Dienstes.'
      : r.status === 403 && limit
        ? `Dein Zugang erlaubt ${limit === '1' ? 'ein Reich, und das gibt' : `höchstens ${limit} Reiche, und die gibt`} es schon. Verbinde dieses Gerät stattdessen per Sync-Code mit einem deiner Reiche.`
        : r.status === 403 && /gesperrt/.test(e)
          ? 'Dein Zugang zum Abgleich-Dienst ist gesperrt. Melde dich beim Betreiber.'
          : r.status === 403 && /gelöscht/.test(e)
            ? 'Dein Zugang zum Abgleich-Dienst besteht nicht mehr. Melde dich beim Betreiber.'
            : (
                {
                  401: 'Der Abgleich-Dienst verlangt einen Zugangs-Token.',
                  402: 'Dein Zugang zum Abgleich-Dienst ist abgelaufen. Verlängere ihn beim Betreiber.',
                  403: 'Der Abgleich-Dienst kennt diesen Sync-Schlüssel nicht.',
                  413: 'Das Reich ist zu groß für den Abgleich-Dienst.',
                  429: 'Zu viele Abgleiche in kurzer Zeit. Gleich noch einmal versuchen.',
                  507: 'Der Speicher des Abgleich-Dienstes ist voll. Melde dich beim Betreiber.',
                } as Record<number, string>
              )[r.status];
  return new CloudError(text ?? `Der Abgleich-Dienst antwortet mit einem Fehler (${r.status}).`);
}

/** Zugang abgelaufen, gesperrt oder gelöscht: Das Reich lässt sich noch holen, aber nicht ändern. */
const readOnly = (r: Reply) =>
  r.status === 402 || (r.status === 403 && /gesperrt|gelöscht/.test(r.body.error ?? ''));

/** Uhr dieses Geräts gegen die Uhr des Dienstes, aus denselben Gründen wie beim direkten Abgleich. */
function checkServerClock(serverNow: number | undefined, ours: number) {
  if (typeof serverNow !== 'number') return;
  const diff = ours - serverNow;
  if (Math.abs(diff) <= MAX_CLOCK_SKEW) return;
  throw new CloudError(
    `Die Uhr dieses Geräts geht ${minutes(Math.abs(diff))} ${diff > 0 ? 'vor' : 'nach'}. ` +
      'Abgleich abgelehnt, damit keine falschen Änderungen gewinnen. Stell die Uhrzeit automatisch ein.'
  );
}

/** Prüft, ob unter der Adresse ein Abgleich-Dienst antwortet. */
export async function checkServer(server: string, fetchFn: Fetch = syncFetch) {
  const r = await call(fetchFn, `${server}v1/health`);
  if (r.status !== 200 || r.body.ok !== true) {
    throw new CloudError('Unter dieser Adresse antwortet kein Abgleich-Dienst.');
  }
  return { needsCode: r.body.invite === true };
}

/**
 * Holt den Stand vom Dienst, ohne etwas abzulegen: Vor dem Verbinden zeigen, welches Reich dort
 * liegt. Null, wenn dort noch nichts liegt.
 */
export async function peekRealm(
  cfg: SyncConfig,
  opts: { fetchFn?: Fetch } = {}
): Promise<Realm | null> {
  const keys = await deriveKeys(cfg.key);
  const got = await call(opts.fetchFn ?? syncFetch, `${cfg.server}v1/realm/${keys.id}`, {
    headers: { Authorization: `Bearer ${keys.token}` },
  });
  if (got.status === 404) return null;
  if (got.status === 200 && typeof got.body.data === 'string') {
    return decryptRealm(keys, got.body.data);
  }
  throw failure(got);
}

export interface SyncResult {
  /** Zusammengeführter Stand, so wie er jetzt auch auf dem Dienst liegt. */
  realm: Realm;
  /** Ob dieses Gerät etwas hochgeladen hat. */
  uploaded: boolean;
  /**
   * Gesetzt, wenn der Zugang nur noch Lesen erlaubt (abgelaufen, gesperrt): Neues vom Dienst ist
   * übernommen, eigene Änderungen bleiben auf dem Gerät. Enthält die Meldung dazu.
   */
  readOnly?: string;
}

/**
 * Ein Abgleich: holen, zusammenführen, zurücklegen. Den Zugangscode (`code`) braucht es nur beim
 * ersten Ablegen eines neuen Reichs.
 */
export async function syncOnce(
  cfg: SyncConfig,
  local: Realm,
  opts: { fetchFn?: Fetch; now?: () => number; code?: string } = {}
): Promise<SyncResult> {
  const fetchFn = opts.fetchFn ?? syncFetch;
  const now = opts.now ?? Date.now;
  const keys = await deriveKeys(cfg.key);
  const url = `${cfg.server}v1/realm/${keys.id}`;
  const auth = { Authorization: `Bearer ${keys.token}` };

  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await call(fetchFn, url, { headers: auth });
    let remote: Realm | null = null;
    let version: number | null = null;
    if (got.status === 200 && typeof got.body.data === 'string') {
      checkServerClock(got.body.now, now());
      remote = await decryptRealm(keys, got.body.data);
      const where = futureStamp(remote, now());
      if (where) throw new CloudError(futureMessage(where, 'Der Stand auf dem Abgleich-Dienst'));
      version = got.body.version ?? null;
    } else if (got.status === 404) {
      checkServerClock(got.body.now, now());
    } else {
      throw failure(got);
    }

    const merged = remote ? mergeRealm(local, remote, now()) : mergeRealm(local, local, now());
    // Nichts Neues von diesem Gerät: nicht hochladen.
    if (remote && canonical(merged) === canonical(mergeRealm(remote, remote, now()))) {
      return { realm: merged, uploaded: false };
    }
    const put = await call(fetchFn, url, {
      method: 'PUT',
      headers: {
        ...auth,
        'Content-Type': 'application/json',
        // Das Protokoll nennt den Zugangscode noch Einladung.
        ...(opts.code ? { 'X-Invite': opts.code } : {}),
      },
      body: JSON.stringify({ data: await encryptRealm(keys, merged), base: version }),
    });
    if (put.status === 200) return { realm: merged, uploaded: true };
    if (remote && readOnly(put))
      return { realm: merged, uploaded: false, readOnly: failure(put).message };
    if (put.status !== 409) throw failure(put);
    // Ein anderes Gerät war schneller: mit dessen Stand noch einmal.
    local = merged;
  }
  throw new CloudError('Mehrere Geräte gleichen gerade gleichzeitig ab. Gleich noch einmal.');
}
