/**
 * Mehrere Reiche in einem Browser, zum Beispiel „Arbeit“ und „Privat“.
 *
 * Jedes Reich hat eine eigene Adresse (`?reich=arbeit`), damit man es als Lesezeichen
 * speichern kann. Gewechselt wird über einen normalen Link, die Seite lädt dabei neu; so
 * kann nichts von einem Reich ins andere geraten.
 *
 * Gespeichert wird jedes Reich unter eigenen Schlüsseln (scopedKey). Das erste Reich hat die
 * interne Kennung '' und nutzt damit die Schlüssel von vor den mehreren Reichen weiter:
 * Bestehende Daten brauchen keine Umstellung.
 */

import type { RealmMeta } from './types';

export interface RealmInfo {
  /** Interne Kennung für die Speicherschlüssel, ändert sich nie. Das erste Reich hat ''. */
  id: string;
  /** Kurzname in der Adresse, z. B. `arbeit`. */
  slug: string;
  name: string;
  /** Wann der Name von Hand gesetzt wurde. Fehlt, solange er nur vorgegeben ist: Dann gewinnt
   * beim Abgleich der Name von einem anderen Gerät. */
  nameAt?: number;
}

const INDEX_KEY = 'reich-der-projekte:realms';
const LAST_KEY = 'reich-der-projekte:last';
export const PARAM = 'reich';
export const SLUG_MAX = 32;
export const NAME_MAX = 40;

/**
 * Ereignis am window: Der Name des geöffneten Reichs hat sich geändert. `detail` ist 'hier',
 * wenn er auf diesem Gerät umbenannt wurde (dann geht er beim nächsten Abgleich mit), sonst
 * kam er per Abgleich oder aus einem anderen Tab.
 */
export const REALM_RENAMED = 'reich-umbenannt';

/** Kennung, solange die Adresse ein Reich nennt, das es hier nicht gibt. */
export const MISSING_ID = '-fehlt';

const FIRST: RealmInfo = { id: '', slug: 'mein-reich', name: 'Mein Reich' };

/** Das geöffnete Reich; gesetzt beim Start (openRealm), danach fest bis zum Neuladen. */
let current: RealmInfo = { ...FIRST };

export const currentRealm = (): RealmInfo => current;
export function setCurrentRealm(r: RealmInfo) {
  current = { ...r };
}

/** Speicherschlüssel für das geöffnete Reich. Das erste Reich behält die alten Schlüssel. */
export function scopedKey(base: string, id = current.id): string {
  return id ? `${base}:${id}` : base;
}

/** Kurzname aus einem Namen: klein, ohne Umlaute und Sonderzeichen, Bindestriche dazwischen. */
export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
  return s || 'reich';
}

/** Hängt -2, -3 … an, bis der Kurzname frei ist. */
export function uniqueSlug(wanted: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = slugify(wanted);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const s = base.slice(0, SLUG_MAX - suffix.length) + suffix;
    if (!used.has(s)) return s;
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // ohne localStorage gilt die Liste nur für diese Sitzung
  }
}

/** Alle Reiche dieses Browsers. Ohne gespeicherte Liste gibt es nur das erste. */
export function listRealms(): RealmInfo[] {
  try {
    const raw: unknown = JSON.parse(read(INDEX_KEY) ?? 'null');
    if (!Array.isArray(raw)) return [{ ...FIRST }];
    const seen = new Set<string>();
    const ids = new Set<string>();
    const list: RealmInfo[] = [];
    for (const r of raw) {
      if (typeof r !== 'object' || r === null) continue;
      const { id, slug, name, nameAt } = r as Record<string, unknown>;
      if (typeof id !== 'string' || ids.has(id)) continue;
      const s =
        typeof slug === 'string' && slug ? uniqueSlug(slug, seen) : uniqueSlug('reich', seen);
      seen.add(s);
      ids.add(id);
      const n = typeof name === 'string' && name.trim() ? name.trim().slice(0, NAME_MAX) : s;
      const info: RealmInfo = { id, slug: s, name: n };
      if (typeof nameAt === 'number' && Number.isFinite(nameAt) && nameAt > 0) info.nameAt = nameAt;
      list.push(info);
    }
    return list.length ? list : [{ ...FIRST }];
  } catch {
    return [{ ...FIRST }];
  }
}

function saveList(list: RealmInfo[]) {
  write(INDEX_KEY, JSON.stringify(list));
}

/** Adresse eines Reichs, relativ zur Seite: `?reich=arbeit`. */
export const realmHref = (slug: string) => `?${PARAM}=${encodeURIComponent(slug)}`;

export interface Opened {
  /** Das geöffnete Reich; null, wenn die Adresse ein Reich nennt, das es hier nicht gibt. */
  realm: RealmInfo | null;
  /** Kurzname aus der Adresse, den es in diesem Browser nicht gibt (z. B. Lesezeichen oder
   * Abgleich-Link von einem anderen Gerät). */
  missing: string;
  /** Das zuletzt benutzte Reich, als Ausweichziel. */
  fallback: RealmInfo;
}

/**
 * Welches Reich die Adresse meint: `?reich=…`, sonst das zuletzt benutzte, sonst das erste.
 * Setzt das geöffnete Reich für scopedKey.
 */
