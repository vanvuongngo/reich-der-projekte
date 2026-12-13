/**
 * Inselkarte: alle Reiche dieses Browsers als Inseln auf einem Meer, verbunden durch Seewege
 * zwischen Städten, die in mehreren Reichen am selben Thema arbeiten.
 */
import { DAY, isStale, milestonesBetween, territory } from './game';
import { HEXES, MAP_BOUNDS, corners, hexDist, hexKey, toPixel } from './hex';
import type { RealmInfo } from './realms';
import { realmHref } from './realms';
import { repoLabel } from './repo';
import type { Project } from './types';

/** Ein Reich mit seinen Städten, so wie es auf der Inselkarte erscheint. */
export interface Island extends RealmInfo {
  projects: Project[];
}

/** Adresse der Inselkarte; lässt sich wie jedes Reich als Lesezeichen speichern. */
export const WORLD_HREF = '?ansicht=inseln';
export const isWorld = (search: string) =>
  new URLSearchParams(search).get('ansicht')?.trim().toLowerCase() === 'inseln';

/** Wem gehört welches Feld? Das nächstgelegene Projekt in Reichweite (Ideen zählen nicht). */
export function owners(projects: Project[]): Map<string, Project> {
  const real = projects.filter((p) => p.q != null && p.status !== 'idee');
  const owner = new Map<string, Project>();
  for (const h of HEXES) {
    if (h.t === 'sea') continue;
    let best: Project | null = null;
    let bd = 99;
    for (const c of real) {
      const d = hexDist(h, { q: c.q!, r: c.r! });
      if (d <= territory(c) && d < bd) {
        bd = d;
        best = c;
      }
    }
    if (best) owner.set(hexKey(h.q, h.r), best);
  }
  return owner;
}

/** Dreht ein Feld um k · 60° um die Kartenmitte. Das Hex-Raster bildet sich dabei auf sich ab. */
export function rotateHex(q: number, r: number, k: number): { q: number; r: number } {
  let a = q;
  let b = r;
  for (let i = 0; i < ((k % 6) + 6) % 6; i++) [a, b] = [-b, a + b];
  return { q: a + 0, r: b + 0 };
}

/** Feste Drehung je Reich, damit nicht alle Inseln gleich aussehen. */
export function islandTurn(id: string): number {
  let h = 7;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 6;
}

/** Platz unter jeder Insel für Name und Zahlen. */
export const LABEL_SPACE = 110;
const GAP = Math.round(MAP_BOUNDS.w * 0.14);
const PAD = 60;

/**
 * Mittelpunkte der Inseln: höchstens drei nebeneinander, jede zweite Reihe versetzt wie ein
 * Archipel. Dazu der Ausschnitt, der alles zeigt.
 */
export function layoutIslands(n: number) {
  const W = MAP_BOUNDS.w;
  const H = MAP_BOUNDS.h + LABEL_SPACE;
  const cols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(n))));
  const rows = Math.max(1, Math.ceil(n / cols));
  const stagger = rows > 1 && cols > 1 && n > cols ? (W + GAP) / 2 : 0;
  const centers: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const shift = row % 2 ? stagger : 0;
    centers.push([
      PAD + shift + col * (W + GAP) + W / 2,
      PAD + row * (H + GAP / 2) + MAP_BOUNDS.h / 2,
    ]);
  }
  const width = PAD * 2 + cols * W + (cols - 1) * GAP + stagger;
  const height = PAD * 2 + rows * H + (rows - 1) * (GAP / 2);
  return { centers, width, height };
}

/** Position einer Stadt auf ihrer Insel (gedreht), relativ zur Inselmitte. */
export function cityOffset(p: Project, turn: number): [number, number] {
  const h = rotateHex(p.q ?? 0, p.r ?? 0, turn);
  return toPixel(h.q, h.r);
}

export interface WorldCity {
  realm: string;
  /** Kurzname des Reichs für Links. */
  slug: string;
  realmName: string;
  id: string;
  name: string;
  /** Position auf der Inselkarte. */
  x: number;
  y: number;
  repo?: string;
  /** Seeweg-Thema der Stadt, siehe Project.sea. */
  sea?: string;
}

