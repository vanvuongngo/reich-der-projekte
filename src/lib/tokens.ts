/**
 * Tokens für GitHub und Gitea, je Server (z. B. `https://github.com`). Sie bleiben auf diesem
 * Gerät: nicht im Reich, nicht im Export und nicht im Abgleich mit anderen Geräten.
 *
 * In der Desktop-App liegen sie im Schlüsselbund des Systems (Rust-Befehle `token_*` in
 * src-tauri). Sonst, im Browser oder ohne Schlüsselbund, verschlüsselt im localStorage: Aus einem
 * Passwort, das nur der Mensch kennt, wird per PBKDF2 ein AES-256-GCM-Schlüssel. Gespeichert sind
 * nur Salt, ein Prüfwert und die verschlüsselten Tokens. Nach dem Entsperren liegt der Schlüssel
 * bis zum Schließen des Tabs im sessionStorage, damit Neuladen nicht erneut fragt.
 */

export const TOKENS_KEY = 'reich-der-projekte:tokens';
export const SESSION_KEY = 'reich-der-projekte:tokens-schluessel';
export const PBKDF2_ITERATIONS = 600_000;

interface Sealed {
  iv: string;
  ct: string;
}

interface Entry {
  /** Konto, dem der Token gehört (zur Anzeige). */
  login: string;
  /** Liegt im Schlüsselbund des Systems. */
  keychain?: boolean;
  /** Verschlüsselt mit dem Passwort. */
  sealed?: Sealed;
}

interface Stored {
  v: 2;
  /** Gesetzt, sobald es ein Passwort gibt. */
  lock?: { salt: string; iterations: number; check: Sealed };
  entries: Record<string, Entry>;
}

/** Server → Konto. Ohne die Tokens selbst. */
export type TokenLogins = Record<string, string>;

/** Was die Oberfläche über die Tokens wissen darf. */
export interface TokenStatus {
  logins: TokenLogins;
  /** Es gibt ein Passwort. */
  hasPassword: boolean;
  /** Es gibt verschlüsselte Tokens, aber der Schlüssel fehlt noch (Passwort eingeben). */
  locked: boolean;
  /** Der Schlüssel ist da: Neue Tokens lassen sich ohne Passwort verschlüsseln. */
  unlocked: boolean;
}

export class TokenError extends Error {}

const cache = new Map<string, string>();
let key: CryptoKey | null = null;

const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

// --- Speicher -----------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isSealed = (v: unknown): v is Sealed =>
  isObj(v) && typeof v.iv === 'string' && typeof v.ct === 'string';

function read(): Stored {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(TOKENS_KEY) ?? '{}');
  } catch {
    raw = {};
  }
  if (!isObj(raw) || raw.v !== 2) return { v: 2, entries: {} };
  const list = raw.entries;
  const entries: Record<string, Entry> = {};
  if (isObj(list)) {
    for (const [origin, e] of Object.entries(list)) {
      if (!isObj(e)) continue;
      const login = typeof e.login === 'string' ? e.login : '';
      if (e.keychain === true) entries[origin] = { login, keychain: true };
      else if (isSealed(e.sealed)) entries[origin] = { login, sealed: e.sealed };
    }
  }
  const l = isObj(raw.lock) ? raw.lock : null;
  const lock =
    l && typeof l.salt === 'string' && typeof l.iterations === 'number' && isSealed(l.check)
      ? { salt: l.salt, iterations: l.iterations, check: l.check }
      : undefined;
  return { v: 2, entries, ...(lock && { lock }) };
}

function write(s: Stored) {
  try {
    localStorage.setItem(TOKENS_KEY, JSON.stringify(s));
  } catch {
    // Speicher blockiert: Der Token gilt dann nur bis zum Neuladen.
  }
}

function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

// --- Verschlüsselung ----------------------------------------------------------------------

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
/** Bytes mit gewöhnlichem ArrayBuffer, wie WebCrypto sie verlangt. */
type Bytes = Uint8Array<ArrayBuffer>;
const unb64 = (s: string): Bytes => {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** Prüftext: Lässt er sich entschlüsseln, stimmt das Passwort. */
const CHECK = 'reich-der-projekte';

async function deriveKey(password: string, salt: Bytes, iterations: number) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    // Exportierbar nur, um ihn für diesen Tab im sessionStorage zu halten.
    true,
    ['encrypt', 'decrypt']
  );
}

/** Verschlüsselt, gebunden an den Zweck (Server bzw. Prüfwert). */
async function seal(k: CryptoKey, text: string, bind: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(bind) },
    k,
    enc.encode(text)
  );
  return { iv: b64(iv), ct: b64(ct) };
}

async function open(k: CryptoKey, s: Sealed, bind: string): Promise<string | null> {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(s.iv), additionalData: enc.encode(bind) },
      k,
      unb64(s.ct)
    );
    return dec.decode(pt);
  } catch {
    return null;
  }
}

async function keepInSession(k: CryptoKey) {
  const raw = await crypto.subtle.exportKey('raw', k);
  session()?.setItem(SESSION_KEY, b64(raw));
}

async function keyFromSession(): Promise<CryptoKey | null> {
  const raw = session()?.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return await crypto.subtle.importKey('raw', unb64(raw), 'AES-GCM', true, [
      'encrypt',
      'decrypt',
    ]);
  } catch {
    return null;
  }
}

