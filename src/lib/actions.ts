/** Änderungen am Reich. Jede Aktion verändert den Zustand, schreibt die Chronik und speichert. */
import type { CategoryKey, Project, RepoLink, Status, View } from './types';
import { LEVELS, STAT, level, progress } from './game';
import { placeCity } from './hex';
import { KIND_NAME, RepoError, fetchRepo, parseRepoUrl, repoLabel } from './repo';
import type { RemoteRepo } from './repo';
import { newId, saveRealm } from './storage';
import { mergeMilestones, repoFirst, unlinkMilestones } from './sync';

export interface RealmState {
  loaded: boolean;
  storageOk: boolean;
  projects: Project[];
  chronicle: { id: string; ts: number; text: string; cat?: CategoryKey; example?: boolean }[];
  view: View;
  sel: string | null;
  confirmDel: boolean;
  confirmEx: boolean;
  /** Bestätigung für "Zurücksetzen" ist offen. */
  confirmReset: boolean;
  toast: string;
  toastSeq: number;
  /** Inhalt einer gewählten Importdatei, bis der Import bestätigt ist. */
  pendingImport: string | null;
  /** Städte, deren Repo gerade abgeglichen wird. */
  syncing: string[];
}

const CHRONICLE_LIMIT = 200;

export function showToast(s: RealmState, msg: string) {
  s.toast = msg;
  const seq = ++s.toastSeq;
  setTimeout(() => {
    if (s.toastSeq === seq) s.toast = '';
  }, 2600);
}

export function commit(s: RealmState) {
  const ok = saveRealm({
    version: 1,
    projects: s.projects,
    chronicle: s.chronicle.slice(0, CHRONICLE_LIMIT),
  });
  if (!ok && s.storageOk) {
    s.storageOk = false;
    showToast(s, 'Speichern im Browser ist blockiert. Exportiere deine Daten als Datei.');
  }
}

/** Einträge zu Beispielstädten tragen deren Markierung, damit „Beispiele entfernen“ sie mitnimmt. */
function log(s: RealmState, text: string, p?: { cat: CategoryKey; example?: boolean }) {
  const entry = {
    id: newId('c'),
    ts: Date.now(),
    text,
    cat: p?.cat,
    example: p?.example || undefined,
  };
  s.chronicle = [entry, ...s.chronicle].slice(0, CHRONICLE_LIMIT);
}

const find = (s: RealmState, id: string) => s.projects.find((p) => p.id === id);

export function selectCity(s: RealmState, id: string) {
  s.sel = id;
  s.view = 'stadt';
  s.confirmDel = false;
}

export function setView(s: RealmState, v: View) {
  s.view = v;
  if (v !== 'stadt') s.sel = null;
  s.confirmDel = false;
}

/**
 * Meilensteine aus einem Repo beim Gründen: `link` verbindet die Stadt mit dem Repo (danach
 * gepflegt im Repo), `copy` übernimmt sie einmalig als eigene, ohne Verbindung.
 */
export interface RepoImport {
  where: Pick<RepoLink, 'kind' | 'origin' | 'owner' | 'name'>;
  remote: RemoteRepo;
  mode: 'link' | 'copy';
}

