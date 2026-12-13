import { $, component$, useSignal, useStore, useVisibleTask$ } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import { setView } from '../lib/actions';
import type { Box } from '../lib/tour';
import { markTourSeen, placeBubble } from '../lib/tour';

/** Die Anleitung läuft, solange `step` >= 0 ist. */
export interface TourState {
  step: number;
}

interface Step {
  /** Wert von `data-tour` am hervorgehobenen Element; ohne: Blase in der Mitte. */
  target?: string;
  title: string;
  text: string;
  /** Vor dem Anzeigen, z. B. das Formular zum Gründen öffnen. */
  view?: 'neu';
}

const STEPS: Step[] = [
  {
    title: 'Willkommen im Reich der Projekte',
    text: 'Jedes Nebenprojekt wird eine Stadt auf der Karte. Sie wächst mit jedem erledigten Meilenstein. Diese kurze Anleitung zeigt dir, wie du anfängst.',
  },
  {
    target: 'gruenden',
    title: 'Hier gründest du eine Stadt',
    text: 'Unter „+ Gründen“ legst du für jedes Projekt eine Stadt an: Name, Provinz, Status und erste Meilensteine.',
  },
  {
    target: 'repo',
    view: 'neu',
    title: 'Repository angeben (optional)',
    text: 'Liegt dein Projekt auf GitHub oder Gitea, gib die Adresse ein und tippe auf „Prüfen“. Der Name des Repos wird dann als Projektname übernommen, und seine Meilensteine können mitkommen.',
  },
  {
    target: 'name',
    view: 'neu',
    title: 'Der Name gehört dir',
    text: 'Auch wenn er aus dem Repo kommt: Den Namen kannst du hier vor dem Gründen ändern und später jederzeit in der Stadt. Ohne Repo trägst du ihn einfach selbst ein.',
  },
  {
    target: 'filter',
    title: 'Nur aktive Städte zeigen',
    text: 'Ein Tipp auf „Aktive Fronten“ oben blendet auf der Karte alle Städte aus, an denen du gerade nicht arbeitest. Noch ein Tipp zeigt wieder alle. Dasselbe geht im Ratssaal über Kanzlerin Vera.',
  },
  {
    target: 'privat',
    title: 'Alles bleibt in deinem Browser',
    text: 'Was du anlegst und änderst, wird nur in diesem Browser gespeichert. Es gibt kein Konto und keinen Server, der mitliest: Dein Reich bleibt privat. Zur Sicherung kannst du es als Datei exportieren.',
  },
  {
    target: 'p2p',
    title: 'Mit Gerät abgleichen (P2P)',
    text: 'Verbindet zwei Geräte direkt miteinander, ohne Server dazwischen. Beide sind dabei gleichzeitig offen, ihr tauscht einen Code per QR-Code oder Kopieren aus. Danach haben beide denselben Stand.',
  },
  {
    target: 'dienst',
    title: 'Abgleich-Dienst',
    text: 'Für unterwegs, wenn deine Geräte nicht gleichzeitig online sind. Dein Reich liegt dort Ende-zu-Ende verschlüsselt, der Dienst sieht nie den Inhalt. Du brauchst dafür die Adresse und Zugangscode eines Dienstes.',
  },
  {
    target: 'anleitung',
    title: 'Bereit',
    text: 'Diese Anleitung findest du jederzeit wieder unter „Anleitung“. Viel Erfolg beim Aufbau deines Reichs!',
  },
];

