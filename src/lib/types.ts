export type CategoryKey = 'code' | 'kreativ' | 'business' | 'lernen' | 'leben';
export type Status = 'idee' | 'aktiv' | 'pausiert' | 'fertig';

export interface Milestone {
  id: string;
  t: string;
  done: boolean;
  doneAt?: number | null;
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
