/**
 * Liest Repos auf GitHub oder Gitea: Meilensteine und ein paar Eckdaten. Ohne Token nur
 * öffentliche Repos und nur lesend. Mit Token auch private Repos, und Meilensteine lassen sich
 * schließen, wieder öffnen und anlegen.
 */
import type { RepoKind, RepoLink } from './types';

/** Ein Meilenstein, wie er im Repo steht, schon auf unsere Felder gebracht. */
export interface RemoteMilestone {
  remote: number;
  t: string;
  done: boolean;
  doneAt: number | null;
  due?: number;
  openIssues: number;
}

export interface RemoteRepo {
  pushedAt?: number;
  archived: boolean;
  openIssues: number;
  milestones: RemoteMilestone[];
}

export class RepoError extends Error {}

const NAME = /^[\w.-]+$/;

/**
 * Erkennt Repo-Adressen wie `https://github.com/owner/repo`, `github.com/owner/repo`,
 * `owner/repo` (GitHub) oder `http://gitea.lan:3000/owner/repo.git` (Gitea). Alles nach
 * Besitzer und Name (etwa `/tree/main`) wird ignoriert. Liefert null, wenn nichts passt.
 */
export function parseRepoUrl(
  input: string
): Pick<RepoLink, 'kind' | 'origin' | 'owner' | 'name'> | null {
  let s = input.trim();
  if (!s) return null;
  // Nur "owner/repo" heißt GitHub. Ein Punkt oder Doppelpunkt im ersten Teil wäre ein Hostname.
  if (/^[\w-]+\/[\w.-]+\/?$/.test(s)) s = `https://github.com/${s}`;
  else if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  const [owner, rawName] = url.pathname.split('/').filter(Boolean);
  const name = rawName?.replace(/\.git$/i, '');
  if (!owner || !name || !NAME.test(owner) || !NAME.test(name)) return null;
  const host = url.hostname.toLowerCase();
  const github = host === 'github.com' || host === 'www.github.com';
  return {
    kind: github ? 'github' : 'gitea',
    origin: github ? 'https://github.com' : url.origin,
    owner,
    name,
  };
}

type Where = Pick<RepoLink, 'kind' | 'origin' | 'owner' | 'name'>;

export const repoLabel = (r: Where) => `${r.owner}/${r.name}`;
export const repoWebUrl = (r: Where) => `${r.origin}/${r.owner}/${r.name}`;
/** Übersicht der Meilensteine im Repo (dort lassen sie sich auch löschen). */
export const milestonesWebUrl = (r: Where) => `${repoWebUrl(r)}/milestones`;
/** Ein Meilenstein im Repo. GitHub zählt mit `number`, Gitea mit `id`, beide unter /milestone/. */
export const milestoneWebUrl = (r: Where, remote: number) => `${repoWebUrl(r)}/milestone/${remote}`;
export const KIND_NAME: Record<RepoKind, string> = { github: 'GitHub', gitea: 'Gitea' };

function apiBase(r: Where) {
  const path = `${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}`;
  return r.kind === 'github'
    ? `https://api.github.com/repos/${path}`
    : `${r.origin}/api/v1/repos/${path}`;
}

const date = (v: unknown) => {
  if (typeof v !== 'string' || !v) return undefined;
  const t = Date.parse(v);
  return Number.isFinite(t) && t > 0 ? t : undefined;
};
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

type Json = Record<string, unknown>;
type Fetch = typeof fetch;

/** Wo der Server liegt (für Meldungen), ohne Repo. */
export type Server = Pick<RepoLink, 'kind' | 'origin'>;

const hostName = (r: Server) => (r.kind === 'github' ? 'GitHub' : new URL(r.origin).host);

/** Anmeldung per Token: GitHub nimmt `Bearer`, Gitea `token`. */
const authHeader = (r: Server, token: string) =>
  r.kind === 'github' ? `Bearer ${token}` : `token ${token}`;

/** Basis der API eines Servers (ohne Repo). */
const apiRoot = (r: Server) =>
  r.kind === 'github' ? 'https://api.github.com' : `${r.origin}/api/v1`;

interface Call {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  token?: string;
}

