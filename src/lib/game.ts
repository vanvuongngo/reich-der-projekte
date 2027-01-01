/** Spielregeln: Stufen, Unruhe, Berater. Reine Funktionen ohne UI. */
import type { CategoryKey, Project, Status } from './types';

export const DAY = 86_400_000;
export const STALE_DAYS = 14;
export const MAX_FRONTS = 3;

export const CATS: Record<CategoryKey, { n: string; c: string }> = {
  code: { n: 'Code', c: '#5aa9e6' },
  kreativ: { n: 'Kreativ', c: '#c48bf5' },
  business: { n: 'Business', c: '#f2b134' },
  lernen: { n: 'Lernen', c: '#4cc9a0' },
  leben: { n: 'Leben', c: '#ef7a74' },
};
export const CATEGORY_KEYS = Object.keys(CATS) as CategoryKey[];

export const STAT: Record<Status, string> = {
  idee: 'Idee',
  aktiv: 'Aktiv',
  pausiert: 'Pausiert',
  fertig: 'Fertig',
};

export const LEVELS = [
  'Späherposten',
  'Lager',
  'Dorf',
  'Stadt',
  'Großstadt',
  'Metropole',
  'Weltwunder',
];

export const progress = (p: Project) => {
  if (p.status === 'fertig') return 100;
  if (p.ms.length) return Math.round((p.ms.filter((m) => m.done).length / p.ms.length) * 100);
  return p.progress ?? 0;
};

export const level = (p: Project) => {
  if (p.status === 'fertig') return 6;
  if (p.status === 'idee') return 0;
  return Math.min(5, 1 + Math.floor(progress(p) / 20));
};

/** Gebietsradius der Stadt auf der Karte. */
export const territory = (p: Project) => {
  const l = level(p);
  return l === 0 ? 0 : l < 3 ? 1 : 2;
};

export const daysAgo = (t: number, now = Date.now()) => Math.floor((now - (t || 0)) / DAY);

export const isStale = (p: Project, now = Date.now()) =>
  p.status === 'aktiv' && now - (p.last || p.created || 0) > STALE_DAYS * DAY;

/** Donnerstag derselben ISO-Woche: Er bestimmt, zu welchem Jahr die Woche gehört. */
function isoThursday(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const n = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - n);
  return t;
}

/** Jahr, zu dem die ISO-Woche gehört. Weicht um Neujahr vom Kalenderjahr ab. */
export const isoWeekYear = (d = new Date()) => isoThursday(d).getUTCFullYear();

export function isoWeek(d = new Date()) {
  const t = isoThursday(d);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y.getTime()) / DAY + 1) / 7);
}

export function milestonesBetween(projects: Project[], from: number, to: number) {
  let n = 0;
  for (const p of projects)
    for (const m of p.ms) if (m.done && m.doneAt && m.doneAt >= from && m.doneAt < to) n++;
  return n;
}

export type Mood = 'ok' | 'warn' | 'bad' | 'gold' | 'muted';
export interface Advice {
  key: string;
  mono: string;
  name: string;
  role: string;
  mood: Mood;
  /** Text vor dem Link auf eine Stadt. */
  before: string;
  link?: { id: string; name: string };
  after?: string;
}

