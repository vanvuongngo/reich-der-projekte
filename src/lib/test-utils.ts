/** Hilfen für Tests: Projekte mit sinnvollen Standardwerten bauen. */
import type { Milestone, Project } from './types';

export const NOW = Date.UTC(2026, 11, 1, 12); // Di, 1.12.2026 12:00 UTC
export const DAY_MS = 86_400_000;
export const ago = (days: number) => NOW - days * DAY_MS;

export function ms(n: number, done: number, doneDaysAgo = 1): Milestone[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `m${i}`,
    t: `Schritt ${i + 1}`,
    done: i < done,
    doneAt: i < done ? ago(doneDaysAgo) : null,
  }));
}

export function project(p: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Testprojekt',
    cat: 'code',
    status: 'aktiv',
    ms: [],
    note: '',
    created: ago(30),
    last: ago(1),
    ...p,
  };
}
