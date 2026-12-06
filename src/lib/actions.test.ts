import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RealmState } from './actions';
import {
  cloudIdle,
  addMilestone,
  checkRepo,
  createProject,
  deleteProject,
  removeExamples,
  removeMilestone,
  resetRealm,
  setManualProgress,
  setStatus,
  setView,
  syncAll,
  syncProject,
  linkRepo,
  mergeInto,
  toggleMilestone,
  unlinkRepo,
  updateFields,
} from './actions';
import { exampleRealm } from './storage';
import { ms, project } from './test-utils';

function state(p: Partial<RealmState> = {}): RealmState {
  return {
    loaded: true,
    storageOk: true,
    projects: [],
    chronicle: [],
    view: 'rat',
    sel: null,
    confirmDel: false,
    confirmEx: false,
    confirmReset: false,
    toast: '',
    toastSeq: 0,
    pendingImport: null,
    syncing: [],
    cloud: cloudIdle(),
    ...p,
    deleted: p.deleted ?? {},
  };
}

let saved: string | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  saved = undefined;
  vi.stubGlobal('localStorage', {
    getItem: () => saved ?? null,
    setItem: (_: string, v: string) => void (saved = v),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createProject', () => {
  it('gründet eine Stadt, schreibt die Chronik, speichert und öffnet sie', () => {
    const s = state();
    createProject(s, {
      name: '  Fotobuch  ',
      cat: 'kreativ',
      status: 'aktiv',
      milestones: 'Fotos wählen\n\n  Layout \nDrucken',
    });
    const [p] = s.projects;
    expect(p.name).toBe('Fotobuch');
    expect(p.ms.map((m) => m.t)).toEqual(['Fotos wählen', 'Layout', 'Drucken']);
    expect(new Set(p.ms.map((m) => m.id)).size).toBe(3);
    expect(p.q).toBeTypeOf('number');
    expect(s.chronicle[0].text).toBe('Fotobuch wurde gegründet');
    expect(s).toMatchObject({ view: 'stadt', sel: p.id, toast: 'Stadt gegründet' });
    expect(JSON.parse(saved!).projects).toHaveLength(1);
  });

  it('Ideen landen im Nebel', () => {
    const s = state();
    createProject(s, { name: 'Idee', cat: 'code', status: 'idee', milestones: '' });
    expect(s.chronicle[0].text).toContain('neue Idee');
    expect(s.toast).toBe('Idee im Nebel markiert');
  });

  it('ignoriert leere Namen', () => {
    const s = state();
    createProject(s, { name: '   ', cat: 'code', status: 'aktiv', milestones: '' });
    expect(s.projects).toHaveLength(0);
    expect(saved).toBeUndefined();
  });

  it('setzt neue Städte nicht auf bestehende', () => {
    const s = state();
    for (let i = 0; i < 5; i++)
      createProject(s, { name: `P${i}`, cat: 'code', status: 'aktiv', milestones: '' });
    expect(new Set(s.projects.map((p) => `${p.q},${p.r}`)).size).toBe(5);
  });
});

describe('toggleMilestone', () => {
  it('meldet einen Aufstieg, wenn die Stufe steigt', () => {
    const s = state({ projects: [project({ ms: ms(5, 0) })] });
    toggleMilestone(s, 'p1', 'm0', true); // 0 % → 20 %: Lager → Dorf
    expect(s.projects[0].ms[0]).toMatchObject({ done: true, doneAt: Date.now() });
    expect(s.chronicle[0].text).toBe('Testprojekt steigt auf: jetzt Dorf (20 %)');
    expect(s.toast).toBe('Aufstieg: Dorf!');
  });

  it('meldet einen Meilenstein ohne Aufstieg', () => {
    const s = state({ projects: [project({ ms: ms(10, 0) })] });
    toggleMilestone(s, 'p1', 'm0', true); // 10 %, bleibt Lager
    expect(s.chronicle[0].text).toBe('Testprojekt: „Schritt 1“ erreicht');
  });

  it('Abhaken rückgängig machen löscht den Zeitpunkt ohne Chronik-Eintrag', () => {
    const s = state({ projects: [project({ ms: ms(2, 1) })] });
    toggleMilestone(s, 'p1', 'm0', false);
    expect(s.projects[0].ms[0]).toMatchObject({ done: false, doneAt: null });
    expect(s.chronicle).toHaveLength(0);
  });

  it('aktualisiert "zuletzt aktiv", damit die Stadt nicht mehr raucht', () => {
    const s = state({ projects: [project({ ms: ms(3, 0), last: 0 })] });
    toggleMilestone(s, 'p1', 'm0', true);
    expect(s.projects[0].last).toBe(Date.now());
  });
});

