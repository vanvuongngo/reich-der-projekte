/**
 * Konfiguration: welche Reiche der Server kennt und mit welchem Sync-Code.
 *
 * Quelle ist `$XDG_CONFIG_HOME/reich-der-projekte/mcp.json` (sonst `~/.config/…`) oder, für ein
 * einzelnes Reich, die Umgebungsvariable REICH_SYNC. Der Sync-Code gibt vollen Zugriff auf das
 * Reich: Er wird nie ausgegeben, auch nicht in Fehlermeldungen. Verlangt der Dienst ein
 * Client-Zertifikat, steht es unter `clientCert` (bzw. REICH_CLIENT_*).
 */
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parseSyncCode } from '../../src/lib/cloud';
import type { SyncConfig } from '../../src/lib/cloud';

export interface RealmEntry {
  slug: string;
  sync: SyncConfig;
  readOnly: boolean;
}

/** Client-Zertifikat für Dienste, die eins verlangen (mutual TLS). Inhalt, nicht Pfade. */
export interface ClientCert {
  cert?: Buffer;
  key?: Buffer;
  pfx?: Buffer;
  passphrase?: string;
}

export interface Config {
  realms: RealmEntry[];
  clientCert?: ClientCert;
  /** Slug des Reichs, das ohne Angabe gilt. */
  default: string;
  /** Ob das Werkzeug delete_city angeboten wird. */
  allowDelete: boolean;
  /** Wo der zuletzt gelesene Stand liegt, falls der Dienst nicht erreichbar ist. */
  stateDir: string;
  /** Woher die Konfiguration kam, für Meldungen. */
  source: string;
}

export class ConfigError extends Error {}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function configPath(env: NodeJS.ProcessEnv = process.env) {
  const base = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'reich-der-projekte', 'mcp.json');
}

export function stateDir(env: NodeJS.ProcessEnv = process.env) {
  const base = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return join(base, 'reich-mcp');
}

/** Liest die Konfiguration. Warnungen (z. B. zu offene Dateirechte) gehen an `warn`. */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  warn: (msg: string) => void = () => {}
): Config {
  const state = stateDir(env);
  if (env.REICH_SYNC) {
    const sync = parseSyncCode(env.REICH_SYNC);
    if (!sync) throw new ConfigError('REICH_SYNC enthält keinen gültigen Sync-Code.');
    const slug = env.REICH_SLUG && SLUG_RE.test(env.REICH_SLUG) ? env.REICH_SLUG : 'reich';
    const cert = {
      cert: env.REICH_CLIENT_CERT,
      key: env.REICH_CLIENT_KEY,
      pfx: env.REICH_CLIENT_PFX,
      passphrase: env.REICH_CLIENT_PASSPHRASE,
    };
    return {
      realms: [{ slug, sync, readOnly: env.REICH_READ_ONLY === '1' }],
      clientCert: parseClientCert(cert, 'REICH_CLIENT_*', env, warn),
      default: slug,
      allowDelete: env.REICH_ALLOW_DELETE === '1',
      stateDir: state,
      source: 'REICH_SYNC',
    };
  }

  const path = configPath(env);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new ConfigError(
      `Keine Konfiguration gefunden. Lege ${path} an (Rechte 600) oder trage REICH_SYNC mit ` +
        'dem Sync-Code aus der App in ~/.bashrc bzw. ~/.zshrc ein, nicht auf der Kommandozeile.'
    );
  }
  try {
    if ((statSync(path).mode & 0o077) !== 0) {
      warn(`${path} ist für andere lesbar. Sie enthält Sync-Codes: chmod 600 ${path}`);
    }
  } catch {
    // Rechte nicht prüfbar (z. B. Windows): weiter.
  }
  return parseConfig(raw, path, state, env, warn);
}

/**
 * Liest das Client-Zertifikat: entweder `cert` + `key` (PEM) oder `pfx` (PKCS#12, .p12/.pfx),
 * jeweils als Pfad. `~/` steht für das Home-Verzeichnis, relative Pfade gelten nicht.
 */