export function createProject(
  s: RealmState,
  input: {
    name: string;
    cat: CategoryKey;
    status: Status;
    milestones: string;
    repo?: RepoImport;
  }
) {
  const name = input.name.trim();
  if (!name) return;
  const pos = placeCity(
    input.cat,
    s.projects.filter((p) => p.q != null).map((p) => ({ q: p.q!, r: p.r! }))
  );
  const now = Date.now();
  const p: Project = {
    id: newId('p'),
    name,
    cat: input.cat,
    status: input.status,
    ms: input.milestones
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t, i) => ({ id: newId('m') + i, t, done: false })),
    q: pos.q,
    r: pos.r,
    note: '',
    created: now,
    last: now,
  };
  log(
    s,
    p.status === 'idee' ? `Späher melden eine neue Idee: ${name}` : `${name} wurde gegründet`,
    p
  );
  // Repo-Daten übertragen, bevor die Stadt in den Zustand kommt.
  const imp = input.repo;
  if (imp?.mode === 'link') {
    p.repo = { ...imp.where };
    applyRemote(s, p, imp.remote, now);
    p.ms = repoFirst(p.ms, imp.remote.milestones);
  } else if (imp?.mode === 'copy') {
    const merged = mergeMilestones(p.ms, imp.remote.milestones, () => newId('m'));
    p.ms = unlinkMilestones(repoFirst(merged.ms, imp.remote.milestones));
    const n = imp.remote.milestones.length;
    log(
      s,
      `${name}: ${n} ${n === 1 ? 'Meilenstein' : 'Meilensteine'} aus ${repoLabel(imp.where)} kopiert`,
      p
    );
  }
  s.projects = [...s.projects, p];
  commit(s);
  showToast(
    s,
    p.repo
      ? `Gegründet und mit ${repoLabel(p.repo)} verbunden`
      : p.status === 'idee'
        ? 'Idee im Nebel markiert'
        : 'Stadt gegründet'
  );
  selectCity(s, p.id);
}

export function setStatus(s: RealmState, id: string, status: Status) {
  const p = find(s, id);
  if (!p || p.status === status) return;
  const before = p.status;
  p.status = status;
  p.last = Date.now();
  if (status === 'fertig') log(s, `${p.name} ist vollendet – ein Weltwunder!`, p);
  else if (status === 'aktiv' && before === 'idee')
    log(s, `${p.name} wurde aus dem Nebel gegründet`, p);
  else log(s, `${p.name}: ${STAT[before]} → ${STAT[status]}`, p);
  commit(s);
  if (status === 'fertig') showToast(s, 'Weltwunder vollendet!');
}

export function toggleMilestone(s: RealmState, id: string, msId: string, done: boolean) {
  const p = find(s, id);
  // Verknüpfte Meilensteine werden im Repo gepflegt.
  if (!p || p.ms.some((m) => m.id === msId && m.remote != null)) return;
  const before = level(p);
  p.ms = p.ms.map((m) =>
    m.id === msId ? { ...m, done, doneAt: done ? Date.now() : null } : { ...m }
  );
  p.last = Date.now();
  const after = level(p);
  const m = p.ms.find((x) => x.id === msId);
  if (after > before && after < 6) {
    log(s, `${p.name} steigt auf: jetzt ${LEVELS[after]} (${progress(p)} %)`, p);
    showToast(s, `Aufstieg: ${LEVELS[after]}!`);
  } else if (done && m) {
    log(s, `${p.name}: „${m.t}“ erreicht`, p);
    showToast(s, 'Meilenstein erreicht');
  }
  commit(s);
}

export function addMilestone(s: RealmState, id: string, text: string) {
  const p = find(s, id);
  const t = text.trim();
  if (!p || !t) return;
  p.ms = [...p.ms, { id: newId('m'), t, done: false }];
  p.last = Date.now();
  commit(s);
}

export function removeMilestone(s: RealmState, id: string, msId: string) {
  const p = find(s, id);
  if (!p || p.ms.some((m) => m.id === msId && m.remote != null)) return;
  p.ms = p.ms.filter((m) => m.id !== msId);
  commit(s);
}

export function setManualProgress(s: RealmState, id: string, value: number) {
  const p = find(s, id);
  if (!p) return;
  const before = level(p);
  p.progress = value;
  p.last = Date.now();
  const after = level(p);
  if (after > before && after < 6) {
    log(s, `${p.name} steigt auf: jetzt ${LEVELS[after]} (${value} %)`, p);
    showToast(s, `Aufstieg: ${LEVELS[after]}!`);
  }
  commit(s);
}

export function updateFields(
  s: RealmState,
  id: string,
  patch: Partial<Pick<Project, 'name' | 'cat' | 'note'>>
) {
  const p = find(s, id);
  if (!p) return;
  Object.assign(p, patch);
  commit(s);
}