describe('setStatus', () => {
  it('fertig macht ein Weltwunder', () => {
    const s = state({ projects: [project()] });
    setStatus(s, 'p1', 'fertig');
    expect(s.chronicle[0].text).toContain('Weltwunder');
    expect(s.toast).toBe('Weltwunder vollendet!');
  });

  it('eine Idee aktivieren heißt gründen', () => {
    const s = state({ projects: [project({ status: 'idee' })] });
    setStatus(s, 'p1', 'aktiv');
    expect(s.chronicle[0].text).toBe('Testprojekt wurde aus dem Nebel gegründet');
  });

  it('protokolliert andere Wechsel und ignoriert unveränderten Status', () => {
    const s = state({ projects: [project()] });
    setStatus(s, 'p1', 'aktiv');
    expect(s.chronicle).toHaveLength(0);
    setStatus(s, 'p1', 'pausiert');
    expect(s.chronicle[0].text).toBe('Testprojekt: Aktiv → Pausiert');
  });
});

describe('Meilensteine und Fortschritt bearbeiten', () => {
  it('fügt Meilensteine hinzu und entfernt sie', () => {
    const s = state({ projects: [project()] });
    addMilestone(s, 'p1', '  Neu  ');
    addMilestone(s, 'p1', '   ');
    expect(s.projects[0].ms.map((m) => m.t)).toEqual(['Neu']);
    removeMilestone(s, 'p1', s.projects[0].ms[0].id);
    expect(s.projects[0].ms).toHaveLength(0);
  });

  it('manueller Fortschritt kann einen Aufstieg auslösen', () => {
    const s = state({ projects: [project()] });
    setManualProgress(s, 'p1', 45);
    expect(s.projects[0].progress).toBe(45);
    expect(s.toast).toBe('Aufstieg: Stadt!');
  });
});

describe('deleteProject / removeExamples', () => {
  it('löscht eine Stadt und kehrt zum Ratssaal zurück', () => {
    const s = state({ projects: [project()], view: 'stadt', sel: 'p1' });
    deleteProject(s, 'p1');
    expect(s.projects).toHaveLength(0);
    expect(s).toMatchObject({ view: 'rat', sel: null });
    expect(s.chronicle[0].text).toBe('Testprojekt wurde aufgegeben');
  });

  it('entfernt nur Beispiele, eigene Städte bleiben', () => {
    const ex = exampleRealm();
    const own = project({ id: 'mine', name: 'Meins' });
    const s = state({
      projects: [...ex.projects, own],
      chronicle: [...ex.chronicle, { id: 'c', ts: 1, text: 'eigener Eintrag' }],
      view: 'stadt',
      sel: ex.projects[0].id,
    });
    removeExamples(s);
    expect(s.projects.map((p) => p.id)).toEqual(['mine']);
    expect(s.chronicle.map((c) => c.text)).toEqual(['eigener Eintrag']);
    expect(s.view).toBe('rat');
  });

  it('entfernt auch Chronik-Einträge, die beim Spielen mit Beispielstädten entstanden sind', () => {
    const ex = exampleRealm();
    const own = project({ id: 'mine', name: 'Meins' });
    const s = state({ projects: [...ex.projects, own], chronicle: [] });
    deleteProject(s, ex.projects[0].id);
    deleteProject(s, 'mine');
    removeExamples(s);
    expect(s.chronicle.map((c) => c.text)).toEqual(['Meins wurde aufgegeben']);
  });
});

describe('resetRealm', () => {
  it('löscht alle Städte und die Chronik, speichert und schließt offene Dialoge', () => {
    const ex = exampleRealm();
    const s = state({
      projects: [...ex.projects, project({ id: 'mine' })],
      chronicle: ex.chronicle,
      view: 'stadt',
      sel: 'mine',
      confirmReset: true,
      confirmEx: true,
      pendingImport: '{}',
    });
    resetRealm(s);
    expect(s.projects).toEqual([]);
    expect(s.chronicle).toEqual([]);
    expect(s).toMatchObject({
      view: 'rat',
      sel: null,
      confirmReset: false,
      confirmEx: false,
      pendingImport: null,
      toast: 'Reich zurückgesetzt: 8 Städte gelöscht',
    });
    expect(JSON.parse(saved!)).toMatchObject({ projects: [], chronicle: [] });
  });

  it('Einzahl bei einer Stadt', () => {
    const s = state({ projects: [project()] });
    resetRealm(s);
    expect(s.toast).toBe('Reich zurückgesetzt: 1 Stadt gelöscht');
  });
});

