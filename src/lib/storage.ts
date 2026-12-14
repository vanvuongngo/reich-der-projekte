/** Speichert das Reich im localStorage des Browsers, plus Export/Import als JSON. */
import type {
  CategoryKey,
  ChronicleEntry,
  Milestone,
  Project,
  Realm,
  RealmMeta,
  RepoLink,
  StampedField,
  Status,
} from './types';
import { CATEGORY_KEYS, DAY, STAT } from './game';
import { HEXES, hexKey, placeCity } from './hex';
import { parseRepoUrl } from './repo';
import { MISSING_ID, NAME_MAX, currentRealm, scopedKey } from './realms';
import { unlinkMilestones } from './sync';
import { NEEDS_MAX } from './roads';

/** Grundschlüssel; je Reich mit eigener Endung (scopedKey). */
export const REALM_KEY = 'reich-der-projekte:v1';

export const newId = (prefix: string) =>
  prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Lädt ein Reich; ohne Angabe das geöffnete. */
export function loadRealm(realmId = currentRealm().id): Realm | null {
  try {
    const raw = localStorage.getItem(scopedKey(REALM_KEY, realmId));
    if (!raw) return null;
    return parseRealm(raw);
  } catch {
    return null;
  }
}

/** Speichert ein Reich; ohne Angabe das geöffnete. */
export function saveRealm(realm: Realm, realmId = currentRealm().id): boolean {
  // Die Adresse nennt ein Reich, das es hier nicht gibt: nirgends hineinschreiben.
  if (realmId === MISSING_ID) return true;
  try {
    localStorage.setItem(scopedKey(REALM_KEY, realmId), JSON.stringify(realm));
    return true;
  } catch {
    return false;
  }
}

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Höchstlänge für `by` in der Chronik (Name eines KI-Clients). */
export const BY_MAX = 40;
/** Längster Text eines Meilensteins, auch für Eingabefelder und MCP-Werkzeuge. */
export const MS_TEXT_MAX = 120;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const posInt = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

/** Felder, auf denen eine Stadt stehen darf: vorhanden und kein Meer. */
const LAND = new Set(HEXES.filter((h) => h.t !== 'sea').map((h) => hexKey(h.q, h.r)));

/** Vergibt eine neue ID, wenn sie fehlt oder schon vergeben ist. */
function uniqueId(v: unknown, prefix: string, seen: Set<string>) {
  let id = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  while (!id || seen.has(id)) id = newId(prefix);
  seen.add(id);
  return id;
}

function parseMilestones(v: unknown, seen: Set<string>): Milestone[] {
  if (!Array.isArray(v)) return [];
  // Jede Repo-Kennung nur einmal pro Stadt, sonst stünde ein Meilenstein doppelt da.
  const remotes = new Set<number>();
  return v.filter(isObj).flatMap((m) => {
    const t = str(m.t, MS_TEXT_MAX);
    if (!t) return [];
    const done = m.done === true;
    const ms: Milestone = {
      id: uniqueId(m.id, 'm', seen),
      t,
      done,
      doneAt: done ? time(m.doneAt) : null,
    };
    const at = time(m.at);
    if (at != null) ms.at = at;
    const remote = posInt(m.remote);
    if (remote != null && !remotes.has(remote)) {
      remotes.add(remote);
      ms.remote = remote;
      const due = time(m.due);
      if (due != null) ms.due = due;
      const open = posInt(m.openIssues);
      if (open != null) ms.openIssues = open;
    }
    return [ms];
  });
}

/** Übernimmt eine Repo-Verknüpfung nur, wenn die Adresse sich wieder sauber erkennen lässt. */
function parseRepo(v: unknown): RepoLink | undefined {
  if (!isObj(v) || typeof v.origin !== 'string' || typeof v.owner !== 'string') return undefined;
  if (typeof v.name !== 'string') return undefined;
  const where = parseRepoUrl(`${v.origin}/${v.owner}/${v.name}`);
  if (!where || where.owner !== v.owner || where.name !== v.name) return undefined;
  const repo: RepoLink = { ...where };
  const synced = time(v.syncedAt);
  if (synced != null) repo.syncedAt = synced;
  const pushed = time(v.pushedAt);
  if (pushed != null) repo.pushedAt = pushed;
  if (v.archived === true) repo.archived = true;
  const open = posInt(v.openIssues);
  if (open != null) repo.openIssues = open;
  return repo;
}

