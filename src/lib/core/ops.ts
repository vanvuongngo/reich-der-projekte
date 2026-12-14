/**
 * Die Regeln des Reichs ohne Oberfläche: Jede Änderung ist eine `Op`, `apply` führt sie aus.
 *
 * Hier gibt es keinen Store, kein localStorage, keine Meldungen und keine Timer. Die App
 * (actions.ts) ruft `apply` auf ihrem Store auf und kümmert sich danach um Speichern, Abgleich und
 * Meldungen. Andere Aufrufer (ein MCP-Server, eine Schnittstelle für Erweiterungen) nutzen
 * dieselben Regeln auf einem einfachen Realm-Objekt.
 *
 * `apply` ändert den übergebenen Stand direkt. So bleibt die Reaktivität des Stores
 * feingranular. Wer den Ausgangsstand behalten will, klont vorher.
 */
import type { CategoryKey, ChronicleEntry, Project, Status } from '../types';
import { LEVELS, STAT, level, progress } from '../game';
import { placeCity } from '../hex';
import { CHRONICLE_LIMIT, tombstone, touch } from '../merge';
import { NEEDS_MAX, isDone, neededBy, wouldCycle } from '../roads';
import { MS_TEXT_MAX, SEA_MAX, newId } from '../storage';

/** Der Teil des Zustands, den Änderungen brauchen. Passt auf den Store der App und auf ein Realm. */
export interface Draft {
  projects: Project[];
  chronicle: ChronicleEntry[];
  deleted: Record<string, number>;
}

export type Op =
  | {
      type: 'createCity';
      name: string;
      cat: CategoryKey;
      status: Status;
      milestones?: string[];
      note?: string;
    }
  | {
      type: 'updateCity';
      id: string;
      patch: Partial<Pick<Project, 'name' | 'cat' | 'note'>>;
    }
  | { type: 'setStatus'; id: string; status: Status }
  | { type: 'addMilestone'; id: string; text: string }
  | { type: 'setMilestoneDone'; id: string; msId: string; done: boolean }
  | { type: 'removeMilestone'; id: string; msId: string }
  | { type: 'renameMilestone'; id: string; msId: string; text: string }
  | { type: 'setProgress'; id: string; value: number }
  | { type: 'addRoad'; id: string; needId: string }
  | { type: 'removeRoad'; id: string; needId: string }
  | { type: 'setSeaTopic'; id: string; topic: string | undefined }
  | { type: 'deleteCity'; id: string };

export type OpType = Op['type'];

export type OpErrorCode =
  'NOT_FOUND' | 'AMBIGUOUS' | 'REMOTE_MILESTONE' | 'HAS_MILESTONES' | 'CYCLE' | 'LIMIT' | 'INVALID';

/** Eine Änderung, die so nicht geht. Die Meldung ist für Menschen gedacht. */
export class OpError extends Error {
  constructor(
    public code: OpErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'OpError';
  }
}

export interface Ctx {
  now: number;
  newId: (prefix: string) => string;
  /** Wer ändert, falls nicht die App selbst (z. B. ein KI-Client). Landet in der Chronik. */
  by?: string;
}

export const defaultCtx = (): Ctx => ({ now: Date.now(), newId });

export interface Outcome {
  /** Ob sich etwas geändert hat. Ohne Änderung muss nichts gespeichert werden. */
  changed: boolean;
  /** Kurze Rückmeldung, z. B. „Meilenstein erreicht“. */
  toast?: string;
  /** Kennung der neu gegründeten Stadt bzw. des neuen Meilensteins. */
  id?: string;
  /** Neue Einträge in der Chronik, älteste zuerst. */
  log: string[];
}

const unchanged = (): Outcome => ({ changed: false, log: [] });

export function findCity(d: Draft, id: string): Project {
  const p = d.projects.find((x) => x.id === id);
  if (!p) throw new OpError('NOT_FOUND', 'Diese Stadt gibt es nicht.');
  return p;
}