export function openRealm(search: string): Opened {
  const list = listRealms();
  const wanted = new URLSearchParams(search).get(PARAM)?.trim().toLowerCase() ?? '';
  const last = read(LAST_KEY);
  const fallback = list.find((r) => r.slug === last) ?? list[0];
  const realm = wanted ? (list.find((r) => r.slug === wanted) ?? null) : fallback;
  if (!realm) {
    // Nichts laden und nichts speichern, bis klar ist, was gemeint war.
    // Eigene Kennung: saveRealm schreibt dann nichts, bis klar ist, was gemeint war.
    setCurrentRealm({ id: MISSING_ID, slug: wanted, name: wanted });
    return { realm: null, missing: wanted, fallback };
  }
  setCurrentRealm(realm);
  write(LAST_KEY, realm.slug);
  return { realm, missing: '', fallback };
}

/** `named`: Der Name wurde eingegeben (nicht nur aus dem Kurznamen der Adresse abgeleitet). */
export function createRealm(name: string, slug?: string, named = true): RealmInfo {
  const list = listRealms();
  const n = name.trim().slice(0, NAME_MAX) || 'Neues Reich';
  const r: RealmInfo = {
    id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    slug: uniqueSlug(
      slug?.trim() || n,
      list.map((x) => x.slug)
    ),
    name: n,
  };
  if (named) r.nameAt = Date.now();
  saveList([...list, r]);
  return r;
}

/** Ändert Name und Kurzname. Ein geänderter Kurzname macht alte Lesezeichen ungültig. */
export function updateRealm(id: string, name: string, slug: string): RealmInfo | null {
  const list = listRealms();
  const r = list.find((x) => x.id === id);
  if (!r) return null;
  const old = r.slug;
  const n = name.trim().slice(0, NAME_MAX) || r.name;
  if (n !== r.name) r.nameAt = Date.now();
  r.name = n;
  const others = list.filter((x) => x.id !== id).map((x) => x.slug);
  if (slugify(slug) !== r.slug) r.slug = uniqueSlug(slug, others);
  saveList(list);
  if (read(LAST_KEY) === old) write(LAST_KEY, r.slug);
  if (id === current.id) setCurrentRealm(r);
  return r;
}

/**
 * Löscht ein Reich mit allen Daten in diesem Browser. Das letzte verbleibende Reich lässt sich
 * nicht löschen, nur zurücksetzen. `keys` sind die Grundschlüssel der Daten eines Reichs.
 */
export function deleteRealm(id: string, keys: string[]): boolean {
  const list = listRealms();
  if (list.length <= 1 || !list.some((x) => x.id === id)) return false;
  for (const k of keys) write(scopedKey(k, id), null);
  saveList(list.filter((x) => x.id !== id));
  return true;
}

/** Name des geöffneten Reichs für den Abgleich; nur wenn er von Hand gesetzt wurde. */
export function realmMeta(): RealmMeta | undefined {
  return current.nameAt ? { name: current.name, at: current.nameAt } : undefined;
}

/**
 * Übernimmt einen Namen von einem anderen Gerät, wenn er neuer ist. Der Kurzname bleibt: Sonst
 * führten die Lesezeichen auf diesem Gerät ins Leere. Liefert, ob sich der Name geändert hat.
 */
export function adoptRealmMeta(meta: RealmMeta | undefined, id = current.id): boolean {
  if (!meta || id === MISSING_ID) return false;
  const list = listRealms();
  const r = list.find((x) => x.id === id);
  if (!r) return false;
  const before = id === current.id ? current.name : r.name;
  if (meta.at > (r.nameAt ?? 0)) {
    r.name = meta.name.trim().slice(0, NAME_MAX) || r.name;
    r.nameAt = meta.at;
    saveList(list);
  }
  // Auch wenn ein anderer Tab die Liste schon geändert hat: das geöffnete Reich nachziehen.
  if (id === current.id) setCurrentRealm(r);
  return r.name !== before;
}

/** Wohin ein Reich vom Abgleich-Dienst auf diesem Gerät soll. */
export type JoinTarget =
  | { kind: 'hier'; realm: RealmInfo }
  | { kind: 'anderes'; realm: RealmInfo }
  | { kind: 'neu'; name: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Die Wahl beim Verbinden mit einem Sync-Code, das Naheliegende zuerst. Heißt das Reich dort wie
 * das geöffnete, gibt es nichts zu wählen: nur dieses. Sonst ein gleichnamiges Reich auf diesem
 * Gerät oder ein neues mit dem Namen von dort. `remote` null: Dort liegt noch nichts, dann nur das
 * geöffnete.
 */
export function joinTargets(remote: { name?: string } | null): JoinTarget[] {
  const here: JoinTarget = { kind: 'hier', realm: current };
  const name = remote?.name?.trim().slice(0, NAME_MAX) || '';
  if (!remote || (name && same(name, current.name))) return [here];
  const other = name
    ? listRealms().find((r) => r.id !== current.id && same(r.name, name))
    : undefined;
  const alt: JoinTarget = other
    ? { kind: 'anderes', realm: other }
    : { kind: 'neu', name: name || 'Neues Reich' };
  return name ? [alt, here] : [here, alt];
}