function parseProject(
  p: Raw,
  ids: Set<string>,
  msIds: Set<string>,
  taken: Set<string>
): Project | null {
  const name = str(p.name, 60);
  if (!name) return null;
  const created = time(p.created) ?? Date.now();
  const prog = typeof p.progress === 'number' && Number.isFinite(p.progress) ? p.progress : null;

  // Position nur übernehmen, wenn sie auf der Karte liegt und noch frei ist.
  let q: number | undefined;
  let r: number | undefined;
  if (Number.isInteger(p.q) && Number.isInteger(p.r)) {
    const key = hexKey(p.q as number, p.r as number);
    if (LAND.has(key) && !taken.has(key)) {
      taken.add(key);
      q = p.q as number;
      r = p.r as number;
    }
  }

  const repo = parseRepo(p.repo);
  const stamps = parseStamps(p.stamps);
  let ms = parseMilestones(p.ms, msIds);
  // Ohne Repo gibt es nichts, wo verknüpfte Meilensteine gepflegt würden.
  if (!repo) ms = unlinkMilestones(ms);

  return {
    id: uniqueId(p.id, 'p', ids),
    name,
    cat: oneOf(p.cat, CATEGORY_KEYS, 'leben'),
    status: oneOf(p.status, Object.keys(STAT) as Status[], 'idee'),
    ms,
    progress: prog == null ? undefined : Math.min(100, Math.max(0, Math.round(prog))),
    q,
    r,
    note: str(p.note, 2000),
    created,
    last: time(p.last) ?? created,
    example: p.example === true || undefined,
    repo,
    ...(typeof p.sea === 'string' && { sea: p.sea.trim().slice(0, SEA_MAX) }),
    ...parseNeeds(p.needs, p.id),
    ...(stamps && { stamps }),
  };
}

const STAMPED: StampedField[] = [
  'name',
  'cat',
  'status',
  'note',
  'progress',
  'pos',
  'repo',
  'ms',
  'sea',
  'needs',
];

/** Straßen: Kennungen anderer Städte, ohne Doppelte und ohne sich selbst. */
function parseNeeds(v: unknown, self: unknown): { needs?: string[] } {
  if (!Array.isArray(v)) return {};
  const ids = [
    ...new Set(v.filter((x): x is string => typeof x === 'string' && !!x && x.length <= 80)),
  ].filter((x) => x !== self);
  return ids.length ? { needs: ids.slice(0, NEEDS_MAX) } : {};
}

/** Längstes Seeweg-Thema, wie ein Stadtname. */
export const SEA_MAX = 60;

