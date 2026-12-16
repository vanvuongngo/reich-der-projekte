import { describe, expect, it, vi } from 'vitest';

import {
  RepoError,
  createRemoteMilestone,
  fetchRepo,
  milestoneWebUrl,
  milestonesWebUrl,
  parseRepoUrl,
  repoWebUrl,
  setRemoteDone,
  tokenOwner,
} from './repo';

describe('parseRepoUrl', () => {
  it('erkennt GitHub in verschiedenen Schreibweisen', () => {
    const gh = { kind: 'github', origin: 'https://github.com', owner: 'octo', name: 'hello.world' };
    for (const s of [
      'https://github.com/octo/hello.world',
      'http://www.github.com/octo/hello.world/',
      'github.com/octo/hello.world.git',
      'octo/hello.world',
      '  https://github.com/octo/hello.world/tree/main/src  ',
    ]) {
      expect(parseRepoUrl(s), s).toEqual(gh);
    }
  });

  it('nimmt jeden anderen Server als Gitea, samt Port und Schema', () => {
    expect(parseRepoUrl('http://gitea.lan:3000/besitzer/reich-der-projekte.git')).toEqual({
      kind: 'gitea',
      origin: 'http://gitea.lan:3000',
      owner: 'besitzer',
      name: 'reich-der-projekte',
    });
    expect(parseRepoUrl('codeberg.org/forgejo/forgejo')?.origin).toBe('https://codeberg.org');
  });

  it('lehnt Unvollständiges und Unsinn ab', () => {
    for (const s of [
      '',
      'octo',
      'https://github.com/octo',
      'https://github.com/',
      'a b/c',
      'x/y z',
    ]) {
      expect(parseRepoUrl(s), s).toBeNull();
    }
  });

  it('baut die Web-Adresse wieder zusammen', () => {
    expect(repoWebUrl(parseRepoUrl('octo/x')!)).toBe('https://github.com/octo/x');
  });

  it('führt zu den Meilensteinen im Repo', () => {
    const gh = parseRepoUrl('octo/x')!;
    const gitea = parseRepoUrl('http://gitea.lan:3000/besitzer/app')!;
    expect(milestonesWebUrl(gh)).toBe('https://github.com/octo/x/milestones');
    expect(milestoneWebUrl(gh, 3)).toBe('https://github.com/octo/x/milestone/3');
    expect(milestonesWebUrl(gitea)).toBe('http://gitea.lan:3000/besitzer/app/milestones');
    expect(milestoneWebUrl(gitea, 12)).toBe('http://gitea.lan:3000/besitzer/app/milestone/12');
  });
});

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, ...init });

/** Fake-fetch, das je nach URL antwortet und alle Aufrufe mitschreibt. */
function fakeFetch(routes: Record<string, () => Response>) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    const hit = Object.keys(routes).find((k) => u.startsWith(k));
    if (!hit) throw new Error(`unerwartet: ${u}`);
    return routes[hit]();
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('fetchRepo', () => {
  const gh = parseRepoUrl('octo/x')!;

  it('liest GitHub: Eckdaten und Meilensteine in Roadmap-Reihenfolge', async () => {
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones?state=all&per_page=100&page=1': () =>
        json([
          { number: 3, title: 'Ohne Datum', state: 'open', open_issues: 2 },
          {
            number: 1,
            title: ' Release 1 ',
            state: 'closed',
            closed_at: '2026-11-20T10:00:00Z',
            due_on: '2026-11-15T00:00:00Z',
          },
          { number: 2, title: 'Beta', state: 'open', due_on: '2026-12-24T00:00:00Z' },
          { number: 4, title: '', state: 'open' },
        ]),
      'https://api.github.com/repos/octo/x': () =>
        json({ pushed_at: '2026-11-30T08:00:00Z', archived: false, open_issues_count: 7 }),
    });
    const r = await fetchRepo(gh, f);
    expect(r).toMatchObject({
      archived: false,
      openIssues: 7,
      pushedAt: Date.parse('2026-11-30T08:00:00Z'),
    });
    expect(r.milestones.map((m) => [m.remote, m.t, m.done])).toEqual([
      [1, 'Release 1', true],
      [2, 'Beta', false],
      [3, 'Ohne Datum', false],
    ]);
    expect(r.milestones[0].doneAt).toBe(Date.parse('2026-11-20T10:00:00Z'));
    expect(r.milestones[2].openIssues).toBe(2);
    expect(f).toHaveBeenCalledTimes(2);
    // Nie den 60-Sekunden-Cache von GitHub nutzen, sonst fehlen frische Änderungen.
    for (const [, init] of f.mock.calls) expect(init).toMatchObject({ cache: 'no-cache' });
  });

  it('liest Gitea über /api/v1 und blättert durch volle Seiten', async () => {
    const r0 = parseRepoUrl('http://gitea.lan:3000/besitzer/app')!;
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: from + i, title: `M${from + i}`, state: 'open' }));
    const base = 'http://gitea.lan:3000/api/v1/repos/besitzer/app';
    const f = fakeFetch({
      [`${base}/milestones?state=all&limit=50&page=1`]: () => json(page(1, 50)),
      [`${base}/milestones?state=all&limit=50&page=2`]: () => json(page(51, 3)),
      [base]: () => json({ updated_at: '2026-11-01T00:00:00Z', archived: true }),
    });
    const r = await fetchRepo(r0, f);
    expect(r.milestones).toHaveLength(53);
    expect(r.archived).toBe(true);
    expect(r.pushedAt).toBe(Date.parse('2026-11-01T00:00:00Z'));
  });

  it('meldet private oder fehlende Repos verständlich', async () => {
    const f = fakeFetch({ 'https://api.github.com/': () => new Response('{}', { status: 404 }) });
    await expect(fetchRepo(gh, f)).rejects.toThrow('octo/x nicht gefunden');
  });

  it('erkennt das GitHub-Limit', async () => {
    const f = fakeFetch({
      'https://api.github.com/': () =>
        new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
    });
    await expect(fetchRepo(gh, f)).rejects.toThrow('GitHub-Limit erreicht');
  });

  it('weist bei Gitea ohne Verbindung auf CORS hin', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const err = await fetchRepo(parseRepoUrl('http://gitea.lan:3000/a/b')!, f).catch((e) => e);
    expect(err).toBeInstanceOf(RepoError);
    expect(err.message).toContain('gitea.lan:3000');
    expect(err.message).toContain('CORS');
  });
});