export interface SeaRoute {
  a: WorldCity;
  b: WorldCity;
  /** Warum verbunden: der gemeinsame Name oder das gemeinsame Repo. */
  label: string;
}

export const nameKey = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ');

/** Woran eine Stadt Seewege knüpft: Thema (sonst Name) und Repo. Keine bei leerem Thema. */
export function seaKeys(c: { name: string; sea?: string; repo?: string }) {
  if (c.sea === '') return { topic: null, label: '', repo: null };
  const label = (c.sea ?? c.name).trim();
  return { topic: nameKey(label) || null, label, repo: c.repo ?? null };
}

/** Anker für eine Stadt in der Adresse: `?reich=arbeit#stadt=<id>`. */
export const CITY_HASH = '#stadt=';

/** Adresse einer Stadt in ihrem Reich, zum Teilen und als Lesezeichen. */
export const cityHref = (slug: string, id: string) =>
  `${realmHref(slug)}${CITY_HASH}${encodeURIComponent(id)}`;

/** Die Stadt, die der Anker nennt, sonst null. */
export function cityFromHash(hash: string): string | null {
  if (!hash.startsWith(CITY_HASH)) return null;
  try {
    return decodeURIComponent(hash.slice(CITY_HASH.length)) || null;
  } catch {
    return null;
  }
}

/**
 * Anker passend zur gewählten Stadt, oder null, wenn der Anker bleiben soll: Andere Anker
 * (Abgleich- und Kopplungs-Links) gehören nicht uns und werden nicht überschrieben.
 */
export function hashFor(hash: string, sel: string | null): string | null {
  if (hash && hash !== '#' && !hash.startsWith(CITY_HASH)) return null;
  const want = sel ? `${CITY_HASH}${encodeURIComponent(sel)}` : '';
  const now = hash === '#' ? '' : hash;
  return want === now ? null : want;
}

/** Eine Stadt aus einem anderen Reich, knapp genug für den Zustand der Seite. */
export interface SeaCity {
  realm: string;
  slug: string;
  realmName: string;
  id: string;
  name: string;
  /** Repo als `owner/name`, wie auf der Inselkarte. */
  repo?: string;
  sea?: string;
  status: Project['status'];
  /** Erledigte und alle Meilensteine. */
  done: number;
  total: number;
  /** Letzte Aktivität. */
  last: number;
}

/** Eine Stadt knapp, so wie sie in `state.sea` steht. */
export function seaCity(isl: RealmInfo, p: Project): SeaCity {
  return {
    realm: isl.id,
    slug: isl.slug,
    realmName: isl.name,
    id: p.id,
    name: p.name,
    repo: p.repo ? repoLabel(p.repo) : undefined,
    ...(p.sea != null && { sea: p.sea }),
    status: p.status,
    done: p.ms.filter((m) => m.done).length,
    total: p.ms.length,
    last: p.last,
  };
}

/** Die Städte aller übrigen Reiche, um von hier aus Seewege zu finden. */
export function seaCities(islands: Island[], here: string): SeaCity[] {
  return islands
    .filter((isl) => isl.id !== here)
    .flatMap((isl) => isl.projects.map((p) => seaCity(isl, p)));
}

/** Ein Seeweg von einer Stadt hier in ein anderes Reich. */
export interface Seaway extends SeaCity {
  /** Gleiches Thema (bzw. gleicher Name) oder gleiches Repo. */
  via: 'name' | 'repo';
}

/**
 * Seewege einer Stadt: Städte in anderen Reichen mit gleichem Thema (ohne eigenes Thema: Name)
 * oder gleichem Repo. Dieselbe Regel wie für die Linien auf der Inselkarte.
 */
