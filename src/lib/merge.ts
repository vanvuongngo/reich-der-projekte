/**
 * Führt zwei Stände desselben Reichs zusammen, etwa vom Laptop und vom Handy. Reine Funktion
 * ohne Netz. Beide Geräte rechnen `mergeRealm(eigenes, fremdes)` und kommen zum selben Ergebnis.
 *
 * Regeln:
 * - Städte, Meilensteine und Chronik-Einträge werden über ihre ID einander zugeordnet.
 * - Was auf einem Gerät gelöscht wurde (`deleted`), verschwindet auch auf dem anderen.
 * - Pro Feld einer Stadt gewinnt die jüngere Änderung (`stamps`), pro Meilenstein ebenso (`at`).
 *   So bleiben eine neue Notiz vom Laptop und ein neuer Status vom Handy beide erhalten.
 * - Aktivität (`last`) ist die spätere, Gründung (`created`) die frühere der beiden.
 * - Stehen zwei Städte auf demselben Feld, bleibt die ältere, die andere zieht um.
 * - Ohne Zeitstempel (ältere Daten) entscheidet ein fester Vergleich der Werte, damit beide
 *   Geräte trotzdem gleich entscheiden.
 */
import type { ChronicleEntry, Milestone, Project, Realm, RealmMeta, StampedField } from './types';
import { assignPositions } from './storage';
import { hexKey } from './hex';

export const CHRONICLE_LIMIT = 200;
/** Lösch-Vermerke werden so lange aufbewahrt. Ein Gerät, das länger nicht abgleicht, bekommt
 * Gelöschtes danach unter Umständen zurück. */
export const TOMBSTONE_DAYS = 400;
/** Gleiche Chronik-Einträge (etwa „Meilenstein erreicht“ aus demselben Repo auf zwei Geräten)
 * innerhalb dieses Abstands gelten als derselbe Eintrag. */
const SAME_EVENT_MS = 12 * 3_600_000;

/** Merkt sich, dass Felder einer Stadt gerade geändert wurden. */
export function touch(p: Project, fields: StampedField[], now = Date.now()) {
  p.stamps = { ...p.stamps };
  for (const f of fields) p.stamps[f] = now;
}

/** Vermerkt gelöschte IDs, damit sie beim Abgleich nicht zurückkommen. */
export function tombstone(
  deleted: Record<string, number>,
  ids: Iterable<string>,
  now = Date.now()
) {
  for (const id of ids) deleted[id] = Math.max(deleted[id] ?? 0, now);
}

/** Fester Vergleich zweier Werte, unabhängig von der Reihenfolge der Argumente. */
/**
 * JSON mit sortierten Schlüsseln: Gleiche Inhalte ergeben denselben Text, egal in welcher
 * Reihenfolge die Felder entstanden sind (etwa nach dem Laden oder Zusammenführen).
 */
export function canonical(v: unknown): string {
  return (
    JSON.stringify(v, (_, x: unknown) =>
      x && typeof x === 'object' && !Array.isArray(x)
        ? Object.fromEntries(
            Object.entries(x as Record<string, unknown>).sort(([p], [q]) => (p < q ? -1 : 1))
          )
        : x
    ) ?? ''
  );
}

