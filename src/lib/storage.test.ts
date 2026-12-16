import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CATS } from './game';
import { HEXES, hexKey } from './hex';
import { exampleRealm, loadRealm, parseRealm, saveRealm } from './storage';

const LAND = new Set(HEXES.filter((h) => h.t !== 'sea').map((h) => hexKey(h.q, h.r)));
const parse = (data: unknown) => parseRealm(JSON.stringify(data));

describe('parseRealm', () => {
  it('lehnt Dateien ohne Projektliste ab', () => {
    for (const raw of ['[]', '{}', '{"projects":5}', 'null', '"text"']) {
      expect(() => parseRealm(raw), raw).toThrow('Keine Projektliste');
    }
    expect(() => parseRealm('kein json')).toThrow();
  });

  it('verwirft Projekte ohne Namen und Einträge, die keine Objekte sind', () => {
    const r = parse({
      projects: [null, 'x', 5, { name: '' }, { name: '   ' }, { name: 42 }, { name: 'Ok' }],
    });
    expect(r.projects.map((p) => p.name)).toEqual(['Ok']);
  });

  it('setzt unbekannte Kategorie und unbekannten Status auf Standardwerte', () => {
    const [p] = parse({ projects: [{ name: 'X', cat: 'foo', status: 'xyz' }] }).projects;
    expect(p.cat).toBe('leben');
    expect(p.status).toBe('idee');
    expect(CATS[p.cat]).toBeDefined(); // die Karte kann es zeichnen
  });

  it('bereinigt Meilensteine', () => {
    const [p] = parse({
      projects: [
        {
          name: 'X',
          ms: [
            null,
            { t: '' },
            { t: 'a', done: 'yes' },
            { id: 'm1', t: 'b', done: true, doneAt: 'gestern' },
            { id: 'm1', t: 'c', done: true, doneAt: 123 },
          ],
        },
      ],
    }).projects;
    expect(p.ms.map((m) => [m.t, m.done, m.doneAt])).toEqual([
      ['a', false, null],
      ['b', true, null],
      ['c', true, 123],
    ]);
    expect(new Set(p.ms.map((m) => m.id)).size).toBe(3); // doppelte ID neu vergeben
  });

  it('übernimmt gültige Repo-Verknüpfungen samt verknüpfter Meilensteine', () => {
    const [a, b] = parse({
      projects: [
        {
          name: 'A',
          repo: {
            kind: 'gitea',
            origin: 'http://gitea.lan:3000',
            owner: 'besitzer',
            name: 'app',
            syncedAt: 5,
            archived: 'ja',
          },
          ms: [
            { id: 'm1', t: 'x', remote: 3, due: 9, openIssues: 2 },
            { id: 'm2', t: 'y', remote: 3 },
            { id: 'm3', t: 'z', remote: -1 },
          ],
        },
        // Kaputtes Repo: Verknüpfung weg, Meilensteine werden eigene.
        {
          name: 'B',
          repo: { origin: 'javascript:alert(1)', owner: 'a', name: 'b' },
          ms: [{ t: 'q', remote: 1 }],
        },
      ],
    }).projects;
    expect(a.repo).toEqual({
      kind: 'gitea',
      origin: 'http://gitea.lan:3000',
      owner: 'besitzer',
      name: 'app',
      syncedAt: 5,
    });
    expect(a.ms.map((m) => m.remote)).toEqual([3, undefined, undefined]);
    expect(a.ms[0]).toMatchObject({ due: 9, openIssues: 2 });
    expect(b.repo).toBeUndefined();
    expect(b.ms[0].remote).toBeUndefined();
  });

  it('begrenzt Fortschritt und Textlängen', () => {
    const [a, b] = parse({
      projects: [
        { id: 'a', name: 'x'.repeat(100), progress: 250, note: 'n'.repeat(3000) },
        { id: 'b', name: 'y', progress: -5 },
      ],
    }).projects;
    expect(a.name).toHaveLength(60);
    expect(a.note).toHaveLength(2000);
    expect(a.progress).toBe(100);
    expect(b.progress).toBe(0);
  });

  it('vergibt doppelte Projekt-IDs neu', () => {
    const r = parse({
      projects: [
        { id: 'a', name: '1' },
        { id: 'a', name: '2' },
      ],
    });
    expect(r.projects[0].id).toBe('a');
    expect(r.projects[1].id).not.toBe('a');
  });

  it('platziert Städte neu, wenn die Position ungültig oder belegt ist', () => {
    const r = parse({
      projects: [
        { id: 'a', name: 'A', q: 0, r: 0 },
        { id: 'b', name: 'B', q: 0, r: 0 }, // belegt
        { id: 'c', name: 'C', q: 99, r: 0 }, // außerhalb
        { id: 'd', name: 'D', q: 1.5, r: 0 }, // keine ganze Zahl
      ],
    });
    const keys = r.projects.map((p) => hexKey(p.q!, p.r!));
    expect(keys[0]).toBe('0,0');
    expect(new Set(keys).size).toBe(4);
    for (const k of keys) expect(LAND.has(k)).toBe(true);
  });

  it('übernimmt nur gültige Chronik-Einträge', () => {
    const r = parse({
      projects: [],
      chronicle: [
        { text: 'gut', ts: 1, cat: 'code' },
        { text: 'ohne Zeit' },
        7,
        { text: 'x', ts: 2, cat: 'bad' },
      ],
    });
    expect(r.chronicle.map((c) => [c.text, c.cat])).toEqual([
      ['gut', 'code'],
      ['x', undefined],
    ]);
  });

  it('Beispieldaten überstehen Export und Import unverändert', () => {
    const ex = exampleRealm();
    expect(parse(ex)).toEqual(JSON.parse(JSON.stringify(ex)));
  });
});

describe('exampleRealm', () => {
  it('alle Beispielstädte haben eine eigene Position auf Land', () => {
    const { projects } = exampleRealm();
    const keys = projects.map((p) => hexKey(p.q!, p.r!));
    expect(new Set(keys).size).toBe(projects.length);
    for (const k of keys) expect(LAND.has(k)).toBe(true);
    expect(projects.every((p) => p.example)).toBe(true);
  });
});

describe('loadRealm / saveRealm', () => {
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => void (store[k] = v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('liefert null, solange nichts gespeichert ist', () => {
    expect(loadRealm()).toBeNull();
  });

  it('speichert und lädt das Reich', () => {
    const ex = exampleRealm();
    expect(saveRealm(ex)).toBe(true);
    expect(loadRealm()?.projects.map((p) => p.id)).toEqual(ex.projects.map((p) => p.id));
  });

  it('liefert null bei kaputten Daten statt abzustürzen', () => {
    store['reich-der-projekte:v1'] = '{kaputt';
    expect(loadRealm()).toBeNull();
  });

  it('meldet false, wenn der Browser das Speichern blockiert', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('QuotaExceeded');
      },
    });
    expect(saveRealm(exampleRealm())).toBe(false);
  });
});
