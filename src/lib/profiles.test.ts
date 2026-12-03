import { describe, expect, it } from 'vitest';

import { advisors } from './game';
import { PROFILES } from './profiles';
import { ago, ms, project } from './test-utils';

describe('PROFILES', () => {
  it('jeder Berater im Ratssaal hat ein Profil mit passendem Namen und Rolle', () => {
    // Ein Reich, in dem alle fünf Berater sprechen.
    const all = advisors([
      project({ id: 'a', ms: ms(3, 1), last: ago(30) }),
      project({ id: 'i', status: 'idee' }),
    ]);
    expect(all.map((a) => a.key).sort()).toEqual(Object.keys(PROFILES).sort());
    for (const a of all) {
      expect(PROFILES[a.key]).toMatchObject({ name: a.name, role: a.role });
    }
  });

  it('jedes Profil ist vollständig', () => {
    for (const p of Object.values(PROFILES)) {
      expect(p.quote).not.toBe('');
      expect(p.bio.length).toBeGreaterThan(0);
      expect(p.watches).not.toBe('');
    }
  });
});
