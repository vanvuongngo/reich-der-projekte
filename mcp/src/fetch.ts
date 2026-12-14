/**
 * fetch für den Abgleich-Dienst. Mit Client-Zertifikat läuft er über einen eigenen undici-Agent,
 * weil das fetch von Node dafür keine Option hat. Ohne Zertifikat bleibt es beim normalen fetch
 * (der auch NODE_USE_ENV_PROXY beachtet).
 */
import { createSecureContext } from 'node:tls';
import { Agent, fetch as undiciFetch } from 'undici';
import { ConfigError } from './config';
import type { ClientCert } from './config';

export function createFetch(cert?: ClientCert): typeof fetch {
  if (!cert) return fetch;
  // Gleich beim Start prüfen, sonst meldet jeder Abruf nur „nicht erreichbar“.
  try {
    createSecureContext(cert);
  } catch {
    throw new ConfigError(
      'Client-Zertifikat nicht nutzbar: Datei, Schlüssel oder Passwort („passphrase“) passt nicht.'
    );
  }
  const dispatcher = new Agent({ connect: { ...cert } });
  return ((url: string, init?: RequestInit) =>
    undiciFetch(url, { ...(init as object), dispatcher })) as unknown as typeof fetch;
}

/** Ob ein Fehler von fetch heißt: Der Server verlangt ein (anderes) Client-Zertifikat. */
export function certRequired(err: unknown): boolean {
  for (
    let e = err as { code?: unknown; message?: unknown; cause?: unknown } | undefined, i = 0;
    e && i < 5;
    e = e.cause as typeof e, i++
  ) {
    const code = typeof e.code === 'string' ? e.code : '';
    const msg = typeof e.message === 'string' ? e.message : '';
    if (/CERTIFICATE_REQUIRED|BAD_CERTIFICATE|UNKNOWN_CA|CERTIFICATE_UNKNOWN/i.test(code)) {
      return true;
    }
    if (/certificate required|bad certificate|unknown ca|certificate unknown/i.test(msg)) {
      return true;
    }
  }
  return false;
}