export function seawaysOf(p: Pick<Project, 'name' | 'repo' | 'sea'>, others: SeaCity[]): Seaway[] {
  const me = seaKeys({ name: p.name, sea: p.sea, repo: p.repo ? repoLabel(p.repo) : undefined });
  if (!me.topic && !me.repo) return [];
  const out: Seaway[] = [];
  for (const c of others) {
    const k = seaKeys(c);
    const via =
      me.topic && k.topic === me.topic ? 'name' : me.repo && k.repo === me.repo ? 'repo' : null;
    if (via) out.push({ ...c, via });
  }
  return out;
}

/** Zusammen über alle Reiche: Meilensteine, Zahl der Reiche und wo zuletzt gebaut wurde. */
export function seaSummary(
  p: Pick<Project, 'ms' | 'last'>,
  ways: Pick<SeaCity, 'realm' | 'realmName' | 'done' | 'total' | 'last'>[]
) {
  let done = p.ms.filter((m) => m.done).length;
  let total = p.ms.length;
  let last = p.last;
  let lastIn: string | null = null;
  for (const w of ways) {
    done += w.done;
    total += w.total;
    if (w.last > last) {
      last = w.last;
      lastIn = w.realmName;
    }
  }
  return { realms: 1 + new Set(ways.map((w) => w.realm)).size, done, total, last, lastIn };
}

/**
 * Seewege zwischen Städten verschiedener Reiche mit gleichem Thema (sonst Namen) oder Repo. Je Thema
 * eine Kette durch die Reiche (in Reihenfolge der Inseln), damit es nicht zum Netz wird.
 */
export function seaRoutes(cities: WorldCity[]): SeaRoute[] {
  const groups = new Map<string, { label: string; cities: WorldCity[] }>();
  const add = (key: string, label: string, c: WorldCity) => {
    const g = groups.get(key) ?? { label, cities: [] };
    if (!g.cities.some((x) => x.realm === c.realm)) g.cities.push(c);
    groups.set(key, g);
  };
  for (const c of cities) {
    const k = seaKeys(c);
    if (k.topic) add(`n:${k.topic}`, k.label, c);
    if (k.repo) add(`r:${k.repo}`, k.repo, c);
  }
  const routes: SeaRoute[] = [];
  const seen = new Set<string>();
  for (const g of groups.values()) {
    for (let i = 1; i < g.cities.length; i++) {
      const a = g.cities[i - 1];
      const b = g.cities[i];
      const key = [a.id, b.id].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push({ a, b, label: g.label });
    }
  }
  return routes;
}

/** Zahlen einer Insel, wie oben in der Leiste eines Reichs. */
export function islandStats(projects: Project[], now = Date.now()) {
  return {
    cities: projects.filter((p) => p.status !== 'idee').length,
    active: projects.filter((p) => p.status === 'aktiv').length,
    week: milestonesBetween(projects, now - 7 * DAY, now + 1),
    wonders: projects.filter((p) => p.status === 'fertig').length,
    stale: projects.filter((p) => isStale(p, now)).length,
  };
}

/** Alle Inseln, ihre Lage und die Seewege dazwischen. */
export function archipelago(islands: Island[]) {
  const { centers, width, height } = layoutIslands(islands.length);
  const cities: WorldCity[] = [];
  islands.forEach((isl, i) => {
    const turn = islandTurn(isl.id || isl.slug);
    for (const p of isl.projects) {
      if (p.q == null) continue;
      const [dx, dy] = cityOffset(p, turn);
      cities.push({
        realm: isl.id,
        slug: isl.slug,
        realmName: isl.name,
        id: p.id,
        name: p.name,
        x: centers[i][0] + dx,
        y: centers[i][1] + dy,
        repo: p.repo ? repoLabel(p.repo) : undefined,
        ...(p.sea != null && { sea: p.sea }),
      });
    }
  });
  return { centers, width, height, routes: seaRoutes(cities) };
}

/** Biegung der Seewege: Abstand des Kontrollpunkts von der Mitte, relativ zur Länge. */
const BEND = 0.18;