describe('Speichern und Meldungen', () => {
  it('meldet einmalig, wenn der Browser das Speichern blockiert', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('blockiert');
      },
    });
    const s = state({ projects: [project()] });
    setStatus(s, 'p1', 'pausiert');
    expect(s.storageOk).toBe(false);
    expect(s.toast).toContain('blockiert');
    s.toast = '';
    setStatus(s, 'p1', 'aktiv');
    expect(s.toast).toBe('');
  });

  it('Meldungen verschwinden nach kurzer Zeit, neuere bleiben stehen', () => {
    const s = state({ projects: [project()] });
    setStatus(s, 'p1', 'fertig');
    vi.advanceTimersByTime(2000);
    setView(s, 'chronik');
    deleteProject(s, 'p1');
    vi.advanceTimersByTime(1000); // erste Meldung wäre jetzt abgelaufen
    expect(s.toast).toBe('Stadt aufgegeben');
    vi.advanceTimersByTime(2000);
    expect(s.toast).toBe('');
  });
});

describe('Repo-Abgleich', () => {
  const NOW = Date.UTC(2026, 11, 3, 12);
  const iso = (t: number) => new Date(t).toISOString();

  /** Fake-GitHub für octo/x mit veränderbaren Meilensteinen. */
  function github(milestones: object[], repo: object = {}) {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(String(url));
      const body = String(url).includes('/milestones')
        ? milestones
        : { pushed_at: iso(NOW - 2 * 86_400_000), archived: false, open_issues_count: 4, ...repo };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    return { f, calls };
  }

  it('verbindet, übernimmt die Meilensteine und schreibt einen Chronik-Eintrag', async () => {
    vi.setSystemTime(NOW);
    const p = project({ id: 'p', name: 'App', last: NOW - 30 * 86_400_000 });
    const s = state({ projects: [p] });
    const { f } = github([
      { number: 1, title: 'MVP', state: 'closed', closed_at: iso(NOW - 5 * 86_400_000) },
      { number: 2, title: 'Release', state: 'open' },
    ]);
    await linkRepo(s, 'p', 'https://github.com/octo/x', f);
    const q = s.projects[0];
    expect(q.repo).toMatchObject({
      kind: 'github',
      owner: 'octo',
      name: 'x',
      syncedAt: NOW,
      openIssues: 4,
    });
    expect(q.ms.map((m) => [m.t, m.done])).toEqual([
      ['MVP', true],
      ['Release', false],
    ]);
    expect(q.last).toBe(NOW - 2 * 86_400_000); // letzter Push zählt als Aktivität
    expect(s.chronicle[0].text).toBe(
      'App ist mit octo/x (GitHub) verbunden: 2 Meilensteine übernommen'
    );
    expect(s.toast).toBe('Mit octo/x verbunden');
    expect(s.syncing).toEqual([]);
    expect(JSON.parse(saved!).projects[0].repo.owner).toBe('octo');
  });

  it('lehnt unbrauchbare Adressen ab, ohne etwas abzurufen', async () => {
    const s = state({ projects: [project({ id: 'p' })] });
    const { f, calls } = github([]);
    await linkRepo(s, 'p', 'kein repo', f);
    expect(s.projects[0].repo).toBeUndefined();
    expect(calls).toEqual([]);
    expect(s.toast).toContain('keine Repo-Adresse');
  });

  it('schreibt neu erreichte Meilensteine und Aufstiege in die Chronik', async () => {
    vi.setSystemTime(NOW);
    const p = project({
      id: 'p',
      name: 'App',
      ms: [
        { id: 'a', t: 'A', done: false, remote: 1 },
        { id: 'b', t: 'B', done: false, remote: 2 },
      ],
      repo: { kind: 'github', origin: 'https://github.com', owner: 'octo', name: 'x', syncedAt: 1 },
    });
    const s = state({ projects: [p] });
    const { f } = github([
      { number: 1, title: 'A', state: 'closed', closed_at: iso(NOW - 3600_000) },
      { number: 2, title: 'B', state: 'open' },
    ]);
    await syncProject(s, 'p', { fetchFn: f, manual: true });
    expect(s.chronicle.map((c) => c.text)).toEqual([
      'App steigt auf: jetzt Stadt (50 %)',
      'App: „A“ erreicht',
    ]);
    expect(s.toast).toBe('Abgeglichen: 1 erreicht');
  });

  it('erklärt eine Stadt zum Weltwunder, wenn das Repo archiviert wird', async () => {
    const p = project({
      id: 'p',
      name: 'App',
      repo: { kind: 'github', origin: 'https://github.com', owner: 'octo', name: 'x', syncedAt: 1 },
    });
    const s = state({ projects: [p] });
    await syncProject(s, 'p', { fetchFn: github([], { archived: true }).f });
    expect(s.projects[0].status).toBe('fertig');
    expect(s.chronicle[0].text).toContain('archiviert');
  });

  it('verknüpfte Meilensteine lassen sich in der App weder abhaken noch löschen', () => {
    const p = project({
      id: 'p',
      ms: [{ id: 'a', t: 'A', done: false, remote: 1 }],
      repo: { kind: 'github', origin: 'https://github.com', owner: 'octo', name: 'x' },
    });
    const s = state({ projects: [p] });
    toggleMilestone(s, 'p', 'a', true);
    removeMilestone(s, 'p', 'a');
    expect(s.projects[0].ms).toEqual([{ id: 'a', t: 'A', done: false, remote: 1 }]);
  });

  it('Trennen behält die Meilensteine als eigene', () => {
    const p = project({
      id: 'p',
      ms: [{ id: 'a', t: 'A', done: true, doneAt: 5, remote: 1 }],
      repo: { kind: 'github', origin: 'https://github.com', owner: 'octo', name: 'x' },
    });
    const s = state({ projects: [p] });
    unlinkRepo(s, 'p');
    expect(s.projects[0].repo).toBeUndefined();
    expect(s.projects[0].ms).toEqual([
      { id: 'a', t: 'A', done: true, doneAt: 5, at: expect.any(Number) },
    ]);
  });

  it('meldet Fehler beim manuellen Abgleich und lässt die Stadt unverändert', async () => {
    const p = project({
      id: 'p',
      ms: [{ id: 'a', t: 'A', done: false, remote: 1 }],
      repo: { kind: 'github', origin: 'https://github.com', owner: 'octo', name: 'x' },
    });
    const s = state({ projects: [p] });
    const f = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    const err = await syncProject(s, 'p', { fetchFn: f, manual: true });
    expect(err).toContain('nicht gefunden');
    expect(s.toast).toBe(err);
    expect(s.projects[0].ms).toHaveLength(1);
    expect(s.syncing).toEqual([]);
  });

  it('syncAll lässt frisch abgeglichene Repos aus und stoppt GitHub beim Limit', async () => {
    const repo = (owner: string, syncedAt?: number) => ({
      kind: 'github' as const,
      origin: 'https://github.com',
      owner,
      name: 'x',
      syncedAt,
    });
    const s = state({
      projects: [
        project({ id: 'a', repo: repo('frisch', NOW - 60_000) }),
        project({ id: 'b', repo: repo('alt', NOW - 3600_000) }),
        project({ id: 'c', repo: repo('neu') }),
        project({ id: 'd' }),
      ],
    });
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(String(url));
      return new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    }) as unknown as typeof fetch;
    await syncAll(s, f, NOW);
    expect(calls).toEqual(['https://api.github.com/repos/alt/x']);
    expect(s.toast).toContain('GitHub-Limit');
  });
});

