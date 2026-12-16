/**
 * Link nach draußen (Repo, Meilensteine, Token-Seiten). Im Browser ein neuer Tab. In der
 * Desktop-App würde ein Link die App selbst wegnavigieren oder ins Leere gehen, dort öffnet ihn
 * der Befehl `open_link` im Browser des Systems (src-tauri/src/open_link.rs).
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

/** Ereignis am window mit einer Meldung als `detail`, die das Reich als Hinweis zeigt. */
export const LINK_FAILED = 'reich-link-fehlgeschlagen';

/**
 * Öffnet eine Adresse im Browser des Systems (nur Desktop-App). Klappt das nicht, sagt die App es,
 * statt dass der Klick einfach nichts tut (#75).
 */
export async function openExternal(href: string) {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_link', { url: href });
  } catch (e) {
    const why = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
    window.dispatchEvent(new CustomEvent(LINK_FAILED, { detail: `${why}. Adresse: ${href}` }));
  }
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
