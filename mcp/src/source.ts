/**
 * Woher der Stand eines Reichs kommt: vom Abgleich-Dienst, entschlüsselt mit dem Sync-Code.
 * Lesen legt nichts ab (peekRealm). Der zuletzt gelesene Stand liegt zusätzlich im Gerätespeicher,
 * damit Lesen auch geht, wenn der Dienst gerade nicht erreichbar ist.
 *
 * Schreiben holt immer den aktuellen Stand, ändert ihn und legt ihn mit `syncOnce` zurück, wie
 * jedes andere Gerät. Ohne Verbindung gibt es keine Änderungen, damit nichts verloren geht.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CloudError, peekRealm, syncOnce } from '../../src/lib/cloud';
import { parseRealm } from '../../src/lib/storage';
import type { Realm } from '../../src/lib/types';
import type { Config, RealmEntry } from './config';
import { certRequired } from './fetch';

export interface Loaded {
  realm: Realm;
  /** Gesetzt, wenn der Stand aus dem Gerätespeicher kommt: warum und wie alt. */
  stale?: string;
}

type Fetch = typeof fetch;

export class SourceError extends Error {}

const NO_REALM =
  'Auf dem Abgleich-Dienst liegt für diesen Sync-Code noch kein Reich. ' +
  'Verbinde zuerst die App mit dem Dienst.';

export class RealmSource {
  private fetchFn: Fetch;
  /** Gesetzt, wenn der letzte Abruf am Client-Zertifikat scheiterte. */
  private certFailed = false;

  constructor(
    private config: Config,
    fetchFn: Fetch = fetch,
    private now: () => number = Date.now
  ) {
    // Der Kern meldet nur „nicht erreichbar“. Hier merken wir uns, ob es am Zertifikat lag.
    this.fetchFn = (async (...args: Parameters<Fetch>) => {
      try {
        return await fetchFn(...args);
      } catch (err) {
        this.certFailed = certRequired(err);
        throw err;
      }
    }) as Fetch;
  }

  private certMessage() {
    return this.config.clientCert
      ? 'Der Abgleich-Dienst lehnt das Client-Zertifikat ab. Prüfe „clientCert“ in der Konfiguration.'
      : 'Der Abgleich-Dienst verlangt ein Client-Zertifikat. Trage es unter „clientCert“ in der ' +
          'Konfiguration ein (siehe mcp/README.md).';
  }

  get realms() {
    return this.config.realms;
  }

  /** Das Reich zu einem Slug, ohne Angabe das Standardreich. */
  entry(slug?: string): RealmEntry {
    const s = slug ?? this.config.default;
    const e = this.config.realms.find((r) => r.slug === s);
    if (!e) {
      const known = this.config.realms.map((r) => r.slug).join(', ');
      throw new SourceError(`Unbekanntes Reich „${s}“. Bekannt: ${known}.`);
    }
    return e;
  }

  private cacheFile(e: RealmEntry) {
    return join(this.config.stateDir, `${e.slug}.json`);
  }

  /** Warum der Dienst nicht wollte, für Menschen. */
  private why(err: unknown) {
    return this.certFailed
      ? this.certMessage()
      : err instanceof CloudError
        ? err.message
        : 'Abgleich-Dienst nicht erreichbar.';
  }

  async read(e: RealmEntry): Promise<Loaded> {
    let realm: Realm | null;
    this.certFailed = false;
    try {
      realm = await peekRealm(e.sync, { fetchFn: this.fetchFn });
    } catch (err) {
      const cached = this.readCache(e);
      const why = this.why(err);
      if (!cached) throw new SourceError(why);
      const age = Math.round((this.now() - cached.at) / 60_000);
      return {
        realm: cached.realm,
        stale: `${why} Gezeigt wird der Stand von vor ${age} Minuten.`,
      };
    }
    if (!realm) throw new SourceError(NO_REALM);
    this.writeCache(e, realm);
    return { realm };
  }

  /**
   * Ändert das Reich: aktuellen Stand holen, `change` darauf anwenden, zurücklegen. Parallele
   * Änderungen anderer Geräte führt `syncOnce` zusammen. Hat sich nichts geändert, wird nichts
   * abgelegt.
   */
  async write<T extends { changed: boolean }>(
    e: RealmEntry,
    change: (realm: Realm) => T
  ): Promise<T> {
    const unsaved = ' Die Änderung ist nicht gespeichert.';
    let realm: Realm | null;
    this.certFailed = false;
    try {
      realm = await peekRealm(e.sync, { fetchFn: this.fetchFn });
    } catch (err) {
      throw new SourceError(this.why(err) + unsaved);
    }
    if (!realm) throw new SourceError(NO_REALM);
    const result = change(realm);
    if (!result.changed) return result;
    try {
      const synced = await syncOnce(e.sync, realm, { fetchFn: this.fetchFn, now: this.now });
      if (synced.readOnly) throw new SourceError(synced.readOnly + unsaved);
      this.writeCache(e, synced.realm);
    } catch (err) {
      if (err instanceof SourceError) throw err;
      throw new SourceError(this.why(err) + unsaved);
    }
    return result;
  }

  private readCache(e: RealmEntry): { at: number; realm: Realm } | null {
    try {
      const data = JSON.parse(readFileSync(this.cacheFile(e), 'utf8')) as {
        at?: unknown;
        realm?: unknown;
      };
      if (typeof data.at !== 'number') return null;
      return { at: data.at, realm: parseRealm(JSON.stringify(data.realm)) };
    } catch {
      return null;
    }
  }

  private writeCache(e: RealmEntry, realm: Realm) {
    // Der Stand liegt hier entschlüsselt, also nur für den eigenen Nutzer lesbar.
    try {
      mkdirSync(this.config.stateDir, { recursive: true, mode: 0o700 });
      const file = this.cacheFile(e);
      writeFileSync(file, JSON.stringify({ at: this.now(), realm }), { mode: 0o600 });
      chmodSync(file, 0o600);
    } catch {
      // Ohne Gerätespeicher geht Lesen trotzdem, nur nicht offline.
    }
  }
}
