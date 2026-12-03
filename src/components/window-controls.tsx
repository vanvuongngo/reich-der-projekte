import type { NoSerialize } from '@qwik.dev/core';
import { $, component$, noSerialize, useSignal, useVisibleTask$ } from '@qwik.dev/core';
import type { Window } from '@tauri-apps/api/window';

/** Läuft die Seite in der Tauri-Desktop-App? Im Browser gibt es dieses Objekt nicht. */
const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Fenster-Knöpfe für die Desktop-App: Vollbild ⇄ Fenster und Schließen.
 * Im Browser wird nichts angezeigt. Esc verlässt den Vollbildmodus.
 */
export const WindowControls = component$(() => {
  const desktop = useSignal(false);
  const full = useSignal(false);
  // Fenster-Objekt aus @tauri-apps/api, einmal beim Start geladen (nicht serialisierbar).
  const win = useSignal<NoSerialize<Window>>();

  // Den gemerkten Zustand umschalten statt vorher nachzufragen: ein IPC-Aufruf statt zwei.
  const setFull = $(async (next: boolean) => {
    if (!win.value) return;
    full.value = next;
    await win.value.setFullscreen(next);
  });

  const close = $(() => win.value?.close());

  // eslint-disable-next-line qwik/no-use-visible-task -- Tauri gibt es nur im Client
  useVisibleTask$(
    async ({ cleanup }) => {
      if (!inTauri()) return;
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const w = getCurrentWindow();
      win.value = noSerialize(w);
      full.value = await w.isFullscreen();
      desktop.value = true;

      // Während eines Wechsels feuert resize viele Male: erst nachfragen, wenn es ruhig ist.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const unlisten = await w.onResized(() => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          full.value = await w.isFullscreen();
        }, 250);
      });
      const onKey = (e: KeyboardEvent) => {
        // Esc schließt zuerst offene Dialoge; nur ohne Dialog den Vollbildmodus verlassen.
        if (e.key !== 'Escape' || !full.value || document.querySelector('dialog[open]')) return;
        full.value = false;
        w.setFullscreen(false);
      };
      window.addEventListener('keydown', onKey);
      cleanup(() => {
        clearTimeout(timer);
        unlisten();
        window.removeEventListener('keydown', onKey);
      });
      // Ohne Tauri rendert die Komponente nichts, also gibt es kein Element zum Beobachten.
    },
    { strategy: 'document-ready' }
  );

  if (!desktop.value) return null;
  return (
    <div class="winctl">
      <button
        type="button"
        onClick$={() => setFull(!full.value)}
        title={full.value ? 'Fenstermodus (Esc)' : 'Vollbild'}
        aria-label={full.value ? 'Fenstermodus' : 'Vollbild'}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d={
              full.value
                ? 'M6 1v5H1M10 1v5h5M6 15v-5H1M10 15v-5h5'
                : 'M1 6V1h5M15 6V1h-5M1 10v5h5M15 10v5h-5'
            }
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
          />
        </svg>
      </button>
      {/* Im Fenstermodus hat die Titelleiste ihren eigenen Schließen-Knopf. */}
      {full.value && (
        <button
          type="button"
          class="close"
          onClick$={close}
          title="Schließen"
          aria-label="Schließen"
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.6" />
          </svg>
        </button>
      )}
    </div>
  );
});
