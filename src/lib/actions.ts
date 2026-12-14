/** Änderungen am Reich. Jede Aktion verändert den Zustand, schreibt die Chronik und speichert. */
import type { CategoryKey, Milestone, Project, Realm, RepoLink, Status, View } from './types';
import { LEVELS, STAT, level, progress } from './game';
import { placeCity } from './hex';
import {
  KIND_NAME,
  RepoError,
  createRemoteMilestone,
  fetchRepo,
  parseRepoUrl,
  repoLabel,
  serverName,
  setRemoteDone,
  tokenOwner,
} from './repo';
import type { RemoteRepo, Server } from './repo';
import {
  TokenError,
  forgetPassword,
  isLocked,
  lockTokens,
  removeToken,
  saveToken,
  tokenFor,
  tokenStatus,
  unlock,
} from './tokens';
import type { TokenStatus } from './tokens';
import { CloudError, loadSyncConfig, saveSyncConfig, syncOnce } from './cloud';
import type { SyncConfig } from './cloud';
import {
  CHRONICLE_LIMIT,
  canonical,
  describeSummary,
  mergeRealm,
  mergeSummary,
  tombstone,
  touch,
} from './merge';
import { REALM_RENAMED, adoptRealmMeta, realmMeta } from './realms';
import { SEA_MAX, loadRealm, newId, parseRealm, saveRealm } from './storage';
import { fromRemote, mergeMilestones, repoFirst, unlinkMilestones } from './sync';
import type { SeaCity } from './world';
import { cityHref, seaCity } from './world';
import { NEEDS_MAX, isDone, neededBy, wouldCycle } from './roads';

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
  /** Link in der Meldung, z. B. ins Reich, in das eine Stadt umgesiedelt wurde. */
  toastLink?: { href: string; label: string } | null;
  /** Inhalt einer gewählten Importdatei, bis der Import bestätigt ist. */
  pendingImport: string | null;
  /** Städte, deren Repo gerade abgeglichen wird. */
  syncing: string[];
  /** Meilensteine, die gerade im Repo geändert oder angelegt werden (IDs, bzw. Stadt-ID beim Anlegen). */
  writing?: string[];
  /** Hinterlegte Tokens: Server → Konto, Passwort, gesperrt. Die Tokens selbst stehen nicht im Zustand. */
  tokens?: TokenStatus;
  /** Gelöschte IDs mit Zeitpunkt, für den Abgleich zwischen Geräten. */
  deleted: Record<string, number>;
  /** Abgleich über den eigenen Abgleich-Dienst. */
  cloud: CloudState;
  /** Karte zeigt nur aktive Städte (Umschalter bei Kanzlerin Vera). Wird nicht gespeichert. */
  onlyActive?: boolean;
  /** Städte der übrigen Reiche, für die Seewege von hier aus. Wird nicht gespeichert. */
  sea?: SeaCity[];
}

export interface CloudState {
  /** Mit einem Abgleich-Dienst verbunden. */
  on: boolean;
  busy: boolean;
  /** Zeitpunkt des letzten gelungenen Abgleichs, 0 wenn noch keiner. */
  last: number;
  /** Fehler beim letzten Versuch, leer wenn er gelang. */
  error: string;
}

export const cloudIdle = (): CloudState => ({ on: false, busy: false, last: 0, error: '' });

/** Der speicherbare Teil des Zustands, als einfache Daten ohne Store-Proxys. */
export function realmOf(s: RealmState): Realm {
  return JSON.parse(
    JSON.stringify({
      version: 1,
      projects: s.projects,
      chronicle: s.chronicle.slice(0, CHRONICLE_LIMIT),
      deleted: s.deleted,
      meta: realmMeta(),
    })
  );
}

/**
 * Übernimmt den Namen des Reichs aus einem zusammengeführten Stand, wenn er neuer ist, und sagt
 * der Oberfläche Bescheid (Knopf, Tab-Titel). Liefert den neuen Namen oder null.
 */
function adoptName(merged: Realm): string | null {
  if (!adoptRealmMeta(merged.meta)) return null;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(REALM_RENAMED));
  return merged.meta!.name;
}

const renamedText = (name: string | null) => (name ? `Reich heißt jetzt „${name}“` : '');