function parseStamps(v: unknown): Project['stamps'] {
  if (!isObj(v)) return undefined;
  const out: NonNullable<Project['stamps']> = {};
  for (const f of STAMPED) {
    const t = time(v[f]);
    if (t != null) out[f] = t;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Lösch-Vermerke: ID → Zeitpunkt. */
function parseDeleted(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(v)) return out;
  for (const [id, t] of Object.entries(v)) {
    const ts = time(t);
    if (id && id.length <= 80 && ts != null) out[id] = ts;
  }
  return out;
}

function parseChronicle(v: unknown): ChronicleEntry[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v.filter(isObj).flatMap((c) => {
    const text = str(c.text, 300);
    const ts = time(c.ts);
    if (!text || ts == null) return [];
    const cat = oneOf<CategoryKey | ''>(c.cat, CATEGORY_KEYS, '');
    return [
      {
        id: uniqueId(c.id, 'c', seen),
        ts,
        text,
        cat: cat || undefined,
        example: c.example === true || undefined,
        by: str(c.by, BY_MAX) || undefined,
      },
    ];
  });
}

/**
 * Prüft gespeicherte oder importierte Daten. Ungültige Einträge werden verworfen, unbekannte
 * Werte auf Standardwerte gesetzt, damit die Karte nie an kaputten Daten scheitert.
 */
export function parseRealm(raw: string): Realm {
  const data: unknown = JSON.parse(raw);
  if (!isObj(data) || !Array.isArray(data.projects)) {
    throw new Error('Keine Projektliste gefunden');
  }
  const ids = new Set<string>();
  const msIds = new Set<string>();
  const taken = new Set<string>();
  const projects = data.projects
    .filter(isObj)
    .map((p) => parseProject(p, ids, msIds, taken))
    .filter((p): p is Project => p !== null);
  assignPositions(projects);
  return {
    version: 1,
    projects,
    chronicle: parseChronicle(data.chronicle),
    deleted: parseDeleted(data.deleted),
    ...parseMeta(data.meta),
  };
}

function parseMeta(v: unknown): { meta?: RealmMeta } {
  if (!isObj(v)) return {};
  const name = str(v.name, NAME_MAX);
  const at = time(v.at);
  return name && at != null ? { meta: { name, at } } : {};
}

export function assignPositions(projects: Project[]) {
  const taken = projects.filter((p) => p.q != null).map((p) => ({ q: p.q!, r: p.r! }));
  for (const p of projects) {
    if (p.q != null) continue;
    const pos = placeCity(p.cat, taken);
    p.q = pos.q;
    p.r = pos.r;
    taken.push(pos);
  }
}

/** Beispielstädte, damit die Karte beim ersten Öffnen nicht leer ist. Klar als Beispiel markiert. */
export function exampleRealm(now = Date.now()): Realm {
  const ago = (d: number) => now - d * DAY;
  const ms = (id: string, t: string, doneDaysAgo?: number) => ({
    id,
    t,
    done: doneDaysAgo != null,
    doneAt: doneDaysAgo != null ? ago(doneDaysAgo) : null,
  });
  const base = { note: '', example: true, created: ago(60) };
  const projects: Project[] = [
    {
      ...base,
      id: 'ex1',
      name: 'Portfolio-Website',
      cat: 'code',
      status: 'aktiv',
      last: ago(3),
      ms: [
        ms('a1', 'Design-Entwurf', 12),
        ms('a2', 'Startseite bauen', 3),
        ms('a3', 'Projektseiten'),
        ms('a4', 'Domain verbinden'),
      ],
    },
    {
      ...base,
      id: 'ex2',
      name: 'Brettspiel-Podcast',
      cat: 'kreativ',
      status: 'aktiv',
      last: ago(20),
      ms: [
        ms('b1', 'Konzept', 40),
        ms('b2', 'Mikrofon kaufen', 30),
        ms('b3', 'Pilotfolge aufnehmen', 20),
        ms('b4', 'Schnitt'),
        ms('b5', 'Veröffentlichen'),
      ],
    },
    {
      ...base,
      id: 'ex3',
      name: 'Etsy-Shop für Drucke',
      cat: 'business',
      status: 'pausiert',
      last: ago(40),
      ms: [ms('c1', 'Motive auswählen', 40), ms('c2', 'Shop anlegen'), ms('c3', 'Produktfotos')],
    },
    {
      ...base,
      id: 'ex4',
      name: 'Japanisch lernen',
      cat: 'lernen',
      status: 'aktiv',
      last: ago(1),
      ms: [
        ms('d1', 'Hiragana', 40),
        ms('d2', 'Katakana', 5),
        ms('d3', '100 Kanji', 1),
        ms('d4', 'N5-Prüfung'),
      ],
    },
    {
      ...base,
      id: 'ex5',
      name: 'Hochbeet im Garten',
      cat: 'leben',
      status: 'fertig',
      last: ago(12),
      ms: [ms('e1', 'Holz besorgen', 40), ms('e2', 'Aufbauen', 20), ms('e3', 'Bepflanzen', 12)],
    },
    {
      ...base,
      id: 'ex6',
      name: 'Smart-Home-Dashboard',
      cat: 'code',
      status: 'idee',
      last: ago(9),
      ms: [],
    },
    {
      ...base,
      id: 'ex7',
      name: 'Kurzgeschichten',
      cat: 'kreativ',
      status: 'aktiv',
      last: ago(9),
      ms: [
        ms('g1', 'Drei Geschichten schreiben', 9),
        ms('g2', 'Überarbeiten'),
        ms('g3', 'Cover gestalten'),
      ],
    },
  ];
  assignPositions(projects);
  const chronicle: ChronicleEntry[] = [
    {
      id: 'exc1',
      example: true,
      ts: ago(1),
      text: 'Japanisch lernen steigt auf: jetzt Großstadt (75 %)',
      cat: 'lernen',
    },
    {
      id: 'exc2',
      example: true,
      ts: ago(3),
      text: 'Portfolio-Website: „Startseite bauen“ erreicht',
      cat: 'code',
    },
    {
      id: 'exc3',
      example: true,
      ts: ago(12),
      text: 'Hochbeet im Garten ist vollendet – ein Weltwunder!',
      cat: 'leben',
    },
  ];
  return { version: 1, projects, chronicle, deleted: {} };
}
