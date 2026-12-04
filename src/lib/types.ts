export type CategoryKey = 'code' | 'kreativ' | 'business' | 'lernen' | 'leben';
export type Status = 'idee' | 'aktiv' | 'pausiert' | 'fertig';

export interface Milestone {
  id: string;
  t: string;
  done: boolean;
  doneAt?: number | null;
  /** Kennung des Meilensteins im verknüpften Repo. Gesetzt heißt: dort gepflegt, hier nur lesbar. */
  remote?: number;
  /** Fälligkeit laut Repo. */
  due?: number;
  /** Offene Issues dieses Meilensteins laut Repo. */
  openIssues?: number;
}

export type RepoKind = 'github' | 'gitea';

/** Ein öffentliches Repo auf GitHub oder einem Gitea-Server, mit dem eine Stadt verknüpft ist. */
export interface RepoLink {
  kind: RepoKind;
  /** Adresse des Servers, z. B. https://github.com oder http://gitea.lan:3000 */
  origin: string;
  owner: string;
  name: string;
  /** Letzter erfolgreicher Abgleich. */
  syncedAt?: number;
  /** Letzte Änderung am Code (GitHub: pushed_at, Gitea: updated_at). */
  pushedAt?: number;
  archived?: boolean;
  openIssues?: number;
}

export interface Project {
  id: string;
  name: string;
  cat: CategoryKey;
  status: Status;
  ms: Milestone[];
  /** Fortschritt in Prozent, nur genutzt wenn es keine Meilensteine gibt. */
  progress?: number;
  q?: number;
  r?: number;
  note: string;
  created: number;
  last: number;
  example?: boolean;
  /** Verknüpftes Repo, aus dem Meilensteine und Aktivität übernommen werden. */
  repo?: RepoLink;
}

export interface ChronicleEntry {
  id: string;
  ts: number;
  text: string;
  cat?: CategoryKey;
  example?: boolean;
}

export interface Realm {
  version: 1;
  projects: Project[];
  chronicle: ChronicleEntry[];
}

export type View = 'rat' | 'chronik' | 'neu' | 'stadt';