async function call(
  url: string,
  r: Server & Partial<Where>,
  fetchFn: Fetch,
  { method = 'GET', body, token }: Call = {}
): Promise<unknown> {
  const host = hostName(r);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = authHeader(r, token);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    // GitHub erlaubt 60 s Browser-Cache. Ohne no-cache sähe ein Abgleich direkt nach einer
    // Änderung im Repo noch den alten Stand. So fragt der Browser jedes Mal nach (mit ETag).
    res = await fetchFn(url, {
      method,
      headers,
      cache: 'no-cache',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new RepoError(
      r.kind === 'gitea'
        ? `Keine Verbindung zu ${host}. Ist der Server erreichbar und CORS freigeschaltet?`
        : `Keine Verbindung zu ${host}.`
    );
  }
  if (res.ok) return res.json();
  const what = r.owner && r.name ? repoLabel(r as Where) : host;
  if (res.status === 401) {
    throw new RepoError(
      token
        ? `Der Token für ${host} gilt nicht (mehr). Bitte einen neuen hinterlegen.`
        : `${host} verlangt eine Anmeldung. Hinterlege einen Token.`
    );
  }
  if (res.status === 404) {
    throw new RepoError(
      token
        ? `${what} nicht gefunden, oder der Token hat keinen Zugriff darauf.`
        : `${what} nicht gefunden. Ist das Repo privat? Dann hilft ein Token.`
    );
  }
  if (
    r.kind === 'github' &&
    (res.status === 403 || res.status === 429) &&
    res.headers.get('x-ratelimit-remaining') === '0'
  ) {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const at =
      reset > 0
        ? ` Wieder möglich ab ${new Date(reset).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr.`
        : '';
    throw new RepoError(
      token
        ? `GitHub-Limit erreicht.${at}`
        : `GitHub-Limit erreicht (60 Abrufe pro Stunde ohne Anmeldung, mit Token 5000).${at}`
    );
  }
  if (res.status === 403) {
    throw new RepoError(
      token
        ? `Der Token darf das bei ${what} nicht. Er braucht Schreibrechte für Issues und Meilensteine.`
        : `${host} lehnt den Zugriff ab.`
    );
  }
  throw new RepoError(`${host} antwortet mit Fehler ${res.status}.`);
}

/** Höchstens so viele Seiten Meilensteine abrufen, damit das Abruflimit nicht verpufft. */
const MAX_PAGES = 5;

function toMilestone(m: Json): RemoteMilestone | null {
  const remote = m.number ?? m.id;
  const t = typeof m.title === 'string' ? m.title.trim().slice(0, 120) : '';
  if (typeof remote !== 'number' || !Number.isInteger(remote) || remote <= 0 || !t) return null;
  const done = m.state === 'closed';
  return {
    remote,
    t,
    done,
    doneAt: done ? (date(m.closed_at) ?? date(m.updated_at) ?? null) : null,
    due: date(m.due_on),
    openIssues: count(m.open_issues),
  };
}

/** Sortiert wie eine Roadmap: zuerst nach Fälligkeit, ohne Fälligkeit ans Ende, sonst nach Kennung. */
export function roadmapOrder(a: RemoteMilestone, b: RemoteMilestone) {
  const da = a.due ?? Infinity;
  const db = b.due ?? Infinity;
  return da === db ? a.remote - b.remote : da - db;
}

/** Holt Eckdaten und alle Meilensteine (offen und geschlossen) eines Repos. */
export async function fetchRepo(
  r: Where,
  fetchFn: Fetch = fetch,
  token?: string
): Promise<RemoteRepo> {
  const base = apiBase(r);
  const info = (await call(base, r, fetchFn, { token })) as Json;
  const size = r.kind === 'github' ? 100 : 50;
  const sizeParam = r.kind === 'github' ? 'per_page' : 'limit';
  const milestones: RemoteMilestone[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await call(
      `${base}/milestones?state=all&${sizeParam}=${size}&page=${page}`,
      r,
      fetchFn,
      { token }
    );
    if (!Array.isArray(list)) break;
    for (const m of list) {
      if (typeof m === 'object' && m !== null) {
        const ms = toMilestone(m as Json);
        if (ms) milestones.push(ms);
      }
    }
    if (list.length < size) break;
  }
  milestones.sort(roadmapOrder);
  return {
    pushedAt: date(r.kind === 'github' ? info.pushed_at : info.updated_at),
    archived: info.archived === true,
    openIssues: count(info.open_issues_count),
    milestones,
  };
}

function oneMilestone(json: unknown, r: Where): RemoteMilestone {
  const m = typeof json === 'object' && json !== null ? toMilestone(json as Json) : null;
  if (!m) throw new RepoError(`${hostName(r)} hat unerwartet geantwortet.`);
  return m;
}

/** Schließt einen Meilenstein im Repo oder öffnet ihn wieder. Braucht einen Token. */
export async function setRemoteDone(
  r: Where,
  remote: number,
  done: boolean,
  token: string,
  fetchFn: Fetch = fetch
): Promise<RemoteMilestone> {
  const json = await call(`${apiBase(r)}/milestones/${remote}`, r, fetchFn, {
    method: 'PATCH',
    body: { state: done ? 'closed' : 'open' },
    token,
  });
  return oneMilestone(json, r);
}

/** Legt einen offenen Meilenstein im Repo an. Braucht einen Token. */
export async function createRemoteMilestone(
  r: Where,
  title: string,
  token: string,
  fetchFn: Fetch = fetch
): Promise<RemoteMilestone> {
  const json = await call(`${apiBase(r)}/milestones`, r, fetchFn, {
    method: 'POST',
    body: { title },
    token,
  });
  return oneMilestone(json, r);
}

/** Prüft einen Token und liefert den Namen des Kontos, dem er gehört. */
export async function tokenOwner(
  r: Server,
  token: string,
  fetchFn: Fetch = fetch
): Promise<string> {
  const json = (await call(`${apiRoot(r)}/user`, r, fetchFn, { token })) as Json;
  const login = typeof json?.login === 'string' ? json.login : '';
  if (!login) throw new RepoError(`${hostName(r)} hat unerwartet geantwortet.`);
  return login;
}

/** Wo man auf dem Server einen Token erstellt. */
export const tokenPageUrl = (r: Server) =>
  r.kind === 'github'
    ? 'https://github.com/settings/personal-access-tokens/new'
    : `${r.origin}/user/settings/applications`;

/** Kurzname des Servers für die Oberfläche, z. B. „GitHub“ oder „gitea.lan:3000“. */
export const serverName = hostName;