describe('Gründen mit Repo', () => {
  const where = { kind: 'github' as const, origin: 'https://github.com', owner: 'octo', name: 'x' };
  const remote = {
    pushedAt: 1,
    archived: false,
    openIssues: 0,
    milestones: [
      { remote: 1, t: 'MVP', done: true, doneAt: 50, openIssues: 0 },
      { remote: 2, t: 'Release', done: false, doneAt: null, openIssues: 2 },
    ],
  };
  const base = { name: 'App', cat: 'code' as const, status: 'aktiv' as const };

  it('verbindet und übernimmt die Meilensteine, eigene gleichen Titels nicht doppelt', () => {
    const s = state();
    createProject(s, {
      ...base,
      milestones: 'release\nDoku',
      repo: { where, remote, mode: 'link' },
    });
    const p = s.projects[0];
    expect(p.repo).toMatchObject({ owner: 'octo', name: 'x' });
    expect(p.repo?.syncedAt).toBeTypeOf('number');
    expect(p.ms.map((m) => [m.t, m.done, m.remote])).toEqual([
      ['MVP', true, 1],
      ['Release', false, 2],
      ['Doku', false, undefined],
    ]);
    expect(s.chronicle.map((c) => c.text)).toEqual([
      'App ist mit octo/x (GitHub) verbunden: 2 Meilensteine übernommen',
      'App wurde gegründet',
    ]);
    expect(s.toast).toBe('Gegründet und mit octo/x verbunden');
    expect(JSON.parse(saved!).projects[0].ms).toHaveLength(3);
  });

  it('kopiert einmalig als eigene Meilensteine, ohne Verbindung', () => {
    const s = state();
    createProject(s, { ...base, milestones: '', repo: { where, remote, mode: 'copy' } });
    const p = s.projects[0];
    expect(p.repo).toBeUndefined();
    expect(p.ms).toEqual([
      { id: expect.any(String), t: 'MVP', done: true, doneAt: 50 },
      { id: expect.any(String), t: 'Release', done: false, doneAt: null },
    ]);
    expect(s.chronicle[0].text).toBe('App: 2 Meilensteine aus octo/x kopiert');
    expect(s.toast).toBe('Stadt gegründet');
  });

  it('ein archiviertes Repo wird gleich zum Weltwunder', () => {
    const s = state();
    createProject(s, {
      ...base,
      milestones: '',
      repo: { where, remote: { ...remote, archived: true }, mode: 'link' },
    });
    expect(s.projects[0].status).toBe('fertig');
  });

  it('checkRepo liefert Vorschau oder verständlichen Fehler', async () => {
    const ok = (async (url: string) =>
      new Response(
        JSON.stringify(
          String(url).includes('/milestones') ? [{ number: 1, title: 'A', state: 'open' }] : {}
        ),
        { status: 200 }
      )) as unknown as typeof fetch;
    const r = await checkRepo('octo/x', ok);
    expect(r.ok && r.remote.milestones.map((m) => m.t)).toEqual(['A']);
    expect(await checkRepo('quatsch', ok)).toMatchObject({
      ok: false,
      error: expect.stringContaining('keine Repo-Adresse'),
    });
    const gone = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    expect(await checkRepo('octo/x', gone)).toMatchObject({
      ok: false,
      error: expect.stringContaining('nicht gefunden'),
    });
  });
});