export function advisors(projects: Project[], now = Date.now()): Advice[] {
  const out: Advice[] = [];
  const active = projects.filter((p) => p.status === 'aktiv');
  const vera = { key: 'fokus', mono: 'V', name: 'Kanzlerin Vera', role: 'Fokus' };

  if (!projects.length) {
    out.push({
      ...vera,
      mood: 'muted',
      before: 'Noch keine Städte. Gründe dein erstes Projekt, dann berate ich dich.',
    });
    return out;
  }

  if (active.length === 0) {
    out.push({
      ...vera,
      mood: 'warn',
      before:
        'Keine einzige aktive Front. Erkläre ein Projekt für aktiv, sonst schläft das Reich ein.',
    });
  } else if (active.length > MAX_FRONTS) {
    const weak = [...active].sort(
      (a, b) => progress(a) - progress(b) || (a.last || 0) - (b.last || 0)
    )[0];
    out.push({
      ...vera,
      mood: 'bad',
      before: `Wir kämpfen an ${active.length} Fronten. Mehr als ${MAX_FRONTS} zerstreut unsere Kräfte. Ich rate, `,
      link: { id: weak.id, name: weak.name },
      after: ' zu pausieren.',
    });
  } else {
    out.push({
      ...vera,
      mood: 'ok',
      before: `${active.length} aktive ${active.length === 1 ? 'Front' : 'Fronten'}. Das ist zu halten, Majestät.`,
    });
  }

  const odo = { key: 'momentum', mono: 'O', name: 'Marschall Odo', role: 'Momentum' };
  const stale = projects
    .filter((p) => isStale(p, now))
    .sort((a, b) => (a.last || 0) - (b.last || 0));
  if (stale.length) {
    const w = stale[0];
    const more =
      stale.length > 1
        ? ` ${stale.length - 1} weitere ${stale.length === 2 ? 'Stadt raucht' : 'Städte rauchen'} ebenfalls.`
        : '';
    out.push({
      ...odo,
      mood: 'bad',
      before: 'In ',
      link: { id: w.id, name: w.name },
      after: ` herrscht Unruhe: seit ${daysAgo(w.last, now)} Tagen kein Fortschritt.${more} Ein kleiner Schritt genügt, oder pausiere sie ehrlich.`,
    });
  } else {
    out.push({
      ...odo,
      mood: 'ok',
      before: `Überall Bewegung. Keine aktive Stadt wurde länger als ${STALE_DAYS} Tage vernachlässigt.`,
    });
  }

  const ilka = { key: 'ziel', mono: 'I', name: 'Gelehrte Ilka', role: 'Nächster Sieg' };
  const cand = projects
    .filter((p) => (p.status === 'aktiv' || p.status === 'pausiert') && p.ms.some((m) => !m.done))
    .sort((a, b) => progress(b) - progress(a))[0];
  if (cand) {
    const next = cand.ms.find((m) => !m.done)!;
    out.push({
      ...ilka,
      mood: 'gold',
      before: '',
      link: { id: cand.id, name: cand.name },
      after: ` steht bei ${progress(cand)} %. Nächster Meilenstein: „${next.t}“.`,
    });
  } else {
    out.push({
      ...ilka,
      mood: 'muted',
      before:
        'Keine aktive oder pausierte Stadt hat offene Meilensteine. Lege in einer Stadt die nächsten Schritte fest.',
    });
  }

  const a = milestonesBetween(projects, now - 7 * DAY, now + 1);
  const b = milestonesBetween(projects, now - 14 * DAY, now - 7 * DAY);
  const verdict =
    a > b
      ? 'Die Schatzkammer wächst.'
      : a === b && a > 0
        ? 'Stabile Einnahmen.'
        : a === 0
          ? 'Die Kasse ist leer diese Runde.'
          : 'Wir fallen etwas zurück.';
  out.push({
    key: 'bilanz',
    mono: 'B',
    name: 'Schatzmeister Ben',
    role: 'Wochenbilanz',
    mood: a >= b && a > 0 ? 'ok' : a === 0 ? 'bad' : 'warn',
    before: `Letzte 7 Tage: ${a} ${a === 1 ? 'Meilenstein' : 'Meilensteine'} (davor ${b}). ${verdict}`,
  });

  const ideas = projects.filter((p) => p.status === 'idee');
  if (ideas.length) {
    const full = active.length >= MAX_FRONTS;
    out.push({
      key: 'ideen',
      mono: 'M',
      name: 'Späherin Mina',
      role: 'Ideen im Nebel',
      mood: full ? 'warn' : 'ok',
      before: `${ideas.length} ${ideas.length === 1 ? 'Idee wartet' : 'Ideen warten'} im Nebel. ${
        full
          ? 'Gründe erst, wenn eine Front fertig ist. Notieren reicht.'
          : 'Wir hätten Kapazität für eine neue Stadt.'
      }`,
    });
  }
  return out;
}