export function showToast(s: RealmState, msg: string, link?: { href: string; label: string }) {
  s.toast = msg;
  s.toastLink = link ?? null;
  const seq = ++s.toastSeq;
  // Lange Meldungen bleiben länger stehen, damit man sie lesen kann.
  setTimeout(
    () => {
      if (s.toastSeq === seq) s.toast = '';
    },
    // Mit Link etwas länger, damit man ihn treffen kann.
    Math.max(link ? 6000 : 2600, msg.length * 60)
  );
}

export function commit(s: RealmState) {
  const ok = saveRealm(realmOf(s));
  if (!ok && s.storageOk) {
    s.storageOk = false;
    showToast(s, 'Speichern im Browser ist blockiert. Exportiere deine Daten als Datei.');
  }
  // Eigene Änderungen gehen kurz danach an den Abgleich-Dienst, gesammelt statt einzeln.
  if (!applyingCloud) scheduleCloudSync(s);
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
  touch(p, ['status'], p.last);
  if (status === 'fertig') {
    log(s, `${p.name} ist vollendet – ein Weltwunder!`, p);
    const users = neededBy(p, s.projects);
    if (users.length) {
      const names = users.map((u) => u.name).join(', ');
      log(s, `Straßen von ${p.name} nach ${names} sind gepflastert`, p);
    }
  } else if (status === 'aktiv' && before === 'idee')
    log(s, `${p.name} wurde aus dem Nebel gegründet`, p);
  else log(s, `${p.name}: ${STAT[before]} → ${STAT[status]}`, p);
  commit(s);
  if (status === 'fertig') showToast(s, 'Weltwunder vollendet!');
}

export function toggleMilestone(s: RealmState, id: string, msId: string, done: boolean) {
  const p = find(s, id);
  const target = p?.ms.find((m) => m.id === msId);
  if (!p || !target) return;
  // Verknüpfte Meilensteine werden im Repo gepflegt, ändern geht nur mit Token.
  if (target.remote != null) return p.repo ? toggleRemote(s, id, msId, done) : undefined;
  const before = level(p);
  p.ms = p.ms.map((m) =>
    m.id === msId ? { ...m, done, doneAt: done ? Date.now() : null, at: Date.now() } : { ...m }
  );
  p.last = Date.now();
  celebrate(s, p, before, msId, done);
  commit(s);
}

/** Chronik und Meldung nach dem Abhaken: Aufstieg oder erreichter Meilenstein. */
function celebrate(s: RealmState, p: Project, before: number, msId: string, done: boolean) {
  const after = level(p);
  const m = p.ms.find((x) => x.id === msId);
  if (after > before && after < 6) {
    log(s, `${p.name} steigt auf: jetzt ${LEVELS[after]} (${progress(p)} %)`, p);
    showToast(s, `Aufstieg: ${LEVELS[after]}!`);
  } else if (done && m) {
    log(s, `${p.name}: „${m.t}“ erreicht`, p);
    showToast(s, 'Meilenstein erreicht');
  }
}

const isWriting = (s: RealmState, key: string) => (s.writing ?? []).includes(key);
const startWriting = (s: RealmState, key: string) => (s.writing = [...(s.writing ?? []), key]);
const stopWriting = (s: RealmState, key: string) =>
  (s.writing = (s.writing ?? []).filter((x) => x !== key));

/** Ob für den Server dieses Repos ein Token da ist, also im Repo geändert werden kann. */
export const canWrite = (s: RealmState, r?: Pick<RepoLink, 'origin'>) =>
  !!r && s.tokens?.logins[r.origin] != null && !!tokenFor(r.origin);

