/**
 * Client-Zertifikat (mTLS) für den Abgleich-Dienst, in der App.
 *
 * Die WebViews schicken ein Client-Zertifikat nicht einheitlich mit. Deshalb gehen die Abrufe zum
 * Dienst hinter mTLS in jeder App über den Rust-Befehl `sync_fetch` (src-tauri/src/sync_fetch.rs).
 * Das Zertifikat kommt einmal aus einer .p12/.pfx-Datei und liegt dann im sicheren Speicher des
 * Geräts (Schlüsselbund des Systems). Es gilt für genau eine Adresse; nur dorthin geht
 * `sync_fetch`, alles andere geht wie bisher über `fetch`.
 */
import { inTauri } from './platform';

type Fetch = typeof fetch;

export interface ClientCert {
  /** Adresse (Origin) des Dienstes, z. B. `https://sync.example.org`. */
  origin: string;
  subject: string;
  issuer: string;
}

interface Reply {
  status: number;
  headers: [string, string][];
  body: string;
}

export type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** Fehler aus Rust, Form „CODE: Text“. */
export class CertError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

function fromRust(e: unknown): CertError {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
  const m = /^([A-Z_]+): (.*)$/s.exec(text);
  return m ? new CertError(m[1], m[2]) : new CertError('UNKNOWN', text);
}

/** Lehnt der Dienst das Zertifikat ab (oder fehlt eins)? Für eine eigene Meldung. */
export const certRejected = (e: unknown) =>
  e instanceof CertError && (e.code === 'CERT_REJECTED' || e.code === 'NO_CERT');

/** Fehlermeldung beim Import, für Menschen. */
export function importMessage(e: unknown): string {
  const err = e instanceof CertError ? e : fromRust(e);
  if (err.code === 'BAD_FILE') {
    return /Passwort/.test(err.message)
      ? 'Die Datei lässt sich nicht öffnen: Ist das Passwort richtig und ist es eine .p12- oder .pfx-Datei?'
      : `Die Datei taugt nicht als Client-Zertifikat (${err.message}).`;
  }
  if (err.code === 'FORBIDDEN') return 'Die Adresse des Dienstes muss mit https:// beginnen.';
  return `Das Zertifikat ließ sich nicht speichern (${err.message}).`;
}

/** Kopfzeilen als Liste. Mit forEach, weil das MCP-Paket ohne DOM.Iterable übersetzt. */
function headerList(init: HeadersInit | undefined): [string, string][] {
  const list: [string, string][] = [];
  new Headers(init).forEach((value, name) => list.push([name, value]));
  return list;
}

const NULL_BODY = new Set([101, 204, 205, 304]);

/**
 * fetch, das Abrufe an die Adresse des Zertifikats über `sync_fetch` schickt. `cert` liefert das
 * gespeicherte Zertifikat (oder null), `base` ist das fetch für alles andere.
 */
export function createSyncFetch(
  invoke: Invoke,
  cert: () => Promise<ClientCert | null>,
  base: Fetch
): Fetch {
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const c = await cert();
    let origin = '';
    try {
      origin = new URL(url).origin;
    } catch {
      // ungültige Adresse: soll fetch melden
    }
    if (!c || origin !== c.origin) return base(input, init);
    if (init.body != null && typeof init.body !== 'string') {
      throw new CertError('UNSUPPORTED', 'sync_fetch nimmt nur Text als Inhalt');
    }
    let reply: Reply;
    try {
      reply = await invoke<Reply>('sync_fetch', {
        url,
        method: init.method ?? 'GET',
        headers: headerList(init.headers),
        body: init.body ?? null,
      });
    } catch (e) {
      throw fromRust(e);
    }
    return new Response(NULL_BODY.has(reply.status) ? null : reply.body, {
      status: reply.status,
      headers: reply.headers,
    });
  }) as Fetch;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

let current: Promise<ClientCert | null> | null = null;

/** Das gespeicherte Zertifikat, falls es eins gibt (nur in der App). */
export function clientCert(): Promise<ClientCert | null> {
  if (!inTauri()) return Promise.resolve(null);
  current ??= tauriInvoke<ClientCert | null>('client_cert_info').catch(() => null);
  return current;
}

const b64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

/** Übernimmt ein Zertifikat aus einer .p12/.pfx-Datei für den Dienst unter `server`. */
export async function importClientCert(
  server: string,
  file: Uint8Array,
  password: string
): Promise<ClientCert> {
  try {
    const info = await tauriInvoke<ClientCert>('client_cert_import', {
      origin: server,
      p12: b64(file),
      password,
    });
    current = Promise.resolve(info);
    return info;
  } catch (e) {
    throw fromRust(e);
  }
}

export async function removeClientCert() {
  await tauriInvoke('client_cert_remove');
  current = Promise.resolve(null);
}

/** fetch für den Abgleich-Dienst: in der App mit Zertifikat über Rust, sonst das normale. */
export const syncFetch: Fetch = createSyncFetch(tauriInvoke, clientCert, (input, init) =>
  fetch(input, init)
);
