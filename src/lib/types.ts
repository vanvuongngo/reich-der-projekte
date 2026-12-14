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
  /** Letzte Änderung an diesem Meilenstein, für den Abgleich zwischen Geräten. */
  at?: number;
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

/** Felder einer Stadt, die beim Abgleich zwischen Geräten einzeln verglichen werden. */
export type StampedField =
  'name' | 'cat' | 'status' | 'note' | 'progress' | 'pos' | 'repo' | 'ms' | 'sea' | 'needs';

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
  /**
   * Seewege in andere Reiche. Fehlt: automatisch über den Namen (und das Repo). Leer: keine
   * Seewege. Sonst ein eigenes Thema, das statt des Namens verbindet (das Repo zählt weiter).
   */
  sea?: string;
  /**
   * Straßen: Kennungen der Städte in diesem Reich, die diese Stadt braucht („B braucht A“ steht
   * bei B). Auf der Karte führt von jeder eine Straße hierher.
   */
  needs?: string[];
  /**
   * Wann welches Feld zuletzt geändert wurde. Beim Abgleich zwischen Geräten gewinnt pro Feld die
   * jüngere Änderung. `ms` steht für die Liste der Meilensteine (Reihenfolge, Hinzufügen).
   */
  stamps?: Partial<Record<StampedField, number>>;
}

export interface ChronicleEntry {
  id: string;
  ts: number;
  text: string;
  cat?: CategoryKey;
  example?: boolean;
  /** Wer die Änderung gemacht hat, wenn nicht die App selbst: z. B. der Name eines KI-Clients. */
  by?: string;
}

export interface Realm {
  version: 1;
  projects: Project[];
  chronicle: ChronicleEntry[];
  /** Gelöschte Städte, Meilensteine und Chronik-Einträge (ID → Zeitpunkt), damit sie beim
   * Abgleich mit einem anderen Gerät nicht wieder auftauchen. */
  deleted?: Record<string, number>;
  /** Name des Reichs und wann er zuletzt geändert wurde; beim Abgleich gewinnt der neuere. */
  meta?: RealmMeta;
}

export interface RealmMeta {
  name: string;
  at: number;
}

export type View = 'rat' | 'chronik' | 'neu' | 'stadt';