/** Leicht gebogener Seeweg, damit er nicht wie eine Grenze aussieht. */
export function routePath(r: SeaRoute) {
  const mx = (r.a.x + r.b.x) / 2;
  const my = (r.a.y + r.b.y) / 2;
  const dx = r.b.x - r.a.x;
  const dy = r.b.y - r.a.y;
  return `M${r.a.x} ${r.a.y}Q${mx - dy * BEND} ${my + dx * BEND} ${r.b.x} ${r.b.y}`;
}

/** Mitte des gebogenen Seewegs (Kurve bei t = ½), dort steht sein Name. */
export function routeMid(r: SeaRoute): [number, number] {
  const dx = r.b.x - r.a.x;
  const dy = r.b.y - r.a.y;
  return [(r.a.x + r.b.x) / 2 - (dy * BEND) / 2, (r.a.y + r.b.y) / 2 + (dx * BEND) / 2];
}

/** Name eines Seewegs fürs Schild: lange Namen gekürzt, der volle steht im Tooltip. */
export const routeLabel = (label: string, max = 26) =>
  label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label;

/** Namen der beiden Städte eines Seewegs, einer, wenn sie gleich heißen. */
export function routeCities(r: SeaRoute) {
  const a = r.a.name.trim();
  const b = r.b.name.trim();
  return nameKey(a) === nameKey(b) ? [a] : [a, b];
}

/** Text fürs Schild auf der Karte: beide Städte, je gekürzt, damit das Schild nicht ausufert. */
export function routeSign(r: SeaRoute) {
  const names = routeCities(r);
  return names.length === 1
    ? routeLabel(names[0])
    : names.map((n) => routeLabel(n, 16)).join(' ↔ ');
}

/** Text in Zeilen von höchstens `max` Zeichen, an Leerzeichen umbrochen; zu lange Wörter gekürzt. */
export function wrapWords(text: string, max: number) {
  const lines: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const w = word.length > max ? `${word.slice(0, max - 1)}…` : word;
    const last = lines.length - 1;
    if (last >= 0 && lines[last].length + 1 + w.length <= max) lines[last] += ` ${w}`;
    else lines.push(w);
  }
  return lines;
}

/**
 * Voller Text fürs große Schild (Finger auf dem Schild): nicht gekürzt, sondern umbrochen. Zwei
 * Städte passen in eine Zeile oder stehen untereinander, die zweite mit „↔“ davor.
 */
export function routeSignLines(r: SeaRoute, max = 24) {
  const names = routeCities(r);
  const one = names.join(' ↔ ');
  if (one.length <= max) return [one];
  return names.length === 1
    ? wrapWords(names[0], max)
    : [...wrapWords(names[0], max), ...wrapWords(`↔ ${names[1]}`, max)];
}

/** Ungefähre Breite eines Schilds für Text in system-ui, ohne zu messen. */
export const routeLabelWidth = (text: string, size: number) =>
  Math.round(text.length * size * 0.64);

const silhouettes = new Map<number, string>();

/** Umriss einer Insel als ein einziger Pfad (alle Landfelder), um die Inselmitte, gedreht. */
export function islandSilhouette(turn: number): string {
  const k = ((turn % 6) + 6) % 6;
  let d = silhouettes.get(k);
  if (d) return d;
  d = HEXES.filter((h) => h.t !== 'sea')
    .map((h) => {
      const r = rotateHex(h.q, h.r, k);
      const [x, y] = toPixel(r.q, r.r);
      return `M${corners(x, y, 31)
        .map(([a, b]) => `${Math.round(a)} ${Math.round(b)}`)
        .join('L')}Z`;
    })
    .join('');
  silhouettes.set(k, d);
  return d;
}

/**
 * Farbe je Insel, nach ihrer Reihenfolge: So haben Nachbarn sicher verschiedene Farben. Kein
 * Gold, das gehört den Seewegen und dem geöffneten Reich.
 */
export const ISLAND_COLORS = ['#4fc3b0', '#a78bfa', '#f08a6c', '#6aa9f0', '#e77fb0', '#a3c95a'];
export const islandColor = (i: number) => ISLAND_COLORS[i % ISLAND_COLORS.length];