/** Schließt einen verknüpften Meilenstein im Repo oder öffnet ihn wieder, dann auch hier. */
async function toggleRemote(
  s: RealmState,
  id: string,
  msId: string,
  done: boolean,
  fetchFn?: Fetch
) {
  const start = find(s, id);
  const target = start?.ms.find((m) => m.id === msId);
  if (!start?.repo || target?.remote == null || isWriting(s, msId)) return;
  const token = tokenFor(start.repo.origin);
  if (!token) {
    showToast(s, `Ändern im Repo geht nur mit Token für ${serverName(start.repo)}.`);
    return;
  }
  const where = { ...start.repo };
  startWriting(s, msId);
  let res;
  try {
    res = await setRemoteDone(where, target.remote, done, token, fetchFn);
  } catch (e) {
    showToast(
      s,
      e instanceof RepoError ? e.message : `${repoLabel(where)} ließ sich nicht ändern.`
    );
    return;
  } finally {
    stopWriting(s, msId);
  }
  // Während der Anfrage kann sich die Stadt geändert haben.
  const p = find(s, id);
  if (!p || !p.ms.some((m) => m.id === msId)) return;
  const before = level(p);
  const now = Date.now();
  p.ms = p.ms.map((m) =>
    m.id === msId
      ? { ...fromRemote(res, m.id), doneAt: res.done ? (res.doneAt ?? now) : null, at: now }
      : { ...m }
  );
  p.last = now;
  celebrate(s, p, before, msId, res.done);
  commit(s);
  if (!res.done) showToast(s, `Im Repo wieder geöffnet`);
}

export function addMilestone(s: RealmState, id: string, text: string) {
  const p = find(s, id);
  const t = text.trim();
  if (!p || !t) return;
  p.last = Date.now();
  p.ms = [...p.ms, { id: newId('m'), t, done: false, at: p.last }];
  touch(p, ['ms'], p.last);
  commit(s);
}

/** Legt einen Meilenstein im verknüpften Repo an und übernimmt ihn verknüpft in die Stadt. */
export async function addRepoMilestone(s: RealmState, id: string, text: string, fetchFn?: Fetch) {
  const start = find(s, id);
  const t = text.trim();
  if (!start?.repo || !t || isWriting(s, id)) return;
  const token = tokenFor(start.repo.origin);
  if (!token) {
    showToast(s, `Anlegen im Repo geht nur mit Token für ${serverName(start.repo)}.`);
    return;
  }
  const where = { ...start.repo };
  startWriting(s, id);
  let res;
  try {
    res = await createRemoteMilestone(where, t.slice(0, 120), token, fetchFn);
  } catch (e) {
    showToast(
      s,
      e instanceof RepoError ? e.message : `${repoLabel(where)} ließ sich nicht ändern.`
    );
    return;
  } finally {
    stopWriting(s, id);
  }
  const p = find(s, id);
  const r = p?.repo;
  if (!p || !r || r.origin !== where.origin || r.owner !== where.owner || r.name !== where.name) {
    return;
  }
  // Ein Abgleich während der Anfrage kann ihn schon geholt haben.
  if (p.ms.some((m) => m.remote === res.remote)) return;
  p.last = Date.now();
  p.ms = [...p.ms, { ...fromRemote(res, newId('m')), at: p.last }];
  touch(p, ['ms'], p.last);
  commit(s);
  showToast(s, `Im Repo angelegt`);
}

export function removeMilestone(s: RealmState, id: string, msId: string) {
  const p = find(s, id);
  if (!p || p.ms.some((m) => m.id === msId && m.remote != null)) return;
  p.ms = p.ms.filter((m) => m.id !== msId);
  tombstone(s.deleted, [msId]);
  touch(p, ['ms']);
  commit(s);
}

export function setManualProgress(s: RealmState, id: string, value: number) {
  const p = find(s, id);
  if (!p) return;
  const before = level(p);
  p.progress = value;
  p.last = Date.now();
  touch(p, ['progress'], p.last);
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
  touch(p, Object.keys(patch) as (keyof typeof patch)[]);
  commit(s);
}

export function deleteProject(s: RealmState, id: string) {
  const p = find(s, id);
  if (!p) return;
  s.projects = s.projects.filter((x) => x.id !== id);
  tombstone(s.deleted, [id]);
  log(s, `${p.name} wurde aufgegeben`, p);
  commit(s);
  setView(s, 'rat');
  showToast(s, 'Stadt aufgegeben');
}

/** Ziel beim Umsiedeln: ein anderes Reich in diesem Browser. */
export interface MoveTarget {
  id: string;
  name: string;
  href: string;
}

/**
 * Siedelt eine Stadt in ein anderes Reich dieses Browsers um, mit allem, was dazugehört.
 * Im Ziel bekommt sie einen freien Platz und neue Kennungen: Im alten Reich gilt die alte
 * Kennung als gelöscht, und dieser Vermerk soll sie nicht treffen, falls sie zurückkommt.
 * Erst wenn das Ziel gespeichert ist, verschwindet die Stadt hier.
 */
