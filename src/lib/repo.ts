/**
 * Liest öffentliche Repos auf GitHub oder Gitea: Meilensteine und ein paar Eckdaten.
 * Ohne Token, also nur öffentliche Repos und nur lesend.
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

async function getJson(url: string, r: Where, fetchFn: Fetch): Promise<unknown> {
  const host = r.kind === 'github' ? 'GitHub' : new URL(r.origin).host;
  let res: Response;
  try {
    // GitHub erlaubt 60 s Browser-Cache. Ohne no-cache sähe ein Abgleich direkt nach einer
    // Änderung im Repo noch den alten Stand. So fragt der Browser jedes Mal nach (mit ETag).
    res = await fetchFn(url, { headers: { Accept: 'application/json' }, cache: 'no-cache' });
  } catch {
    throw new RepoError(
      r.kind === 'gitea'
        ? `Keine Verbindung zu ${host}. Ist der Server erreichbar und CORS freigeschaltet?`
        : `Keine Verbindung zu ${host}.`
    );
  }
  if (res.ok) return res.json();
  if (res.status === 404) {
    throw new RepoError(`${repoLabel(r)} nicht gefunden. Das Repo muss öffentlich sein.`);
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
    throw new RepoError(`GitHub-Limit erreicht (60 Abrufe pro Stunde ohne Anmeldung).${at}`);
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

/** Holt Eckdaten und alle Meilensteine (offen und geschlossen) eines öffentlichen Repos. */
export async function fetchRepo(r: Where, fetchFn: Fetch = fetch): Promise<RemoteRepo> {
  const base = apiBase(r);
  const info = (await getJson(base, r, fetchFn)) as Json;
  const size = r.kind === 'github' ? 100 : 50;
  const sizeParam = r.kind === 'github' ? 'per_page' : 'limit';
  const milestones: RemoteMilestone[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await getJson(
      `${base}/milestones?state=all&${sizeParam}=${size}&page=${page}`,
      r,
      fetchFn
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
