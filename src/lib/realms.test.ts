import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MISSING_ID,
  adoptRealmMeta,
  createRealm,
  currentRealm,
  deleteRealm,
  joinTargets,
  listRealms,
  openRealm,
  realmHref,
  realmMeta,
  scopedKey,
  setCurrentRealm,
  slugify,
  uniqueSlug,
  updateRealm,
} from './realms';
import { loadRealm, parseRealm, saveRealm } from './storage';

let mem: Map<string, string>;

beforeEach(() => {
  mem = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  setCurrentRealm({ id: '', slug: 'mein-reich', name: 'Mein Reich' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const empty = { version: 1 as const, projects: [], chronicle: [] };

describe('Kurznamen', () => {
  it('macht aus Namen lesbare Adressteile', () => {
    expect(slugify('Arbeit')).toBe('arbeit');
    expect(slugify('Größere Übungen & Spaß')).toBe('groessere-uebungen-spass');
    expect(slugify('  Café   Crème ')).toBe('cafe-creme');
    expect(slugify('!!!')).toBe('reich');
  });

  it('hängt eine Zahl an, wenn der Kurzname schon vergeben ist', () => {
    expect(uniqueSlug('Arbeit', ['arbeit', 'arbeit-2'])).toBe('arbeit-3');
  });

  it('Adresse eines Reichs', () => {
    expect(realmHref('arbeit')).toBe('?reich=arbeit');
  });
});

describe('Reiche', () => {
  it('ohne Liste gibt es nur das erste Reich, mit den alten Speicherschlüsseln', () => {
    expect(listRealms()).toEqual([{ id: '', slug: 'mein-reich', name: 'Mein Reich' }]);
    expect(scopedKey('reich-der-projekte:v1')).toBe('reich-der-projekte:v1');
  });

  it('jedes Reich speichert für sich', () => {
    const arbeit = createRealm('Arbeit');
    saveRealm(empty);

    expect(openRealm('?reich=arbeit').realm).toEqual(arbeit);
    expect(scopedKey('reich-der-projekte:v1')).toBe(`reich-der-projekte:v1:${arbeit.id}`);
    saveRealm({ ...empty, chronicle: [{ id: 'c1', ts: 1, text: 'Arbeit' }] });
    expect(loadRealm()?.chronicle[0]?.text).toBe('Arbeit');

    openRealm('?reich=mein-reich');
    expect(loadRealm()?.chronicle).toEqual([]);
  });

  it('ohne Angabe in der Adresse öffnet sich das zuletzt benutzte', () => {
    createRealm('Arbeit');
    openRealm('?reich=arbeit');
    expect(openRealm('').realm?.slug).toBe('arbeit');
  });

  it('ein unbekanntes Reich wird nicht geöffnet und nichts gespeichert', () => {
    const o = openRealm('?reich=gibtsnicht');
    expect(o.realm).toBeNull();
    expect(o.missing).toBe('gibtsnicht');
    expect(o.fallback.slug).toBe('mein-reich');
    expect(currentRealm().id).toBe(MISSING_ID);
    saveRealm(empty);
    expect([...mem.keys()].some((k) => k.startsWith('reich-der-projekte:v1'))).toBe(false);
  });

  it('umbenennen: Kurzname bleibt eindeutig, das zuletzt benutzte folgt', () => {
    const a = createRealm('Arbeit');
    openRealm('?reich=arbeit');
    const r = updateRealm(a.id, 'Job', 'mein-reich');
    expect(r?.slug).toBe('mein-reich-2');
    expect(openRealm('').realm?.slug).toBe('mein-reich-2');
  });

  it('löschen entfernt die Daten, das letzte Reich bleibt', () => {
    const a = createRealm('Arbeit');
    mem.set(`reich-der-projekte:v1:${a.id}`, '{}');
    mem.set(`reich-der-projekte:sync:${a.id}`, '{}');
    expect(deleteRealm(a.id, ['reich-der-projekte:v1', 'reich-der-projekte:sync'])).toBe(true);
    expect(mem.has(`reich-der-projekte:v1:${a.id}`)).toBe(false);
    expect(mem.has(`reich-der-projekte:sync:${a.id}`)).toBe(false);
    expect(listRealms().map((r) => r.slug)).toEqual(['mein-reich']);
    expect(deleteRealm('', ['reich-der-projekte:v1'])).toBe(false);
  });

  it('eine kaputte Liste führt zurück zum ersten Reich', () => {
    mem.set('reich-der-projekte:realms', 'kaputt');
    expect(listRealms()[0].id).toBe('');
  });
});

describe('Name beim Abgleich', () => {
  it('ein von Hand gesetzter Name geht mit, ein vorgegebener nicht', () => {
    expect(realmMeta()).toBeUndefined();
    updateRealm('', 'Privat', 'mein-reich');
    expect(realmMeta()).toEqual({ name: 'Privat', at: expect.any(Number) });
    const r = createRealm('Arbeit', 'arbeit', false);
    expect(r.nameAt).toBeUndefined();
    expect(createRealm('Verein').nameAt).toEqual(expect.any(Number));
  });

  it('übernimmt einen neueren Namen, behält aber den Kurznamen', () => {
    const r = createRealm('Arbeit', 'arbeit', false);
    openRealm('?reich=arbeit');
    expect(adoptRealmMeta({ name: 'Job', at: 1000 })).toBe(true);
    expect(currentRealm()).toMatchObject({ name: 'Job', slug: 'arbeit', nameAt: 1000 });
    expect(listRealms().find((x) => x.id === r.id)?.name).toBe('Job');
    // Älter oder gleich alt: nichts ändern.
    expect(adoptRealmMeta({ name: 'Alt', at: 500 })).toBe(false);
    expect(currentRealm().name).toBe('Job');
  });

  it('schreibt nichts, solange kein Reich geöffnet ist', () => {
    setCurrentRealm({ id: MISSING_ID, slug: 'x', name: 'x' });
    expect(adoptRealmMeta({ name: 'Job', at: 1000 })).toBe(false);
  });

  it('der Name übersteht Speichern und Laden', () => {
    const raw = JSON.stringify({ ...empty, meta: { name: '  Arbeit ', at: 1000 } });
    expect(parseRealm(raw).meta).toEqual({ name: 'Arbeit', at: 1000 });
    expect(
      parseRealm(JSON.stringify({ ...empty, meta: { name: '', at: 1 } })).meta
    ).toBeUndefined();
  });
});

describe('Wohin beim Verbinden', () => {
  it('ohne Stand dort nur das geöffnete Reich', () => {
    openRealm('');
    expect(joinTargets(null).map((t) => t.kind)).toEqual(['hier']);
  });

  it('gleicher Name wie das geöffnete: nichts zu wählen', () => {
    updateRealm('', 'Privat', 'mein-reich');
    createRealm('Privat', 'privat-2');
    openRealm('');
    expect(joinTargets({ name: ' privat ' })).toEqual([
      { kind: 'hier', realm: expect.objectContaining({ name: 'Privat' }) },
    ]);
  });

  it('anderer Name: ein neues Reich mit dem Namen von dort zuerst', () => {
    openRealm('');
    expect(joinTargets({ name: 'Arbeit' }).map((t) => t.kind)).toEqual(['neu', 'hier']);
    expect(joinTargets({ name: 'Arbeit' })[0]).toEqual({ kind: 'neu', name: 'Arbeit' });
  });

  it('gibt es das Reich hier schon unter dem Namen, dieses statt eines neuen', () => {
    const a = createRealm('Arbeit');
    openRealm('');
    expect(joinTargets({ name: 'arbeit' })[0]).toEqual({ kind: 'anderes', realm: a });
  });

  it('ohne Namen dort: das geöffnete zuerst', () => {
    openRealm('');
    expect(joinTargets({}).map((t) => t.kind)).toEqual(['hier', 'neu']);
  });
});