export function moveProject(s: RealmState, id: string, to: MoveTarget, fromName: string) {
  const p = find(s, id);
  if (!p) return false;
  const now = Date.now();
  const dest: Realm = loadRealm(to.id) ?? { version: 1, projects: [], chronicle: [] };
  const copy: Project = JSON.parse(JSON.stringify(p));
  copy.id = newId('p');
  copy.ms = copy.ms.map((m, i) => ({ ...m, id: newId('m') + i }));
  delete copy.example;
  // Straßen gibt es nur innerhalb eines Reichs.
  delete copy.needs;
  const pos = placeCity(
    copy.cat,
    dest.projects.filter((x) => x.q != null).map((x) => ({ q: x.q!, r: x.r! }))
  );
  copy.q = pos.q;
  copy.r = pos.r;
  touch(copy, ['name', 'cat', 'status', 'note', 'progress', 'pos', 'repo', 'ms', 'sea'], now);
  dest.projects = [...dest.projects, copy];
  dest.chronicle = [
    { id: newId('c'), ts: now, text: `${p.name} aus ${fromName} übernommen`, cat: p.cat },
    ...dest.chronicle,
  ].slice(0, CHRONICLE_LIMIT);
  if (!saveRealm(dest, to.id)) {
    showToast(s, 'Umsiedeln fehlgeschlagen: Speichern im Browser ist blockiert.');
    return false;
  }
  s.projects = s.projects.filter((x) => x.id !== id);
  tombstone(s.deleted, [id], now);
  log(s, `${p.name} nach ${to.name} umgesiedelt`, p);
  commit(s);
  setView(s, 'rat');
  showToast(s, `${p.name} lebt jetzt in ${to.name}.`, { href: to.href, label: `Zu ${to.name}` });
  return true;
}

/**
 * Seeweg-Thema einer Stadt setzen: undefined = automatisch über den Namen, '' = keine Seewege,
 * sonst ein eigenes Thema.
 */
/** Straße anlegen: `id` braucht `needId`. Kein Kreis, nicht sich selbst, nicht doppelt. */
export function addNeed(s: RealmState, id: string, needId: string) {
  const p = find(s, id);
  const need = find(s, needId);
  if (!p || !need || (p.needs ?? []).includes(needId)) return;
  if (wouldCycle(s.projects, id, needId)) {
    showToast(s, `${need.name} braucht schon ${p.name}. Ein Kreis geht nicht.`);
    return;
  }
  if ((p.needs ?? []).length >= NEEDS_MAX) {
    showToast(s, `Höchstens ${NEEDS_MAX} Straßen pro Stadt.`);
    return;
  }
  p.needs = [...(p.needs ?? []), needId];
  touch(p, ['needs']);
  log(s, `Straße von ${need.name} nach ${p.name}: ${p.name} braucht ${need.name}`, p);
  commit(s);
  showToast(s, isDone(need) ? 'Straße gebaut' : `Straße im Bau, bis ${need.name} fertig ist`);
}

/** Straße abreißen: `id` braucht `needId` nicht mehr. Auch Verweise auf verschwundene Städte. */
export function removeNeed(s: RealmState, id: string, needId: string) {
  const p = find(s, id);
  if (!p || !(p.needs ?? []).includes(needId)) return;
  const rest = p.needs!.filter((x) => x !== needId);
  p.needs = rest.length ? rest : undefined;
  touch(p, ['needs']);
  const need = find(s, needId);
  if (need) log(s, `Straße von ${need.name} nach ${p.name} abgerissen`, p);
  commit(s);
}

export function setSeaTopic(s: RealmState, id: string, topic: string | undefined) {
  const p = find(s, id);
  if (!p) return;
  const v = topic == null ? undefined : topic.trim().slice(0, SEA_MAX);
  if ((p.sea ?? null) === (v ?? null)) return;
  if (v == null) delete p.sea;
  else p.sea = v;
  touch(p, ['sea']);
  commit(s);
}

/** Ziel beim Gründen über einen Seeweg: ein anderes Reich in diesem Browser. */
export interface FoundTarget {
  id: string;
  slug: string;
  name: string;
}

