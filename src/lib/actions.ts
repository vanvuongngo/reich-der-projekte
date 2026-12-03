/** Änderungen am Reich. Jede Aktion verändert den Zustand, schreibt die Chronik und speichert. */
import type { CategoryKey, Project, Status, View } from './types';
import { LEVELS, STAT, level, progress } from './game';
import { placeCity } from './hex';
import { newId, saveRealm } from './storage';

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

export function createProject(
  s: RealmState,
  input: { name: string; cat: CategoryKey; status: Status; milestones: string }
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
  s.projects = [...s.projects, p];
  log(
    s,
    p.status === 'idee' ? `Späher melden eine neue Idee: ${name}` : `${name} wurde gegründet`,
    p
  );
  commit(s);
  showToast(s, p.status === 'idee' ? 'Idee im Nebel markiert' : 'Stadt gegründet');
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
  if (!p) return;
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
  if (!p) return;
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