export function deleteProject(s: RealmState, id: string) {
  const p = find(s, id);
  if (!p) return;
  s.projects = s.projects.filter((x) => x.id !== id);
  log(s, `${p.name} wurde aufgegeben`, p);
  commit(s);
  setView(s, 'rat');
  showToast(s, 'Stadt aufgegeben');
}

export function removeExamples(s: RealmState) {
  s.projects = s.projects.filter((p) => !p.example);
  s.chronicle = s.chronicle.filter((c) => !c.example);
  s.confirmEx = false;
  if (s.sel && !find(s, s.sel)) setView(s, 'rat');
  commit(s);
  showToast(s, 'Beispiele entfernt');
}

/** Löscht alle Städte und die ganze Chronik. Die Oberfläche fragt vorher nach. */
export function resetRealm(s: RealmState) {
  const n = s.projects.length;
  s.projects = [];
  s.chronicle = [];
  s.confirmReset = false;
  s.confirmEx = false;
  s.pendingImport = null;
  setView(s, 'rat');
  commit(s);
  showToast(
    s,
    n === 1 ? 'Reich zurückgesetzt: 1 Stadt gelöscht' : `Reich zurückgesetzt: ${n} Städte gelöscht`
  );
}

/** Nach so langer Zeit gleicht die App beim Öffnen von selbst ab. Schont das Abruflimit. */
export const AUTO_SYNC_AFTER = 10 * 60_000;

type Fetch = typeof fetch;

/** Verknüpft eine Stadt mit einem öffentlichen Repo und gleicht sofort ab. */
export async function linkRepo(s: RealmState, id: string, input: string, fetchFn?: Fetch) {
  const p = find(s, id);
  if (!p) return;
  const where = parseRepoUrl(input);
  if (!where) {
    showToast(s, 'Das ist keine Repo-Adresse. Beispiel: github.com/besitzer/repo');
    return;
  }
  p.repo = where;
  commit(s);
  await syncProject(s, id, { fetchFn, manual: true });
}

/** Hebt die Verknüpfung auf. Die Meilensteine bleiben als eigene erhalten. */
export function unlinkRepo(s: RealmState, id: string) {
  const p = find(s, id);
  if (!p?.repo) return;
  const label = repoLabel(p.repo);
  p.repo = undefined;
  p.ms = unlinkMilestones(p.ms);
  log(s, `${p.name} ist nicht mehr mit ${label} verbunden`, p);
  commit(s);
  showToast(s, 'Verknüpfung gelöst');
}

/**
 * Holt Meilensteine und Eckdaten aus dem Repo und überträgt sie auf die Stadt.
 * Liefert eine Fehlermeldung oder null. Mit `manual` gibt es immer eine Rückmeldung als Toast.
 */
export async function syncProject(
  s: RealmState,
  id: string,
  opts: { fetchFn?: Fetch; manual?: boolean; now?: () => number } = {}
): Promise<string | null> {
  const start = find(s, id);
  if (!start?.repo || s.syncing.includes(id)) return null;
  const where = { ...start.repo };
  s.syncing = [...s.syncing, id];
  let remote: RemoteRepo;
  try {
    remote = await fetchRepo(where, opts.fetchFn);
  } catch (e) {
    const msg =
      e instanceof RepoError ? e.message : `Abgleich mit ${repoLabel(where)} fehlgeschlagen.`;
    if (opts.manual) showToast(s, msg);
    return msg;
  } finally {
    s.syncing = s.syncing.filter((x) => x !== id);
  }

  // Während des Abrufs kann die Stadt gelöscht oder anders verknüpft worden sein.
  const p = find(s, id);
  const r = p?.repo;
  if (!p || !r || r.origin !== where.origin || r.owner !== where.owner || r.name !== where.name) {
    return null;
  }

  const { merged, first, before, after } = applyRemote(s, p, remote, (opts.now ?? Date.now)());
  commit(s);

  if (opts.manual) {
    const parts = [
      merged.added && `${merged.added} neu`,
      merged.reached.length && `${merged.reached.length} erreicht`,
      merged.removed && `${merged.removed} entfernt`,
    ].filter(Boolean);
    showToast(
      s,
      first
        ? `Mit ${repoLabel(r)} verbunden`
        : parts.length
          ? `Abgeglichen: ${parts.join(', ')}`
          : 'Alles aktuell'
    );
  } else if (!first && after > before && after < 6) {
    showToast(s, `Aufstieg: ${LEVELS[after]}!`);
  }
  return null;
}