/** Führt eine Änderung aus. Wirft `OpError`, wenn sie nicht geht. */
export function apply(d: Draft, op: Op, ctx: Ctx = defaultCtx()): Outcome {
  const out: Outcome = { changed: true, log: [] };
  const log = (text: string, p?: { cat: CategoryKey; example?: boolean }) => {
    const entry: ChronicleEntry = {
      id: ctx.newId('c'),
      ts: ctx.now,
      text,
      cat: p?.cat,
      // Einträge zu Beispielstädten tragen deren Markierung, damit „Beispiele entfernen“ sie mitnimmt.
      example: p?.example || undefined,
      by: ctx.by || undefined,
    };
    d.chronicle = [entry, ...d.chronicle].slice(0, CHRONICLE_LIMIT);
    out.log.push(text);
  };
  const { now } = ctx;

  switch (op.type) {
    case 'createCity': {
      const name = op.name.trim();
      if (!name) throw new OpError('INVALID', 'Die Stadt braucht einen Namen.');
      const pos = placeCity(
        op.cat,
        d.projects.filter((p) => p.q != null).map((p) => ({ q: p.q!, r: p.r! }))
      );
      const p: Project = {
        id: ctx.newId('p'),
        name,
        cat: op.cat,
        status: op.status,
        ms: (op.milestones ?? [])
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t, i) => ({ id: ctx.newId('m') + i, t, done: false })),
        q: pos.q,
        r: pos.r,
        note: op.note?.trim() ?? '',
        created: now,
        last: now,
      };
      log(
        p.status === 'idee' ? `Späher melden eine neue Idee: ${name}` : `${name} wurde gegründet`,
        p
      );
      d.projects = [...d.projects, p];
      out.id = p.id;
      out.toast = p.status === 'idee' ? 'Idee im Nebel markiert' : 'Stadt gegründet';
      return out;
    }

    case 'updateCity': {
      const p = findCity(d, op.id);
      const patch = { ...op.patch };
      if (patch.name != null) {
        patch.name = patch.name.trim();
        if (!patch.name) throw new OpError('INVALID', 'Die Stadt braucht einen Namen.');
      }
      const keys = Object.keys(patch) as (keyof typeof patch)[];
      if (!keys.length) return unchanged();
      Object.assign(p, patch);
      touch(p, keys, now);
      return out;
    }

    case 'setStatus': {
      const p = findCity(d, op.id);
      if (p.status === op.status) return unchanged();
      const before = p.status;
      p.status = op.status;
      p.last = now;
      touch(p, ['status'], now);
      if (op.status === 'fertig') {
        log(`${p.name} ist vollendet – ein Weltwunder!`, p);
        const users = neededBy(p, d.projects);
        if (users.length) {
          const names = users.map((u) => u.name).join(', ');
          log(`Straßen von ${p.name} nach ${names} sind gepflastert`, p);
        }
        out.toast = 'Weltwunder vollendet!';
      } else if (op.status === 'aktiv' && before === 'idee')
        log(`${p.name} wurde aus dem Nebel gegründet`, p);
      else log(`${p.name}: ${STAT[before]} → ${STAT[op.status]}`, p);
      return out;
    }

    case 'addMilestone': {
      const p = findCity(d, op.id);
      const t = op.text.trim();
      if (!t) return unchanged();
      p.last = now;
      const id = ctx.newId('m');
      p.ms = [...p.ms, { id, t, done: false, at: now }];
      touch(p, ['ms'], now);
      out.id = id;
      return out;
    }

    case 'setMilestoneDone': {
      const p = findCity(d, op.id);
      const target = p.ms.find((m) => m.id === op.msId);
      if (!target) throw new OpError('NOT_FOUND', 'Diesen Meilenstein gibt es nicht.');
      if (target.remote != null) throw remoteError();
      if (target.done === op.done) return unchanged();
      const before = level(p);
      p.ms = p.ms.map((m) =>
        m.id === op.msId ? { ...m, done: op.done, doneAt: op.done ? now : null, at: now } : { ...m }
      );
      p.last = now;
      celebrate(p, before, op.msId, op.done, log, out);
      return out;
    }

    case 'removeMilestone': {
      const p = findCity(d, op.id);
      const target = p.ms.find((m) => m.id === op.msId);
      if (!target) throw new OpError('NOT_FOUND', 'Diesen Meilenstein gibt es nicht.');
      if (target.remote != null) throw remoteError();
      p.ms = p.ms.filter((m) => m.id !== op.msId);
      tombstone(d.deleted, [op.msId], now);
      touch(p, ['ms'], now);
      return out;
    }

    case 'renameMilestone': {
      const p = findCity(d, op.id);
      const target = p.ms.find((m) => m.id === op.msId);
      if (!target) throw new OpError('NOT_FOUND', 'Diesen Meilenstein gibt es nicht.');
      if (target.remote != null) throw remoteError();
      const t = op.text.trim().slice(0, MS_TEXT_MAX);
      if (!t) throw new OpError('INVALID', 'Der Meilenstein braucht einen Text.');
      if (t === target.t) return unchanged();
      // Der eigene Zeitstempel reicht: Beim Abgleich gewinnt die neuere Fassung des Meilensteins.
      p.ms = p.ms.map((m) => (m.id === op.msId ? { ...m, t, at: now } : { ...m }));
      return out;
    }

    case 'setProgress': {
      const p = findCity(d, op.id);
      if (p.ms.length) {
        throw new OpError(
          'HAS_MILESTONES',
          `${p.name} hat Meilensteine, der Fortschritt ergibt sich aus ihnen.`
        );
      }
      const value = Math.round(op.value);
      if (!(value >= 0 && value <= 100)) {
        throw new OpError('INVALID', 'Fortschritt geht von 0 bis 100 %.');
      }
      const before = level(p);
      p.progress = value;
      p.last = now;
      touch(p, ['progress'], now);
      const after = level(p);
      if (after > before && after < 6) {
        log(`${p.name} steigt auf: jetzt ${LEVELS[after]} (${value} %)`, p);
        out.toast = `Aufstieg: ${LEVELS[after]}!`;
      }
      return out;
    }

    case 'addRoad': {
      const p = findCity(d, op.id);
      const need = findCity(d, op.needId);
      if ((p.needs ?? []).includes(op.needId)) return unchanged();
      if (wouldCycle(d.projects, op.id, op.needId)) {
        throw new OpError(
          'CYCLE',
          p === need
            ? `${p.name} kann sich nicht selbst brauchen.`
            : `${need.name} braucht schon ${p.name}. Ein Kreis geht nicht.`
        );
      }
      if ((p.needs ?? []).length >= NEEDS_MAX) {
        throw new OpError('LIMIT', `Höchstens ${NEEDS_MAX} Straßen pro Stadt.`);
      }
      p.needs = [...(p.needs ?? []), op.needId];
      touch(p, ['needs'], now);
      log(`Straße von ${need.name} nach ${p.name}: ${p.name} braucht ${need.name}`, p);
      out.toast = isDone(need) ? 'Straße gebaut' : `Straße im Bau, bis ${need.name} fertig ist`;
      return out;
    }

    case 'removeRoad': {
      // Auch Verweise auf verschwundene Städte lassen sich entfernen.
      const p = findCity(d, op.id);
      if (!(p.needs ?? []).includes(op.needId)) return unchanged();
      const rest = p.needs!.filter((x) => x !== op.needId);
      p.needs = rest.length ? rest : undefined;
      touch(p, ['needs'], now);
      const need = d.projects.find((x) => x.id === op.needId);
      if (need) log(`Straße von ${need.name} nach ${p.name} abgerissen`, p);
      return out;
    }

    case 'setSeaTopic': {
      // undefined = automatisch über den Namen, '' = keine Seewege, sonst ein eigenes Thema.
      const p = findCity(d, op.id);
      const v = op.topic == null ? undefined : op.topic.trim().slice(0, SEA_MAX);
      if ((p.sea ?? null) === (v ?? null)) return unchanged();
      if (v == null) delete p.sea;
      else p.sea = v;
      touch(p, ['sea'], now);
      return out;
    }

    case 'deleteCity': {
      const p = findCity(d, op.id);
      d.projects = d.projects.filter((x) => x.id !== op.id);
      tombstone(d.deleted, [op.id], now);
      log(`${p.name} wurde aufgegeben`, p);
      out.toast = 'Stadt aufgegeben';
      return out;
    }
  }
}

const remoteError = () =>
  new OpError('REMOTE_MILESTONE', 'Dieser Meilenstein wird im verknüpften Repo gepflegt.');

/** Chronik und Rückmeldung nach dem Abhaken: Aufstieg oder erreichter Meilenstein. */
export function celebrate(
  p: Project,
  before: number,
  msId: string,
  done: boolean,
  log: (text: string, p: Project) => void,
  out: { toast?: string }
) {
  const after = level(p);
  const m = p.ms.find((x) => x.id === msId);
  if (after > before && after < 6) {
    log(`${p.name} steigt auf: jetzt ${LEVELS[after]} (${progress(p)} %)`, p);
    out.toast = `Aufstieg: ${LEVELS[after]}!`;
  } else if (done && m) {
    log(`${p.name}: „${m.t}“ erreicht`, p);
    out.toast = 'Meilenstein erreicht';
  }
}
