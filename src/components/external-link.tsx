/**
 * Link nach draußen (Repo, Meilensteine, Token-Seiten). Im Browser ein neuer Tab. In der
 * Desktop-App würde ein Link die App selbst wegnavigieren oder ins Leere gehen, dort öffnet ihn
 * das opener-Plugin im Browser des Systems.
 */
import { $, Slot, component$, sync$ } from '@qwik.dev/core';

const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Muss synchron laufen, sonst folgt der Klick schon dem Link. Erst hier, nicht beim Rendern
 * entscheiden: Teile der Seite sind beim Bauen vorgerendert, ohne zu wissen, ob Tauri läuft.
 */
const stayInApp = sync$((e: MouseEvent) => {
  if ('__TAURI_INTERNALS__' in window) e.preventDefault();
});

/** Öffnet eine Adresse im Browser des Systems (nur Desktop-App). */
export async function openExternal(href: string) {
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(href);
}

export const ExternalLink = component$<{
  'href': string;
  'class'?: string;
  'title'?: string;
  'aria-label'?: string;
}>((props) => {
  return (
    <a
      href={props.href}
      class={props.class}
      title={props.title}
      aria-label={props['aria-label']}
      target="_blank"
      rel="noopener noreferrer"
      onClick$={[
        stayInApp,
        $(async () => {
          if (inTauri()) await openExternal(props.href);
        }),
      ]}
    >
      <Slot />
    </a>
  );
});
