import type { NoSerialize } from '@qwik.dev/core';
import { $, component$, noSerialize, useSignal, useVisibleTask$ } from '@qwik.dev/core';
import type { Update } from '@tauri-apps/plugin-updater';

import { inMobileApp, inTauri } from '../lib/platform';

type Status = 'idle' | 'checking' | 'current' | 'available' | 'loading' | 'error' | 'off';

/**
 * Versionsnummer der Desktop-App und, wenn das neueste GitHub-Release eine neuere Version hat,
 * ein Knopf zum Aktualisieren. Sucht einmal beim Start; ein Klick auf die Version sucht erneut.
 * Ohne Update-Schlüssel beim Bauen (lokale Builds) gibt es den Updater nicht, dann nur die Version.
 * Im Browser und auf dem Handy wird nichts angezeigt: Dort gibt es keinen Updater (Updates kommen
 * über Store bzw. APK), und auf dem schmalen Bildschirm kostete die Version eine ganze Zeile.
 */
export const AppVersion = component$(() => {
  const version = useSignal('');
  const status = useSignal<Status>('idle');
  const progress = useSignal(0);
  const message = useSignal('');
  const update = useSignal<NoSerialize<Update>>();

  const check = $(async (quiet: boolean) => {
    if (status.value === 'checking' || status.value === 'loading' || status.value === 'off') return;
    status.value = 'checking';
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const found = await check();
      update.value = found ? noSerialize(found) : undefined;
      status.value = found ? 'available' : 'current';
      message.value = found ? '' : 'Du hast die neueste Version.';
    } catch (e) {
      const text = String(e);
      // Updater nicht eingebaut (lokaler Build ohne Schlüssel): still nur die Version zeigen.
      if (/plugin.*not found|not allowed/i.test(text)) {
        status.value = 'off';
        return;
      }
      status.value = quiet ? 'idle' : 'error';
      message.value = `Suche nach Updates fehlgeschlagen: ${text}`;
    }
  });

  const install = $(async () => {
    const u = update.value;
    if (!u || status.value === 'loading') return;
    status.value = 'loading';
    progress.value = 0;
    try {
      let total = 0;
      let done = 0;
      await u.downloadAndInstall((ev) => {
        if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
        else if (ev.event === 'Progress') {
          done += ev.data.chunkLength;
          if (total) progress.value = Math.min(100, Math.round((done / total) * 100));
        }
      });
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (e) {
      status.value = 'error';
      message.value = `Update fehlgeschlagen: ${String(e)}`;
    }
  });

  // eslint-disable-next-line qwik/no-use-visible-task -- Tauri gibt es nur im Client
  useVisibleTask$(
    async () => {
      if (!inTauri() || inMobileApp()) return;
      const { getVersion } = await import('@tauri-apps/api/app');
      version.value = await getVersion();
      await check(true);
    },
    { strategy: 'document-ready' }
  );

  if (!version.value) return null;
  const u = update.value;
  const s = status.value;
  return (
    <div class="appver" role="status">
      <button
        type="button"
        class="ver"
        disabled={s === 'off' || s === 'checking' || s === 'loading'}
        onClick$={() => check(false)}
        title={
          s === 'off'
            ? `Version ${version.value}`
            : s === 'checking'
              ? 'Suche nach Updates …'
              : message.value || 'Nach Updates suchen'
        }
      >
        v{version.value}
        {s === 'error' && <span aria-hidden="true"> !</span>}
      </button>
      {u && (s === 'available' || s === 'loading') && (
        <button
          type="button"
          class="upd"
          disabled={s === 'loading'}
          onClick$={install}
          title={
            s === 'loading'
              ? 'Lädt die neue Version, danach startet die App neu.'
              : `Version ${u.version} herunterladen und neu starten` +
                (u.body ? `\n\n${u.body.slice(0, 500)}` : '')
          }
        >
          {s === 'loading' ? `Lädt … ${progress.value} %` : `Update auf ${u.version}`}
        </button>
      )}
    </div>
  );
});
