import { describe, expect, it } from 'vitest';

import { photoUrl } from './portraits';

const NAMES: Record<string, string> = {
  fokus: 'vera',
  momentum: 'odo',
  ziel: 'ilka',
  bilanz: 'ben',
  ideen: 'mina',
};

describe('Porträts', () => {
  // Gilt mit und ohne eigene Bilder in src/assets/portraits/.
  it('ein eigenes Bild gehört immer zum richtigen Berater', () => {
    for (const [k, name] of Object.entries(NAMES)) {
      const url = photoUrl(k);
      if (url !== undefined)
        expect(url).toMatch(new RegExp(`${name}[^/]*\\.(webp|avif|jpe?g|png)`));
    }
  });

  it('unbekannte Berater haben kein Bild', () => {
    expect(photoUrl('gibtsnicht')).toBeUndefined();
  });
});