describe('Vermerke für den Abgleich zwischen Geräten', () => {
  it('merkt sich gelöschte Städte, Meilensteine und Beispiele', () => {
    const ex = exampleRealm();
    const s = state({
      projects: [...ex.projects, project({ id: 'p', ms: ms(2, 0) })],
      chronicle: ex.chronicle,
    });
    removeMilestone(s, 'p', 'm1');
    deleteProject(s, 'p');
    removeExamples(s);
    expect(Object.keys(s.deleted)).toEqual(
      expect.arrayContaining(['m1', 'p', 'ex1', 'ex7', 'exc1', 'exc3'])
    );
  });

  it('Zurücksetzen vermerkt alle Städte und die Chronik', () => {
    const s = state({
      projects: [project({ id: 'p' })],
      chronicle: [{ id: 'c', ts: 1, text: 'x' }],
    });
    resetRealm(s);
    expect(Object.keys(s.deleted).sort()).toEqual(['c', 'p']);
  });

  it('stempelt geänderte Felder und Meilensteine', () => {
    const s = state({ projects: [project({ id: 'p', ms: ms(1, 0) })] });
    updateFields(s, 'p', { note: 'neu' });
    setStatus(s, 'p', 'pausiert');
    toggleMilestone(s, 'p', 'm0', true);
    addMilestone(s, 'p', 'Noch einer');
    const p = s.projects[0];
    expect(Object.keys(p.stamps ?? {}).sort()).toEqual(['ms', 'note', 'status']);
    expect(p.ms.every((m) => m.at != null)).toBe(true);
  });
});

describe('mergeInto', () => {
  it('übernimmt neue Städte und Löschungen vom anderen Gerät', () => {
    const s = state({
      projects: [project({ id: 'a', q: 0, r: 0 }), project({ id: 'b', q: 4, r: 2 })],
    });
    const msg = mergeInto(s, {
      version: 1,
      projects: [project({ id: 'c', name: 'Vom Handy' })],
      chronicle: [{ id: 'c1', ts: 5, text: 'Vom Handy wurde gegründet' }],
      deleted: { b: Date.now() },
    });
    expect(msg).toBe('1 Stadt neu, 1 entfernt');
    expect(s.projects.map((p) => p.id).sort()).toEqual(['a', 'c']);
    expect(s.chronicle.map((c) => c.id)).toEqual(['c1']);
    expect(s.deleted.b).toBeDefined();
    expect(JSON.parse(saved!).deleted.b).toBeDefined();
  });

  it('verlässt eine Stadt, die es nicht mehr gibt', () => {
    const s = state({ projects: [project({ id: 'a', q: 0, r: 0 })], view: 'stadt', sel: 'a' });
    mergeInto(s, { version: 1, projects: [], chronicle: [], deleted: { a: Date.now() } });
    expect(s.view).toBe('rat');
  });
});
