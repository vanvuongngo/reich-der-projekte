/**
 * Straßen innerhalb eines Reichs: „B braucht A“. Gespeichert ist das bei B (`needs`), auf der
 * Karte führt eine Straße von A nach B. Ist A fertig, ist die Straße gepflastert, sonst im Bau.
 * Das Gegenstück zu den Seewegen zwischen Reichen (world.ts).
 */
import type { Coord } from './hex';
import type { Project } from './types';

/** Höchstens so viele Abhängigkeiten pro Stadt. */
export const NEEDS_MAX = 12;

export interface Road {
  /** Die gebrauchte Stadt (Anfang der Straße). */
  from: Project;
  /** Die Stadt, die sie braucht (Ende der Straße). */
  to: Project;
  /** Die gebrauchte Stadt ist fertig. */
  built: boolean;
}

/** Fertig heißt: Status „fertig“ (Weltwunder). */
export const isDone = (p: Project) => p.status === 'fertig';

const byId = (projects: Project[]) => new Map(projects.map((p) => [p.id, p]));

/** Die Städte, die `p` braucht und die es in diesem Reich gibt. */
export function needsOf(p: Project, projects: Project[]): Project[] {
  const all = byId(projects);
  return (p.needs ?? []).map((id) => all.get(id)).filter((x): x is Project => !!x && x !== p);
}

/** Die Städte, die `p` brauchen. */
export const neededBy = (p: Project, projects: Project[]) =>
  projects.filter((x) => x !== p && (x.needs ?? []).includes(p.id));

/** Worauf `p` noch wartet: gebrauchte Städte, die nicht fertig sind. */
export const waitingFor = (p: Project, projects: Project[]) =>
  needsOf(p, projects).filter((x) => !isDone(x));

/** Alle Straßen des Reichs. Verweise auf gelöschte oder umgesiedelte Städte fallen weg. */
export function roadsOf(projects: Project[]): Road[] {
  const all = byId(projects);
  const out: Road[] = [];
  for (const to of projects) {
    for (const id of new Set(to.needs ?? [])) {
      const from = all.get(id);
      if (from && from !== to) out.push({ from, to, built: isDone(from) });
    }
  }
  return out;
}

/** Ob `needId` (auch über Umwege) schon `id` braucht. Dann ergäbe „id braucht needId“ einen Kreis. */
export function wouldCycle(projects: Project[], id: string, needId: string): boolean {
  if (id === needId) return true;
  const all = byId(projects);
  const seen = new Set<string>();
  const stack = [needId];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === id) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const n of all.get(cur)?.needs ?? []) stack.push(n);
  }
  return false;
}

/** Städte, die `p` zusätzlich brauchen kann: nicht sich selbst, nicht doppelt, kein Kreis. */
export function needCandidates(p: Project, projects: Project[]): Project[] {
  const have = new Set(p.needs ?? []);
  return projects
    .filter((x) => x.id !== p.id && !have.has(x.id) && !wouldCycle(projects, p.id, x.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Felder auf der geraden Linie zwischen zwei Hex-Feldern, beide Enden eingeschlossen. */
export function hexLine(a: Coord, b: Coord): Coord[] {
  const n = (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
  if (n === 0) return [{ q: a.q, r: a.r }];
  // Kleiner Versatz, damit Punkte genau auf einer Kante immer zur selben Seite fallen.
  const aq = a.q + 1e-6;
  const ar = a.r + 1e-6;
  const out: Coord[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(cubeRound(aq + (b.q - aq) * t, ar + (b.r - ar) * t));
  }
  return out;
}

function cubeRound(fq: number, fr: number): Coord {
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  // Sonst passt s nicht, wird aber nicht gebraucht.
  return { q: q === 0 ? 0 : q, r: r === 0 ? 0 : r };
}