const cmpJson = (a: unknown, b: unknown) => {
  const x = canonical(a);
  const y = canonical(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

/** Wählt den Wert mit dem jüngeren Zeitstempel, bei Gleichstand den im festen Vergleich größeren. */
function pick<T>(av: T, at: number, bv: T, bt: number): { v: T; t: number; fromA: boolean } {
  if (at !== bt) return at > bt ? { v: av, t: at, fromA: true } : { v: bv, t: bt, fromA: false };
  return cmpJson(av, bv) >= 0 ? { v: av, t: at, fromA: true } : { v: bv, t: bt, fromA: false };
}

/** Tiefe Kopie über JSON: funktioniert auch mit den Proxys des Qwik-Stores. */
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const msAt = (m: Milestone) => m.at ?? m.doneAt ?? 0;

const sameRepo = (a: Project['repo'], b: Project['repo']) =>
  !!a && !!b && a.origin === b.origin && a.owner === b.owner && a.name === b.name;

function mergeMilestoneLists(
  a: Project,
  b: Project,
  deleted: Record<string, number>,
  aWinsOrder: boolean
): Milestone[] {
  const byId = new Map<string, Milestone>();
  for (const m of [...a.ms, ...b.ms]) {
    if (deleted[m.id] != null) continue;
    const other = byId.get(m.id);
    if (!other) byId.set(m.id, m);
    else {
      const t1 = msAt(other);
      const t2 = msAt(m);
      byId.set(m.id, t1 !== t2 ? (t1 > t2 ? other : m) : cmpJson(other, m) >= 0 ? other : m);
    }
  }

  // Reihenfolge der Seite, die ihre Liste zuletzt umgebaut hat; Meilensteine, die es nur auf der
  // anderen Seite gibt, kommen hinter ihren dortigen Vorgänger.
  const [first, second] = aWinsOrder ? [a.ms, b.ms] : [b.ms, a.ms];
  const order = first.map((m) => m.id).filter((id) => byId.has(id));
  const seen = new Set(order);
  let prev: string | null = null;
  for (const m of second) {
    if (!byId.has(m.id)) continue;
    if (!seen.has(m.id)) {
      const at = prev == null ? 0 : order.indexOf(prev) + 1;
      order.splice(at, 0, m.id);
      seen.add(m.id);
    }
    prev = m.id;
  }

  // Ein Repo-Meilenstein darf nur einmal vorkommen. Haben beide Geräte ihn unabhängig aus dem
  // Repo geholt, tragen die Kopien verschiedene IDs: Die jüngere bleibt, sonst die kleinere ID.
  const keepForRemote = new Map<number, Milestone>();
  for (const id of order) {
    const m = byId.get(id)!;
    if (m.remote == null) continue;
    const k = keepForRemote.get(m.remote);
    if (!k || msAt(m) > msAt(k) || (msAt(m) === msAt(k) && m.id < k.id)) {
      keepForRemote.set(m.remote, m);
    }
  }
  return order
    .map((id) => byId.get(id)!)
    .filter((m) => m.remote == null || keepForRemote.get(m.remote) === m)
    .map((m) => ({ ...m }));
}

const FIELDS: {
  f: StampedField;
  get: (p: Project) => unknown;
  set: (p: Project, v: never) => void;
}[] = [
  { f: 'name', get: (p) => p.name, set: (p, v) => (p.name = v) },
  { f: 'cat', get: (p) => p.cat, set: (p, v) => (p.cat = v) },
  { f: 'status', get: (p) => p.status, set: (p, v) => (p.status = v) },
  { f: 'note', get: (p) => p.note, set: (p, v) => (p.note = v) },
  { f: 'progress', get: (p) => p.progress ?? null, set: (p, v) => (p.progress = v ?? undefined) },
  {
    f: 'pos',
    get: (p) => (p.q == null ? null : [p.q, p.r]),
    set: (p, v: [number, number] | null) => {
      p.q = v?.[0];
      p.r = v?.[1];
    },
  },
  { f: 'repo', get: (p) => p.repo ?? null, set: (p, v) => (p.repo = v ?? undefined) },
  { f: 'sea', get: (p) => p.sea ?? null, set: (p, v) => (p.sea = v ?? undefined) },
  { f: 'needs', get: (p) => p.needs ?? null, set: (p, v) => (p.needs = v ?? undefined) },
];

function mergeProject(a: Project, b: Project, deleted: Record<string, number>): Project {
  const sa = a.stamps ?? {};
  const sb = b.stamps ?? {};
  const out: Project = {
    ...a,
    created: Math.min(a.created, b.created),
    last: Math.max(a.last, b.last),
    example: a.example || b.example || undefined,
  };
  const stamps: Partial<Record<StampedField, number>> = {};
  let repoFromA = true;
  for (const { f, get, set } of FIELDS) {
    const r = pick(get(a), sa[f] ?? 0, get(b), sb[f] ?? 0);
    set(out, clone(r.v) as never);
    if (r.t) stamps[f] = r.t;
    if (f === 'repo') repoFromA = r.fromA;
  }

  const order = pick(
    a.ms.map((m) => m.id),
    sa.ms ?? 0,
    b.ms.map((m) => m.id),
    sb.ms ?? 0
  );
  if (order.t) stamps.ms = order.t;
  let ms = mergeMilestoneLists(a, b, deleted, order.fromA);

  // Repo-Meilensteine passen nur zum Repo, das gewonnen hat.
  const loser = repoFromA ? b : a;
  if (!out.repo) {
    ms = ms.map(({ remote: _r, due: _d, openIssues: _o, ...m }) => m);
  } else if (!sameRepo(out.repo, loser.repo)) {
    const winnerIds = new Set((repoFromA ? a : b).ms.map((m) => m.id));
    ms = ms.filter((m) => m.remote == null || winnerIds.has(m.id));
  }
  out.ms = ms;
  if (Object.keys(stamps).length) out.stamps = stamps;
  else delete out.stamps;
  return out;
}

function mergeChronicle(a: ChronicleEntry[], b: ChronicleEntry[], deleted: Record<string, number>) {
  const byId = new Map<string, ChronicleEntry>();
  for (const c of [...a, ...b]) {
    if (deleted[c.id] != null) continue;
    const other = byId.get(c.id);
    if (!other || cmpJson(c, other) > 0) byId.set(c.id, clone(c));
  }
  // Älteste zuerst, damit von gleichen Ereignissen das erste bleibt.
  const all = [...byId.values()].sort((x, y) => x.ts - y.ts || (x.id < y.id ? -1 : 1));
  const kept: ChronicleEntry[] = [];
  const lastByText = new Map<string, number>();
  for (const c of all) {
    const prev = lastByText.get(c.text);
    if (prev != null && c.ts - prev < SAME_EVENT_MS) continue;
    lastByText.set(c.text, c.ts);
    kept.push({ ...c });
  }
  return kept.reverse().slice(0, CHRONICLE_LIMIT);
}

export function mergeRealm(a: Realm, b: Realm, now = Date.now()): Realm {
  const deleted: Record<string, number> = {};
  const cutoff = now - TOMBSTONE_DAYS * 86_400_000;
  for (const d of [a.deleted ?? {}, b.deleted ?? {}]) {
    for (const [id, t] of Object.entries(d)) {
      if (t >= cutoff) deleted[id] = Math.max(deleted[id] ?? 0, t);
    }
  }

  const byId = new Map<string, Project>();
  for (const p of a.projects) if (deleted[p.id] == null) byId.set(p.id, p);
  for (const p of b.projects) {
    if (deleted[p.id] != null) continue;
    const other = byId.get(p.id);
    byId.set(p.id, other ? mergeProject(other, p, deleted) : p);
  }
  const projects = [...byId.values()]
    .map((p) => clone({ ...p, ms: p.ms.filter((m) => deleted[m.id] == null) }))
    .sort((x, y) => x.created - y.created || (x.id < y.id ? -1 : 1));

  // Zwei Städte auf einem Feld: Die ältere bleibt, die jüngere zieht um.
  const taken = new Set<string>();
  const moved: Project[] = [];
  for (const p of projects) {
    if (p.q == null || p.r == null) continue;
    const key = hexKey(p.q, p.r);
    if (taken.has(key)) {
      p.q = undefined;
      p.r = undefined;
      moved.push(p);
    } else taken.add(key);
  }
  assignPositions(projects);
  for (const p of moved) touch(p, ['pos'], now);

  return {
    version: 1,
    projects,
    chronicle: mergeChronicle(a.chronicle, b.chronicle, deleted),
    deleted,
    ...newerMeta(a.meta, b.meta),
  };
}

/** Der zuletzt gesetzte Name gewinnt; bei gleicher Zeit entscheidet der Name, damit alle Geräte
 * dasselbe Ergebnis haben. */
function newerMeta(a?: RealmMeta, b?: RealmMeta): { meta?: RealmMeta } {
  const m = !a ? b : !b ? a : a.at !== b.at ? (a.at > b.at ? a : b) : a.name >= b.name ? a : b;
  return m ? { meta: { ...m } } : {};
}

/** Was ein Abgleich am eigenen Reich geändert hat, für die Rückmeldung. */
export function mergeSummary(before: Realm, after: Realm) {
  // Nur, was man sieht: Zeitstempel und Feinheiten aus dem Repo zählen nicht als Änderung.
  const visible = (p: Project) =>
    JSON.stringify([
      p.name,
      p.cat,
      p.status,
      p.note,
      p.progress ?? null,
      p.ms.map((m) => [m.id, m.t, m.done]),
      p.repo ? [p.repo.origin, p.repo.owner, p.repo.name, !!p.repo.archived] : null,
      p.sea ?? null,
      p.needs ?? null,
    ]);
  const old = new Map(before.projects.map((p) => [p.id, visible(p)]));
  const ids = new Set(after.projects.map((p) => p.id));
  let added = 0;
  let changed = 0;
  for (const p of after.projects) {
    const o = old.get(p.id);
    if (o == null) added++;
    else if (o !== visible(p)) changed++;
  }
  const removed = before.projects.filter((p) => !ids.has(p.id)).length;
  return { added, changed, removed };
}

export function describeSummary(s: ReturnType<typeof mergeSummary>) {
  const parts = [
    s.added && `${s.added} ${s.added === 1 ? 'Stadt' : 'Städte'} neu`,
    s.changed && `${s.changed} geändert`,
    s.removed && `${s.removed} entfernt`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nichts Neues';
}

/** So weit dürfen die Uhren zweier Geräte auseinanderliegen, und so weit darf ein Zeitstempel in
 * der Zukunft liegen. Sonst könnte ein Gerät mit vorgehender Uhr beim Abgleich immer gewinnen. */
export const MAX_CLOCK_SKEW = 2 * 60_000;

/**
 * Sucht Zeitstempel, die später als `now` (plus Spielraum) liegen. Liefert eine Beschreibung des
 * ersten Fundes oder null. Solche Daten stammen von einem Gerät mit falscher Uhr oder sind
 * manipuliert: Beim Zusammenführen würden sie jede spätere echte Änderung überstimmen.
 */
export function futureStamp(realm: Realm, now = Date.now()): string | null {
  const limit = now + MAX_CLOCK_SKEW;
  const late = (t: number | null | undefined) => t != null && t > limit;
  for (const p of realm.projects) {
    const where = `Stadt „${p.name}“`;
    if (late(p.created) || late(p.last)) return where;
    if (Object.values(p.stamps ?? {}).some(late)) return where;
    if (late(p.repo?.syncedAt)) return where;
    for (const m of p.ms) {
      if (late(m.at) || late(m.doneAt)) return `Meilenstein „${m.t}“ in ${where}`;
    }
  }
  for (const c of realm.chronicle) if (late(c.ts)) return `Chronik-Eintrag „${c.text}“`;
  if (Object.values(realm.deleted ?? {}).some(late)) return 'Lösch-Vermerk';
  if (late(realm.meta?.at)) return 'Name des Reichs';
  return null;
}

/** Fehlermeldung für `futureStamp`, für Abgleich und Import. */
export const futureMessage = (where: string, source: string) =>
  `${source} enthält Zeitangaben aus der Zukunft (${where}). Die Uhr des Geräts, von dem die Daten stammen, geht vor, oder die Daten wurden verändert. Nichts übernommen.`;
