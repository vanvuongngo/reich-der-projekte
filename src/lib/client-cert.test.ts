import { describe, expect, it, vi } from 'vitest';

import type { ClientCert, Invoke } from './client-cert';
import { CertError, certRejected, createSyncFetch, importMessage } from './client-cert';
import { CloudError, checkServer } from './cloud';

const CERT: ClientCert = {
  origin: 'https://sync.example.org',
  subject: 'CN=geraet-1',
  issuer: 'CN=Reich CA',
};

const plainFetch = () => vi.fn(async () => new Response('base'));

describe('createSyncFetch', () => {
  it('schickt Abrufe an die Adresse des Zertifikats über sync_fetch', async () => {
    const reply = {
      status: 200,
      headers: [['content-type', 'application/json']],
      body: '{"ok":true}',
    };
    const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
    const invoke = (async (cmd: string, args?: Record<string, unknown>) => {
      calls.push({ cmd, args });
      return reply;
    }) as Invoke;
    const base = plainFetch();
    const f = createSyncFetch(invoke, async () => CERT, base);

    const res = await f('https://sync.example.org/v1/realm/abc', {
      method: 'PUT',
      headers: { 'Authorization': 'Bearer t', 'Content-Type': 'application/json' },
      body: '{"data":"x"}',
    });
    expect(base).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual({ ok: true });
    expect(calls).toEqual([
      {
        cmd: 'sync_fetch',
        args: {
          url: 'https://sync.example.org/v1/realm/abc',
          method: 'PUT',
          headers: [
            ['authorization', 'Bearer t'],
            ['content-type', 'application/json'],
          ],
          body: '{"data":"x"}',
        },
      },
    ]);
  });

  it('nimmt für andere Adressen und ohne Zertifikat das normale fetch', async () => {
    const base = plainFetch();
    const calls: string[] = [];
    const invoke = (async (cmd: string) => {
      calls.push(cmd);
    }) as Invoke;
    const withCert = createSyncFetch(invoke, async () => CERT, base);
    await withCert('https://sync.example.org.evil.test/v1/health');
    await withCert('https://github.com/api');
    await withCert('http://sync.example.org/v1/health');
    const without = createSyncFetch(invoke, async () => null, base);
    await without('https://sync.example.org/v1/health');
    expect(calls).toEqual([]);
    expect(base).toHaveBeenCalledTimes(4);
  });

  it('meldet Fehler aus Rust mit Code', async () => {
    const base = plainFetch();
    const invoke = (async () => {
      throw 'CERT_REJECTED: der Dienst lehnt das Client-Zertifikat ab';
    }) as Invoke;
    const f = createSyncFetch(invoke, async () => CERT, base);
    const e = await f('https://sync.example.org/v1/health').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CertError);
    expect((e as CertError).code).toBe('CERT_REJECTED');
    expect(certRejected(e)).toBe(true);
    expect(certRejected(new TypeError('Failed to fetch'))).toBe(false);
  });

  it('Antworten ohne Inhalt (204) gehen', async () => {
    const invoke = (async () => ({ status: 204, headers: [], body: '' })) as Invoke;
    const f = createSyncFetch(invoke, async () => CERT, fetch);
    expect((await f('https://sync.example.org/x')).status).toBe(204);
  });
});

describe('Abgleich-Dienst hinter mTLS', () => {
  it('abgelehntes Zertifikat ergibt eine eigene Meldung', async () => {
    const f = (async () => {
      throw new CertError('CERT_REJECTED', 'abgelehnt');
    }) as typeof fetch;
    const e = await checkServer('https://sync.example.org/', f).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CloudError);
    expect((e as Error).message).toMatch(/Client-Zertifikat/);
  });

  it('erkennt die 400-Seite von nginx ohne Zertifikat', async () => {
    const f = (async () =>
      new Response(
        '<html><head><title>400 No required SSL certificate was sent</title></head></html>',
        { status: 400, headers: { 'Content-Type': 'text/html' } }
      )) as typeof fetch;
    const e = await checkServer('https://sync.example.org/', f).catch((x: unknown) => x);
    expect((e as Error).message).toMatch(/Client-Zertifikat/);
  });

  it('ohne Netz bleibt es bei „nicht erreichbar“', async () => {
    const f = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    const e = await checkServer('https://sync.example.org/', f).catch((x: unknown) => x);
    expect((e as Error).message).toMatch(/nicht erreichbar/);
  });
});

describe('importMessage', () => {
  it('übersetzt die Fehler beim Import', () => {
    expect(importMessage(new CertError('BAD_FILE', 'Datei oder Passwort passt nicht'))).toMatch(
      /Passwort richtig/
    );
    expect(importMessage(new CertError('FORBIDDEN', 'nur https'))).toMatch(/https:\/\//);
    expect(importMessage('Kein sicherer Speicher auf diesem Gerät')).toMatch(/nicht speichern/);
  });
});