describe('mit Token', () => {
  const gh = parseRepoUrl('octo/x')!;
  const gitea = parseRepoUrl('http://gitea.lan:3000/besitzer/app')!;

  it('schickt den Token als Bearer (GitHub) bzw. token (Gitea) mit', async () => {
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones': () => json([]),
      'https://api.github.com/repos/octo/x': () => json({}),
      'http://gitea.lan:3000/api/v1/repos/besitzer/app/milestones': () => json([]),
      'http://gitea.lan:3000/api/v1/repos/besitzer/app': () => json({}),
    });
    await fetchRepo(gh, f, 'ghp_1');
    await fetchRepo(gitea, f, 'tea_1');
    const auth = f.mock.calls.map(([, init]) => (init as RequestInit).headers);
    expect(auth[0]).toMatchObject({ Authorization: 'Bearer ghp_1' });
    expect(auth[2]).toMatchObject({ Authorization: 'token tea_1' });
  });

  it('schickt ohne Token keine Anmeldung', async () => {
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones': () => json([]),
      'https://api.github.com/repos/octo/x': () => json({}),
    });
    await fetchRepo(gh, f);
    for (const [, init] of f.mock.calls) {
      expect((init as RequestInit).headers).not.toHaveProperty('Authorization');
    }
  });

  it('schließt einen Meilenstein per PATCH und liest die Antwort', async () => {
    const f = fakeFetch({
      'https://api.github.com/repos/octo/x/milestones/7': () =>
        json({ number: 7, title: 'Beta', state: 'closed', closed_at: '2026-12-01T10:00:00Z' }),
    });
    const m = await setRemoteDone(gh, 7, true, 'ghp_1', f);
    expect(m).toMatchObject({ remote: 7, t: 'Beta', done: true });
    expect(m.doneAt).toBe(Date.parse('2026-12-01T10:00:00Z'));
    const [, init] = f.mock.calls[0];
    expect(init).toMatchObject({ method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
  });

  it('legt einen Meilenstein per POST an (Gitea: Kennung aus id)', async () => {
    const f = fakeFetch({
      'http://gitea.lan:3000/api/v1/repos/besitzer/app/milestones': () =>
        json({ id: 12, title: 'Neu', state: 'open', open_issues: 0 }),
    });
    const m = await createRemoteMilestone(gitea, 'Neu', 'tea_1', f);
    expect(m).toMatchObject({ remote: 12, t: 'Neu', done: false });
    expect(f.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ title: 'Neu' }),
    });
  });

  it('prüft den Token über /user', async () => {
    const f = fakeFetch({
      'https://api.github.com/user': () => json({ login: 'octocat' }),
      'http://gitea.lan:3000/api/v1/user': () => json({ login: 'besitzer' }),
    });
    expect(await tokenOwner(gh, 'ghp_1', f)).toBe('octocat');
    expect(await tokenOwner(gitea, 'tea_1', f)).toBe('besitzer');
  });

  it('erklärt ungültige Tokens und fehlende Rechte', async () => {
    const status = (n: number) =>
      fakeFetch({ 'https://api.github.com/': () => new Response('{}', { status: n }) });
    await expect(tokenOwner(gh, 'alt', status(401))).rejects.toThrow('gilt nicht');
    await expect(setRemoteDone(gh, 1, true, 't', status(403))).rejects.toThrow('darf das');
    await expect(fetchRepo(gh, status(404), 't')).rejects.toThrow('keinen Zugriff');
    await expect(fetchRepo(gh, status(404))).rejects.toThrow('Token');
  });
});
