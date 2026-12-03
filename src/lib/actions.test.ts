import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RealmState } from './actions';
import {
  addMilestone,
  createProject,
  deleteProject,
  removeExamples,
  removeMilestone,
  resetRealm,
  setManualProgress,
  setStatus,
  setView,
  toggleMilestone,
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
    ...p,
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