/**
 * Gründet dieselbe Stadt in einem anderen Reich, damit ein Seeweg entsteht: Name, Provinz,
 * Repo und Thema kommen mit, eigene Meilensteine und Notizen nicht (die gehören hierher).
 * Gibt die neue Kennung zurück, oder null.
 */
export function foundElsewhere(s: RealmState, id: string, to: FoundTarget, fromName: string) {
  const p = find(s, id);
  if (!p) return null;
  const now = Date.now();
  const dest: Realm = loadRealm(to.id) ?? { version: 1, projects: [], chronicle: [] };
  const src: Project = JSON.parse(JSON.stringify(p));
  const pos = placeCity(
    src.cat,
    dest.projects.filter((x) => x.q != null).map((x) => ({ q: x.q!, r: x.r! }))
  );
  const city: Project = {
    id: newId('p'),
    name: src.name,
    cat: src.cat,
    status: src.status === 'fertig' ? 'aktiv' : src.status,
    // Meilensteine aus dem Repo gelten dort genauso, sie kommen beim nächsten Abgleich ohnehin.
    ms: src.repo
      ? src.ms.filter((m) => m.remote != null).map((m, i) => ({ ...m, id: newId('m') + i }))
      : [],
    note: '',
    created: now,
    last: now,
    q: pos.q,
    r: pos.r,
    ...(src.repo && { repo: src.repo }),
    ...(src.sea != null && { sea: src.sea }),
  };
  touch(city, ['name', 'cat', 'status', 'note', 'pos', 'repo', 'ms', 'sea'], now);
  dest.projects = [...dest.projects, city];
  dest.chronicle = [
    {
      id: newId('c'),
      ts: now,
      text: `${city.name} gegründet, Seeweg nach ${fromName}`,
      cat: city.cat,
    },
    ...dest.chronicle,
  ].slice(0, CHRONICLE_LIMIT);
  if (!saveRealm(dest, to.id)) {
    showToast(s, 'Gründen fehlgeschlagen: Speichern im Browser ist blockiert.');
    return null;
  }
  s.sea = [...(s.sea ?? []), seaCity(to, city)];
  log(s, `Seeweg nach ${to.name}: ${p.name} dort gegründet`, p);
  commit(s);
  showToast(s, `${p.name} gibt es jetzt auch in ${to.name}.`, {
    href: cityHref(to.slug, city.id),
    label: `Zu ${to.name}`,
  });
  return city.id;
}

/**
 * Ein anderer Tab hat dieses Reich gespeichert (z. B. eine Stadt hierher umgesiedelt): dessen
 * Stand übernehmen, statt ihn beim nächsten Speichern zu überschreiben.
 */
export function absorbStored(s: RealmState, raw: string, now = Date.now()) {
  let other: Realm;
  try {
    other = parseRealm(raw);
  } catch {
    return;
  }
  const before = realmOf(s);
  const merged = mergeRealm(before, other, now);
  adoptName(merged);
  if (canonical(merged) === canonical(realmOf(s))) return;
  s.projects = merged.projects;
  s.chronicle = merged.chronicle;
  s.deleted = merged.deleted ?? {};
  if (s.sel && !find(s, s.sel)) setView(s, 'rat');
  commit(s);
}

export function removeExamples(s: RealmState) {
  tombstone(s.deleted, [
    ...s.projects.filter((p) => p.example).map((p) => p.id),
    ...s.chronicle.filter((c) => c.example).map((c) => c.id),
  ]);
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
  tombstone(s.deleted, [...s.projects.map((p) => p.id), ...s.chronicle.map((c) => c.id)]);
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
  touch(p, ['repo']);
  commit(s);
  await syncProject(s, id, { fetchFn, manual: true });
}