export function parseClientCert(
  value: unknown,
  where: string,
  env: NodeJS.ProcessEnv = process.env,
  warn: (msg: string) => void = () => {}
): ClientCert | undefined {
  if (value === undefined || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const str = (k: string) => {
    const x = v[k];
    if (x === undefined || x === '') return undefined;
    if (typeof x !== 'string') throw new ConfigError(`${where}: „${k}“ muss ein Text sein.`);
    return x;
  };
  const [cert, key, pfx, passphrase] = ['cert', 'key', 'pfx', 'passphrase'].map(str);
  if (!cert && !key && !pfx) return undefined;
  if (pfx ? cert || key : !(cert && key)) {
    throw new ConfigError(
      `${where}: entweder „cert“ und „key“ (PEM) oder „pfx“ (.p12/.pfx) angeben, nicht beides.`
    );
  }
  const home = env.HOME || homedir();
  const read = (k: string, p: string, secret: boolean) => {
    const path = p.startsWith('~/') ? join(home, p.slice(2)) : p;
    if (!isAbsolute(path)) {
      throw new ConfigError(`${where}: „${k}“ braucht einen absoluten Pfad oder ~/….`);
    }
    let data: Buffer;
    try {
      data = readFileSync(path);
    } catch {
      throw new ConfigError(`${where}: „${k}“: ${path} ist nicht lesbar.`);
    }
    try {
      if (secret && (statSync(path).mode & 0o077) !== 0) {
        warn(
          `${path} ist für andere lesbar. Sie enthält den privaten Schlüssel: chmod 600 ${path}`
        );
      }
    } catch {
      // Rechte nicht prüfbar: weiter.
    }
    return data;
  };
  return pfx
    ? { pfx: read('pfx', pfx, true), passphrase }
    : { cert: read('cert', cert!, false), key: read('key', key!, true), passphrase };
}

export function parseConfig(
  raw: string,
  source: string,
  state: string,
  env: NodeJS.ProcessEnv = process.env,
  warn: (msg: string) => void = () => {}
): Config {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ConfigError(`${source} ist kein gültiges JSON.`);
  }
  const obj = (data ?? {}) as {
    realms?: unknown;
    default?: unknown;
    clientCert?: unknown;
    allowDelete?: unknown;
  };
  if (!Array.isArray(obj.realms) || !obj.realms.length) {
    throw new ConfigError(`${source}: „realms“ muss mindestens ein Reich enthalten.`);
  }
  const realms: RealmEntry[] = [];
  for (const [i, r] of obj.realms.entries()) {
    const e = (r ?? {}) as { slug?: unknown; sync?: unknown; readOnly?: unknown };
    const where = `${source}: realms[${i}]`;
    if (typeof e.slug !== 'string' || !SLUG_RE.test(e.slug)) {
      throw new ConfigError(`${where}: „slug“ fehlt oder ist ungültig (a-z, 0-9, -).`);
    }
    if (realms.some((x) => x.slug === e.slug)) {
      throw new ConfigError(`${where}: „${e.slug}“ kommt doppelt vor.`);
    }
    const sync = typeof e.sync === 'string' ? parseSyncCode(e.sync) : null;
    if (!sync) throw new ConfigError(`${where}: „sync“ ist kein gültiger Sync-Code.`);
    realms.push({ slug: e.slug, sync, readOnly: e.readOnly === true });
  }
  const def = typeof obj.default === 'string' ? obj.default : realms[0].slug;
  if (!realms.some((r) => r.slug === def)) {
    throw new ConfigError(`${source}: „default“ nennt kein konfiguriertes Reich.`);
  }
  const clientCert = parseClientCert(obj.clientCert, `${source}: clientCert`, env, warn);
  const allowDelete = obj.allowDelete === true;
  return { realms, clientCert, default: def, allowDelete, stateDir: state, source };
}