/** Schritt für Schritt durch die ersten Handgriffe; jederzeit zu überspringen. */
export const Tour = component$<{ state: RealmState; tour: TourState }>(({ state, tour }) => {
  const bubble = useSignal<HTMLElement>();
  const primary = useSignal<HTMLButtonElement>();
  const pos = useStore({ x: 0, y: 0, ready: false, spot: null as Box | null });

  const end = $((found: boolean) => {
    markTourSeen();
    tour.step = -1;
    if (found) setView(state, 'neu');
  });

  const go = $((step: number) => {
    pos.ready = false;
    // Ansicht gleich mitwechseln, damit das Ziel zusammen mit dem Schritt erscheint.
    const view = STEPS[step]?.view;
    if (view && state.view !== view) setView(state, view);
    tour.step = step;
  });

  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(
    ({ track, cleanup }) => {
      const i = track(() => tour.step);
      const step = STEPS[i] as Step | undefined;
      if (!step) return;
      if (step.view && state.view !== step.view) setView(state, step.view);

      const find = () =>
        step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
      const measure = () => {
        const el = find();
        const r = el?.getBoundingClientRect();
        // Unsichtbar (z. B. ausgeblendet): Blase in die Mitte statt auf eine leere Stelle.
        const spot = r && r.width > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
        const b = bubble.value;
        if (!b) return;
        const view = { w: window.innerWidth, h: window.innerHeight };
        const p = placeBubble(spot, { w: b.offsetWidth, h: b.offsetHeight }, view);
        pos.spot = spot;
        pos.x = p.x;
        pos.y = p.y;
        pos.ready = true;
      };

      // Erst nach dem Rendern: Das Formular zum Gründen steht dann im DOM. Fehlt das Ziel noch,
      // ein paar Bilder lang warten, dann eben ohne Hervorhebung.
      let raf = 0;
      let tries = 0;
      const show = () => {
        if (step.target && !find() && ++tries < 30) {
          raf = requestAnimationFrame(show);
          return;
        }
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        // Auf dem Handy liegt manches weiter unten: dorthin scrollen, dann messen.
        find()?.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
        measure();
        primary.value?.focus({ preventScroll: true });
        if (!calm) bubble.value?.animate([{ opacity: 0 }, { opacity: 1 }], 160);
      };
      raf = requestAnimationFrame(show);
      window.addEventListener('resize', measure);
      window.addEventListener('scroll', measure, true);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') void end(false);
      };
      window.addEventListener('keydown', onKey);
      cleanup(() => {
        cancelAnimationFrame(raf);
        window.removeEventListener('resize', measure);
        window.removeEventListener('scroll', measure, true);
        window.removeEventListener('keydown', onKey);
      });
    },
    // Die Anleitung selbst hat keine Fläche (alles fixed), sichtbar würde sie also nie.
    { strategy: 'document-ready' }
  );

  const step = STEPS[tour.step] as Step | undefined;
  if (!step) return null;
  const last = tour.step === STEPS.length - 1;
  const s = pos.spot;

  return (
    <div class="tour">
      {/* Fängt Klicks ab, damit nichts nebenher passiert; dunkelt nur ohne Hervorhebung ab. */}
      <div class={['tour-veil', { dim: !s }]} />
      {s && (
        <div
          class="tour-spot"
          style={{
            left: `${s.x - 6}px`,
            top: `${s.y - 6}px`,
            width: `${s.w + 12}px`,
            height: `${s.h + 12}px`,
          }}
        />
      )}
      <div
        ref={bubble}
        class="tour-bubble"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          visibility: pos.ready ? 'visible' : 'hidden',
        }}
      >
        <p class="tour-count">
          Schritt {tour.step + 1} von {STEPS.length}
        </p>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-text">{step.text}</p>
        <div class="row between">
          {last ? (
            <span />
          ) : (
            <button class="btn ghost sm" type="button" onClick$={() => end(false)}>
              {tour.step === 0 ? 'Überspringen, ich kenne mich aus' : 'Überspringen'}
            </button>
          )}
          <span class="row">
            {tour.step > 0 && (
              <button class="btn ghost sm" type="button" onClick$={() => go(tour.step - 1)}>
                Zurück
              </button>
            )}
            <button
              ref={primary}
              class="btn sm"
              type="button"
              onClick$={() => (last ? end(true) : go(tour.step + 1))}
            >
              {last ? 'Erste Stadt gründen' : tour.step === 0 ? 'Los geht’s' : 'Weiter'}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
});
