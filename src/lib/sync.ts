/** Gleicht die Meilensteine einer Stadt mit denen ihres Repos ab. Reine Funktion ohne Netz. */
import type { Milestone } from './types';
import type { RemoteMilestone } from './repo';

export interface MergeResult {
  ms: Milestone[];
  /** Neu aus dem Repo übernommene Meilensteine. */
  added: number;
  /** Im Repo gelöschte und deshalb hier entfernte Meilensteine. */
  removed: number;
  /** Meilensteine, die seit dem letzten Abgleich im Repo geschlossen wurden. */
  reached: Milestone[];
}

const norm = (t: string) => t.trim().toLowerCase();

/**
 * Regeln:
 * - Das Repo ist die Quelle für verknüpfte Meilensteine: Titel, Status, Abschlussdatum,
 *   Fälligkeit und offene Issues kommen von dort.
 * - Ein eigener (noch nicht verknüpfter) Meilenstein mit gleichem Titel wird übernommen statt
 *   doppelt angelegt. So lassen sich bestehende Städte nachträglich verbinden.
 * - Im Repo gelöschte Meilensteine verschwinden auch hier.
 * - Eigene Meilensteine ohne Gegenstück im Repo bleiben unverändert.
 * - Die Reihenfolge bleibt, neue Meilensteine kommen in Roadmap-Reihenfolge ans Ende.
 */
export function mergeMilestones(
  local: Milestone[],
  remote: RemoteMilestone[],
  newId: () => string
): MergeResult {
  const byRemote = new Map(remote.map((r) => [r.remote, r]));
  const linked = new Set<number>();
  const reached: Milestone[] = [];
  let removed = 0;

  // Erst die schon verknüpften, damit eine Titel-Übernahme ihnen nichts wegschnappt.
  for (const m of local) if (m.remote != null && byRemote.has(m.remote)) linked.add(m.remote);

  // Freie Repo-Meilensteine nach Titel, für die Übernahme eigener Meilensteine.
  const freeByTitle = new Map<string, RemoteMilestone>();
  for (const r of remote) {
    if (!linked.has(r.remote) && !freeByTitle.has(norm(r.t))) freeByTitle.set(norm(r.t), r);
  }

  const ms: Milestone[] = [];
  const used = new Set<number>();
  for (const m of local) {
    let r: RemoteMilestone | undefined;
    if (m.remote != null) {
      r = byRemote.get(m.remote);
      if (!r || used.has(r.remote)) {
        removed++;
        continue;
      }
    } else {
      r = freeByTitle.get(norm(m.t));
      if (!r) {
        ms.push({ ...m });
        continue;
      }
      freeByTitle.delete(norm(m.t));
      linked.add(r.remote);
    }
    used.add(r.remote);
    const next = fromRemote(r, m.id);
    if (next.done && !m.done) reached.push(next);
    ms.push(next);
  }

  let added = 0;
  for (const r of remote) {
    if (linked.has(r.remote)) continue;
    ms.push(fromRemote(r, newId()));
    added++;
  }
  return { ms, added, removed, reached };
}

/** Ein Meilenstein aus dem Repo, mit unserer Kennung. */
export function fromRemote(r: RemoteMilestone, id: string): Milestone {
  const m: Milestone = {
    id,
    t: r.t,
    done: r.done,
    doneAt: r.done ? r.doneAt : null,
    remote: r.remote,
  };
  if (r.due != null) m.due = r.due;
  if (r.openIssues) m.openIssues = r.openIssues;
  return m;
}

/** Hebt die Verknüpfung auf: Die Meilensteine bleiben, sind aber wieder eigene. */
export function unlinkMilestones(ms: Milestone[]): Milestone[] {
  return ms.map(({ id, t, done, doneAt, at }) =>
    at == null ? { id, t, done, doneAt } : { id, t, done, doneAt, at }
  );
}

/** Für neue Städte: Repo-Meilensteine in Roadmap-Reihenfolge vorne, eigene dahinter. */
export function repoFirst(ms: Milestone[], remote: RemoteMilestone[]): Milestone[] {
  const pos = new Map(remote.map((r, i) => [r.remote, i]));
  const rank = (m: Milestone) => (m.remote != null ? (pos.get(m.remote) ?? 0) : Infinity);
  return [...ms].sort((a, b) => rank(a) - rank(b));
}