/** Hebt die Verknüpfung auf. Die Meilensteine bleiben als eigene erhalten. */
export function unlinkRepo(s: RealmState, id: string) {
  const p = find(s, id);
  if (!p?.repo) return;
  const label = repoLabel(p.repo);
  const now = Date.now();
  p.repo = undefined;
  p.ms = unlinkMilestones(p.ms).map((m) => ({ ...m, at: now }));
  touch(p, ['repo', 'ms'], now);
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
  // Gesperrter Token: ohne ihn abzurufen endet bei privaten Repos mit „nicht gefunden“.
  if (isLocked(start.repo.origin)) {
    const msg = `Der Token für ${serverName(start.repo)} ist gesperrt. Entsperre ihn unter dem Repo.`;
    if (opts.manual) showToast(s, msg);
    return msg;
  }
  // Läuft gerade eine Änderung im Repo, könnte der Abruf noch den alten Stand liefern.
  if (start.ms.some((m) => isWriting(s, m.id)) || isWriting(s, id)) return null;
  const where = { ...start.repo };
  s.syncing = [...s.syncing, id];
  let remote: RemoteRepo;
  try {
    remote = await fetchRepo(where, opts.fetchFn, tokenFor(where.origin));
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

/** Setzt `at` bei Meilensteinen, die neu sind oder sich gegenüber vorher geändert haben. */
function stampChanged(before: Milestone[], after: Milestone[], now: number): Milestone[] {
  const old = new Map(before.map((m) => [m.id, m]));
  const strip = ({ at: _at, ...m }: Milestone) => JSON.stringify(m);
  return after.map((m) => {
    const o = old.get(m.id);
    if (o && strip(o) === strip(m)) return o.at == null ? m : { ...m, at: o.at };
    return { ...m, at: now };
  });
}

/** Überträgt abgerufene Repo-Daten auf eine verknüpfte Stadt und schreibt die Chronik. */
function applyRemote(s: RealmState, p: Project, remote: RemoteRepo, now: number) {
  const r = p.repo!;
  const first = r.syncedAt == null;
  const wasArchived = r.archived === true;
  const before = level(p);
  const merged = mergeMilestones(p.ms, remote.milestones, () => newId('m'));
  const kept = new Set(merged.ms.map((m) => m.id));
  // Im Repo gelöschte Meilensteine sollen auch auf anderen Geräten verschwinden.
  tombstone(
    s.deleted,
    p.ms.filter((m) => !kept.has(m.id)).map((m) => m.id),
    now
  );
  if (merged.added || merged.removed) touch(p, ['ms'], now);
  p.ms = stampChanged(p.ms, merged.ms, now);
  touch(p, ['repo'], now);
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
    touch(p, ['status'], now);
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
  let locked = false;
  // Nacheinander: Ist das GitHub-Limit erreicht, bleiben die übrigen GitHub-Repos unberührt.
  for (const p of due) {
    if (limited && p.repo?.kind === 'github') continue;
    // Gesperrter Token: nicht ohne versuchen, das endet bei privaten Repos mit „nicht gefunden“.
    if (p.repo && isLocked(p.repo.origin)) {
      locked = true;
      continue;
    }
    const e = await syncProject(s, p.id, { fetchFn });
    if (e && !error) error = e;
    if (e?.startsWith('GitHub-Limit')) limited = true;
  }
  if (error) showToast(s, error);
  else if (locked) {
    showToast(s, 'Repo-Tokens sind gesperrt. Zum Entsperren eine Stadt mit Repo öffnen.');
  }
}

export type RepoCheck =
  { ok: true; where: RepoImport['where']; remote: RemoteRepo } | { ok: false; error: string };

/** Liest ein Repo für die Vorschau beim Gründen, ohne etwas am Reich zu ändern. */
export async function checkRepo(input: string, fetchFn?: Fetch): Promise<RepoCheck> {
  const where = parseRepoUrl(input);
  if (!where)
    return { ok: false, error: 'Das ist keine Repo-Adresse. Beispiel: github.com/besitzer/repo' };
  try {
    return { ok: true, where, remote: await fetchRepo(where, fetchFn, tokenFor(where.origin)) };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof RepoError ? e.message : `${repoLabel(where)} ließ sich nicht lesen.`,
    };
  }
}

/** Antwort von `setRepoToken`, wenn erst ein Passwort festgelegt oder eingegeben werden muss. */
export const NEED_PASSWORD = 'NEED_PASSWORD';

const tokenMessage = (e: unknown, fallback: string) =>
  e instanceof TokenError || e instanceof RepoError ? e.message : fallback;

/** Gleicht die Städte an einem Server neu ab, etwa nachdem ein Token dazukam. */
async function resyncServer(s: RealmState, origins: string[], fetchFn?: Fetch) {
  for (const p of s.projects) {
    if (p.repo && origins.includes(p.repo.origin)) await syncProject(s, p.id, { fetchFn });
  }
}

/**
 * Prüft einen Token beim Server und hinterlegt ihn auf diesem Gerät: in der Desktop-App im
 * Schlüsselbund, sonst mit dem Passwort verschlüsselt. Ohne Passwort, wenn eins nötig ist, kommt
 * `NEED_PASSWORD` zurück; sonst eine Fehlermeldung oder null. Danach gleicht die App die Städte an
 * diesem Server ab (private Repos).
 */
export async function setRepoToken(
  s: RealmState,
  server: Server,
  token: string,
  password?: string,
  fetchFn?: Fetch
): Promise<string | null> {
  const t = token.trim();
  if (!t) return 'Bitte einen Token eingeben.';
  let login: string;
  try {
    login = await tokenOwner(server, t, fetchFn);
  } catch (e) {
    return tokenMessage(e, `${serverName(server)} ist nicht erreichbar.`);
  }
  let where: 'keychain' | 'encrypted';
  try {
    where = await saveToken(server.origin, t, login, password || undefined);
  } catch (e) {
    if (e instanceof TokenError && e.message === NEED_PASSWORD) return NEED_PASSWORD;
    return tokenMessage(e, 'Der Token ließ sich nicht speichern.');
  }
  const before = s.tokens?.locked;
  s.tokens = tokenStatus();
  showToast(
    s,
    `Token für ${serverName(server)} hinterlegt (${login})` +
      (where === 'keychain' ? ', im Schlüsselbund' : ', verschlüsselt')
  );
  // Mit dem Passwort kamen vielleicht auch andere Tokens frei.
  const origins = before && !s.tokens.locked ? Object.keys(s.tokens.logins) : [server.origin];
  await resyncServer(s, origins, fetchFn);
  return null;
}

/**
 * Entsperrt die Tokens mit dem Passwort. Liefert eine Fehlermeldung oder null.
 */
export async function unlockRepoTokens(
  s: RealmState,
  password: string,
  fetchFn?: Fetch
): Promise<string | null> {
  try {
    s.tokens = await unlock(password);
  } catch (e) {
    return tokenMessage(e, 'Entsperren fehlgeschlagen.');
  }
  showToast(s, 'Tokens entsperrt');
  await resyncServer(s, Object.keys(s.tokens.logins), fetchFn);
  return null;
}

/** Sperrt die Tokens wieder, bis das Passwort erneut eingegeben wird. */
export function lockRepoTokens(s: RealmState) {
  s.tokens = lockTokens();
  showToast(s, 'Tokens gesperrt');
}

/** Passwort vergessen: verschlüsselte Tokens löschen, danach neu hinterlegen. */
export function forgetTokenPassword(s: RealmState) {
  s.tokens = forgetPassword();
  showToast(s, 'Verschlüsselte Tokens gelöscht. Hinterlege sie neu, mit neuem Passwort.');
}

/** Vergisst den Token für einen Server. Verknüpfte Städte sind danach wieder nur lesbar. */
export async function forgetRepoToken(s: RealmState, server: Server) {
  await removeToken(server.origin);
  s.tokens = tokenStatus();
  showToast(s, `Token für ${serverName(server)} entfernt`);
}

/**
 * Führt ein Reich von einem anderen Gerät oder aus einer Datei mit dem eigenen zusammen.
 * Liefert eine kurze Beschreibung, was sich geändert hat.
 */
export function mergeInto(s: RealmState, other: Realm, now = Date.now()): string {
  const before = realmOf(s);
  const merged = mergeRealm(before, other, now);
  const renamed = adoptName(merged);
  s.projects = merged.projects;
  s.chronicle = merged.chronicle;
  s.deleted = merged.deleted ?? {};
  s.pendingImport = null;
  if (s.sel && !find(s, s.sel)) setView(s, 'rat');
  commit(s);
  const text = describeSummary(mergeSummary(before, merged));
  return renamed ? `${text}. ${renamedText(renamed)}` : text;
}

/** Wartezeit nach einer Änderung, bis sie an den Abgleich-Dienst geht. */
export const CLOUD_DELAY = 4000;

let cloudTimer: ReturnType<typeof setTimeout> | undefined;
/** Während ein Stand vom Dienst übernommen wird: kein neuer Abgleich deswegen. */
let applyingCloud = false;

export function scheduleCloudSync(s: RealmState, delay = CLOUD_DELAY) {
  if (!s.cloud?.on) return;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => {
    cloudTimer = undefined;
    void cloudSync(s);
  }, delay);
}