/** Entschlüsselt alle Tokens mit dem Schlüssel in den Zwischenspeicher. */
async function openAll(s: Stored, k: CryptoKey) {
  for (const [origin, e] of Object.entries(s.entries)) {
    if (!e.sealed) continue;
    const t = await open(k, e.sealed, origin);
    if (t) cache.set(origin, t);
  }
}

// --- Öffentliche Funktionen ---------------------------------------------------------------

/** Stand für die Oberfläche. */
export function tokenStatus(): TokenStatus {
  const s = read();
  const logins: TokenLogins = {};
  for (const [origin, e] of Object.entries(s.entries)) logins[origin] = e.login;
  return {
    logins,
    hasPassword: !!s.lock,
    locked: !key && Object.values(s.entries).some((e) => e.sealed),
    unlocked: !!key,
  };
}

/** Lädt die Tokens beim Start: Schlüsselbund und, falls entsperrt, die verschlüsselten. */
export async function loadTokens(): Promise<TokenStatus> {
  const s = read();
  cache.clear();
  key = null;
  let changed = false;
  for (const [origin, e] of Object.entries(s.entries)) {
    if (!e.keychain) continue;
    let t: string | null = null;
    if (inTauri()) {
      try {
        t = await invoke<string | null>('token_get', { origin });
      } catch {
        t = null;
      }
    }
    if (t) cache.set(origin, t);
    else if (inTauri()) {
      // Nicht mehr im Schlüsselbund: vergessen.
      delete s.entries[origin];
      changed = true;
    }
  }
  if (changed) write(s);
  if (s.lock) {
    const k = await keyFromSession();
    if (k && (await open(k, s.lock.check, CHECK)) === CHECK) {
      key = k;
      await openAll(s, k);
    } else {
      session()?.removeItem(SESSION_KEY);
    }
  }
  return tokenStatus();
}

/** Der Token für einen Server, falls er da und entsperrt ist. */
export const tokenFor = (origin: string): string | undefined => cache.get(origin);

/** Ob für den Server ein Token gespeichert ist, der erst nach dem Entsperren verfügbar wird. */
export const isLocked = (origin: string) => !cache.has(origin) && !!read().entries[origin]?.sealed;

/**
 * Entsperrt mit dem Passwort, oder legt es fest, wenn es noch keins gibt. Wirft TokenError bei
 * falschem Passwort.
 */
export async function unlock(password: string): Promise<TokenStatus> {
  if (!password) throw new TokenError('Bitte das Passwort eingeben.');
  const s = read();
  if (s.lock) {
    const k = await deriveKey(password, unb64(s.lock.salt), s.lock.iterations);
    if ((await open(k, s.lock.check, CHECK)) !== CHECK) {
      throw new TokenError('Das Passwort stimmt nicht.');
    }
    key = k;
    await openAll(s, k);
  } else {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const k = await deriveKey(password, salt, PBKDF2_ITERATIONS);
    s.lock = { salt: b64(salt), iterations: PBKDF2_ITERATIONS, check: await seal(k, CHECK, CHECK) };
    key = k;
  }
  write(s);
  await keepInSession(key);
  return tokenStatus();
}

/**
 * Speichert einen (schon geprüften) Token: in der Desktop-App im Schlüsselbund, sonst
 * verschlüsselt. Dafür muss entsperrt sein (oder `password` gegeben, siehe `unlock`).
 * Liefert, wo er liegt.
 */
export async function saveToken(
  origin: string,
  token: string,
  login: string,
  password?: string
): Promise<'keychain' | 'encrypted'> {
  if (inTauri()) {
    try {
      await invoke('token_set', { origin, token });
      const s = read();
      s.entries[origin] = { login, keychain: true };
      write(s);
      cache.set(origin, token);
      return 'keychain';
    } catch {
      // Kein Schlüsselbund: verschlüsselt wie im Browser.
    }
  }
  if (!key) {
    if (!password) throw new TokenError('NEED_PASSWORD');
    await unlock(password);
  }
  const s = read();
  s.entries[origin] = { login, sealed: await seal(key!, token, origin) };
  write(s);
  cache.set(origin, token);
  return 'encrypted';
}

/** Vergisst den Token für einen Server. */
export async function removeToken(origin: string) {
  const s = read();
  const e = s.entries[origin];
  delete s.entries[origin];
  // Kein verschlüsselter Token mehr: Passwort verwerfen, der nächste legt ein neues fest.
  if (!Object.values(s.entries).some((x) => x.sealed)) dropLock(s);
  write(s);
  cache.delete(origin);
  if (e?.keychain && inTauri()) {
    try {
      await invoke('token_delete', { origin });
    } catch {
      // Nichts im Schlüsselbund: auch gut.
    }
  }
}

function dropLock(s: Stored) {
  delete s.lock;
  key = null;
  session()?.removeItem(SESSION_KEY);
}

/** Passwort vergessen: die verschlüsselten Tokens und das Passwort löschen. */
export function forgetPassword(): TokenStatus {
  const s = read();
  for (const [origin, e] of Object.entries(s.entries)) {
    if (!e.sealed) continue;
    delete s.entries[origin];
    cache.delete(origin);
  }
  dropLock(s);
  write(s);
  return tokenStatus();
}

/** Sperrt wieder: Schlüssel und entschlüsselte Tokens vergessen (bis zum nächsten Entsperren). */
export function lockTokens(): TokenStatus {
  const s = read();
  for (const [origin, e] of Object.entries(s.entries)) if (e.sealed) cache.delete(origin);
  key = null;
  session()?.removeItem(SESSION_KEY);
  return tokenStatus();
}