/** Überträgt abgerufene Repo-Daten auf eine verknüpfte Stadt und schreibt die Chronik. */
function applyRemote(s: RealmState, p: Project, remote: RemoteRepo, now: number) {
  const r = p.repo!;
  const first = r.syncedAt == null;
  const wasArchived = r.archived === true;
  const before = level(p);
  const merged = mergeMilestones(p.ms, remote.milestones, () => newId('m'));
  p.ms = merged.ms;
  p.repo = {
    ...r,
    syncedAt: now,
    pushedAt: remote.pushedAt,
    archived: remote.archived || undefined,
    openIssues: remote.openIssues || undefined,
  };
  const latest = Math.max(
    remote.pushedAt ?? 0,
    ...merged.reached.map((m) => m.doneAt ?? 0),
    first ? 0 : merged.added ? now : 0
  );
  if (latest > p.last) p.last = Math.min(latest, now);

  const label = repoLabel(r);
  if (first) {
    const n = remote.milestones.length;
    log(
      s,
      `${p.name} ist mit ${label} (${KIND_NAME[r.kind]}) verbunden: ${n} ${n === 1 ? 'Meilenstein' : 'Meilensteine'} übernommen`,
      p
    );
  } else {
    for (const m of merged.reached) log(s, `${p.name}: „${m.t}“ erreicht`, p);
  }
  const after = level(p);
  if (!first && after > before && after < 6) {
    log(s, `${p.name} steigt auf: jetzt ${LEVELS[after]} (${progress(p)} %)`, p);
  }
  if (remote.archived && !wasArchived && p.status !== 'fertig') {
    p.status = 'fertig';
    log(s, `${p.name} ist vollendet – ${label} wurde archiviert. Ein Weltwunder!`, p);
  }
  return { merged, first, before, after };
}

/** Gleicht beim Öffnen alle verknüpften Städte ab, die länger nicht abgeglichen wurden. */
export async function syncAll(s: RealmState, fetchFn?: Fetch, now = Date.now()) {
  const due = s.projects.filter(
    (p) => p.repo && (p.repo.syncedAt == null || now - p.repo.syncedAt > AUTO_SYNC_AFTER)
  );
  let error: string | null = null;
  let limited = false;
  // Nacheinander: Ist das GitHub-Limit erreicht, bleiben die übrigen GitHub-Repos unberührt.
  for (const p of due) {
    if (limited && p.repo?.kind === 'github') continue;
    const e = await syncProject(s, p.id, { fetchFn });
    if (e && !error) error = e;
    if (e?.startsWith('GitHub-Limit')) limited = true;
  }
  if (error) showToast(s, error);
}

export type RepoCheck =
  { ok: true; where: RepoImport['where']; remote: RemoteRepo } | { ok: false; error: string };

/** Liest ein Repo für die Vorschau beim Gründen, ohne etwas am Reich zu ändern. */
export async function checkRepo(input: string, fetchFn?: Fetch): Promise<RepoCheck> {
  const where = parseRepoUrl(input);
  if (!where)
    return { ok: false, error: 'Das ist keine Repo-Adresse. Beispiel: github.com/besitzer/repo' };
  try {
    return { ok: true, where, remote: await fetchRepo(where, fetchFn) };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof RepoError ? e.message : `${repoLabel(where)} ließ sich nicht lesen.`,
    };
  }
}