interface CloudOpts {
  /** Vom Nutzer angestoßen: Ergebnis und Fehler als Meldung zeigen. */
  manual?: boolean;
  /** Zugangscode, nur beim Anlegen eines neuen Reichs auf dem Dienst. */
  code?: string;
  fetchFn?: Fetch;
  now?: () => number;
}

/**
 * Gleicht mit dem Abgleich-Dienst ab. Änderungen, die während des Abgleichs auf diesem Gerät
 * entstehen, gehen nicht verloren: Sie werden mit dem Ergebnis zusammengeführt und gleich danach
 * noch einmal abgeglichen. Liefert, ob der Abgleich gelang.
 */
export async function cloudSync(s: RealmState, opts: CloudOpts = {}): Promise<boolean> {
  const cfg = loadSyncConfig();
  if (!cfg) {
    s.cloud = cloudIdle();
    return false;
  }
  if (s.cloud.busy) {
    scheduleCloudSync(s);
    return false;
  }
  clearTimeout(cloudTimer);
  const now = opts.now ?? Date.now;
  s.cloud = { ...s.cloud, on: true, busy: true };
  const before = realmOf(s);
  try {
    const { realm, readOnly } = await syncOnce(cfg, before, {
      fetchFn: opts.fetchFn,
      now,
      code: opts.code,
    });
    const current = realmOf(s);
    const changedMeanwhile = canonical(current) !== canonical(before);
    const next = changedMeanwhile ? mergeRealm(current, realm, now()) : realm;
    const summary = mergeSummary(current, next);
    const renamed = adoptName(next);
    if (canonical(next) !== canonical(realmOf(s))) {
      applyingCloud = true;
      try {
        s.projects = next.projects;
        s.chronicle = next.chronicle;
        s.deleted = next.deleted ?? {};
        if (s.sel && !find(s, s.sel)) setView(s, 'rat');
        commit(s);
      } finally {
        applyingCloud = false;
      }
    }
    // Nur noch lesen: Neues ist übernommen, eigene Änderungen bleiben auf diesem Gerät.
    s.cloud = { on: true, busy: false, last: now(), error: readOnly ?? '' };
    if (changedMeanwhile && !readOnly) scheduleCloudSync(s);
    const changes = summary.added || summary.changed || summary.removed;
    // Nur den Namen geändert: nicht „nichts Neues“ davor schreiben.
    const text = [changes || !renamed ? describeSummary(summary) : '', renamedText(renamed)]
      .filter(Boolean)
      .join('. ');
    if (opts.manual) showToast(s, readOnly ?? `Abgeglichen: ${text}`);
    else if (changes || renamed) showToast(s, `Von deinen anderen Geräten: ${text}`);
    return true;
  } catch (e) {
    const msg =
      e instanceof CloudError
        ? e.message
        : 'Abgleich fehlgeschlagen. Später noch einmal versuchen.';
    if (!(e instanceof CloudError)) console.error(e);
    s.cloud = { ...s.cloud, busy: false, error: msg };
    if (opts.manual) showToast(s, msg);
    return false;
  }
}

/**
 * Verbindet dieses Gerät mit einem Abgleich-Dienst und gleicht gleich ab. Klappt das nicht,
 * bleibt das Gerät getrennt und `s.cloud.error` sagt, warum.
 */
export async function cloudConnect(
  s: RealmState,
  cfg: SyncConfig,
  opts: Omit<CloudOpts, 'manual'> = {}
): Promise<boolean> {
  saveSyncConfig(cfg);
  s.cloud = { ...cloudIdle(), on: true };
  const ok = await cloudSync(s, { ...opts, manual: true });
  if (!ok) {
    saveSyncConfig(null);
    s.cloud = { ...cloudIdle(), error: s.cloud.error };
  }
  return ok;
}

/** Trennt dieses Gerät vom Abgleich-Dienst. Der Stand dort und auf den anderen Geräten bleibt. */
export function cloudDisconnect(s: RealmState) {
  clearTimeout(cloudTimer);
  cloudTimer = undefined;
  saveSyncConfig(null);
  s.cloud = cloudIdle();
}
