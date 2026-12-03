/** @jsxImportSource @qwik.dev/core */
import type { JSXOutput } from '@qwik.dev/core';

/**
 * Porträts der Berater als kleine Inline-SVGs (Flat-Stil, 64×64).
 * Keine Bilddateien: nichts nachzuladen, gestochen scharf in jeder Größe.
 */

const SKIN = '#f0c9a6';
const SKIN_SHADE = '#d9a982';
const INK = '#1d1410';

/** Gesicht mit Augen, Brauen, Nase und Mund; Haare und Kleidung kommen je Berater dazu. */
const Face = (p: {
  brow?: string;
  mouth?: string;
  lips?: string;
  heavyBrow?: boolean;
  lashes?: boolean;
  blush?: boolean;
}) => (
  <>
    <rect x="27" y="36" width="10" height="12" rx="3" fill={SKIN_SHADE} />
    <ellipse cx="32" cy="27" rx="11" ry="13" fill={SKIN} />
    <path
      d="M27.5 23.5q-2-1.2-4 0M40.5 23.5q-2-1.2-4 0"
      stroke={p.brow ?? INK}
      stroke-width={p.heavyBrow ? 2 : 1.2}
      stroke-linecap="round"
      fill="none"
    />
    <circle cx="27.6" cy="27" r="1.3" fill={INK} />
    <circle cx="36.4" cy="27" r="1.3" fill={INK} />
    {p.lashes && (
      <path
        d="M25.4 26.6q2.2-2 4.4 0l.5-.4M38.6 26.6q-2.2-2-4.4 0l-.5-.4"
        stroke={INK}
        stroke-width="1"
        fill="none"
        stroke-linecap="round"
      />
    )}
    {p.blush && (
      <>
        <circle cx="25" cy="31.5" r="2.2" fill="#e8907e" opacity="0.35" />
        <circle cx="39" cy="31.5" r="2.2" fill="#e8907e" opacity="0.35" />
      </>
    )}
    <path d="M32 28.5l-1.2 4h2.2" stroke={SKIN_SHADE} stroke-width="1" fill="none" />
    {p.lips ? (
      <>
        <path d="M28.2 35q1.9-1.4 3.8-.4 1.9-1 3.8.4-1.9 2.9-3.8 2.9T28.2 35z" fill={p.lips} />
        <path d="M28.6 35.2q3.4.7 6.8 0" stroke="#8e1f28" stroke-width="0.5" fill="none" />
      </>
    ) : (
      <path
        d={p.mouth ?? 'M29 35q3 2 6 0'}
        stroke="#8a4b3a"
        stroke-width="1.2"
        stroke-linecap="round"
        fill="none"
      />
    )}
  </>
);

/** Kanzlerin Vera: Mitte zwanzig, dunkler Dutt, weiße luftige Bluse, feine Goldkette. */
const Vera = () => (
  <>
    <ellipse cx="32" cy="26" rx="13.5" ry="15" fill="#3b2417" />
    <circle cx="32" cy="11.5" r="5.5" fill="#3b2417" />
    <path
      d="M-8 64c2-10 15-15.5 35-16.5h10c20 1 33 6.5 35 16.5z"
      fill="#f6f3ec"
      stroke="#d9d4c8"
      stroke-width="0.8"
    />
    <path d="M13 56q3 3 2 8M51 56q-3 3-2 8" stroke="#d9d4c8" stroke-width="0.8" fill="none" />
    <Face brow="#3b2417" mouth="M29 34.8q3 2.4 6 0" lashes blush />
    <path d="M27 47.5l5 7.5 5-7.5" fill={SKIN} />
    <path
      d="M24.5 47.2q2.5 4 2.5 0.3M39.5 47.2q-2.5 4-2.5 0.3M27 47.5q5 9 10 0"
      stroke="#d9d4c8"
      stroke-width="0.9"
      fill="none"
    />
    <path d="M28.2 49.5q3.8 4.2 7.6 0" stroke="#e3b04b" stroke-width="0.8" fill="none" />
    <circle cx="32" cy="53.6" r="1" fill="#e3b04b" />
    <path d="M21 22q4-9 11-9t11 9q-6-4-11-3.5T21 22z" fill="#3b2417" />
  </>
);

/** Marschall Odo: Uniform mit goldenen Epauletten, grauer Schnurrbart. */
const Odo = () => (
  <>
    <path d="M-8 64c2-10 16-16 34-17h12c18 1 32 7 34 17z" fill="#7a1f24" />
    <rect x="8" y="49" width="13" height="4" rx="2" fill="#e3b04b" />
    <rect x="43" y="49" width="13" height="4" rx="2" fill="#e3b04b" />
    <path d="M26 46h12v5H26z" fill="#5c161a" />
    <circle cx="32" cy="56" r="1.2" fill="#e3b04b" />
    <circle cx="32" cy="61" r="1.2" fill="#e3b04b" />
    <Face brow="#6d6a66" heavyBrow mouth="M29.5 36.6q2.5 1 5 0" />
    <path d="M26.5 32.6q5.5-3 11 0q-1.5 1.8-5.5.9t-5.5-.9z" fill="#8f8a84" />
    <path d="M21 24q1-11 11-11t11 11q-3-5-11-5t-11 5z" fill="#8f8a84" />
  </>
);

/** Gelehrte Ilka: langes blondes Haar, goldene Brille, roter Lippenstift, elegantes Oberteil. */
const Ilka = () => (
  <>
    <path
      d="M18 26q0-16 14-16t14 16v20q2 3-1 6-3 2-5-1-4 3-8 0-4 3-8 0-2 3-5 1-3-3-1-6z"
      fill="#e8c46a"
    />
    <path d="M-8 64c2-10 15-15.5 35-16.5h10c20 1 33 6.5 35 16.5z" fill="#5a1f3a" />
    <path d="M27 47.5q5 6 10 0" fill={SKIN} />
    <Face brow="#b8913f" lips="#c2303a" lashes blush />
    <circle cx="27.6" cy="27" r="3.6" fill="none" stroke="#e3b04b" stroke-width="0.9" />
    <circle cx="36.4" cy="27" r="3.6" fill="none" stroke="#e3b04b" stroke-width="0.9" />
    <path d="M31.2 26.6h1.6" stroke="#e3b04b" stroke-width="0.9" />
    <circle cx="21.2" cy="31.5" r="1.1" fill="#e3b04b" />
    <circle cx="42.8" cy="31.5" r="1.1" fill="#e3b04b" />
    <path d="M20.5 24q2-12 13-11.5 8 .5 10.5 9-5-6-12-4.5-6 1.5-11.5 7z" fill="#f2d27e" />
    <path d="M19 27q-2 16 2 26q3-6 2-18zM45 27q2 16-2 26q-3-6-2-18z" fill="#e8c46a" />
  </>
);

/** Schatzmeister Ben: älterer Bodybuilder, breiter Nacken, Anzug mit roter Krawatte. */
const Ben = () => (
  <>
    <path d="M-10 64c1-12 17-19 33-20h18c16 1 32 8 33 20z" fill="#1e2a44" />
    <path d="M23 44l9 14-6 6H14zM41 44l-9 14 6 6h12z" fill="#16203a" />
    <path d="M26 44l6 13 6-13z" fill="#f2f2f2" />
    <path d="M31 46.5h2l1.2 9.5-2.2 3-2.2-3z" fill="#b3262e" />
    <rect x="24.5" y="35" width="15" height="11" rx="4" fill={SKIN_SHADE} />
    <path d="M21 27q0-14 11-14t11 14v4q0 9-11 10t-11-10z" fill={SKIN} />
    <path
      d="M27.5 23.5q-2-1.2-4 0M40.5 23.5q-2-1.2-4 0"
      stroke="#9b968f"
      stroke-width="2.2"
      stroke-linecap="round"
      fill="none"
    />
    <circle cx="27.6" cy="27" r="1.3" fill={INK} />
    <circle cx="36.4" cy="27" r="1.3" fill={INK} />
    <path d="M32 28.5l-1.2 4h2.2" stroke={SKIN_SHADE} stroke-width="1" fill="none" />
    <path d="M23 31q1 9 9 9.5t9-9.5q-2 5-9 5t-9-5z" fill="#b9b4ad" />
    <path d="M29 35.5h6" stroke="#8a4b3a" stroke-width="1.2" stroke-linecap="round" />
    <path d="M21.5 22q0-8 10.5-8.5t10.5 8.5q-4-3.5-10.5-3.5t-10.5 3.5z" fill="#c8c4be" />
    <circle cx="20.6" cy="28" r="2" fill={SKIN_SHADE} />
    <circle cx="43.4" cy="28" r="2" fill={SKIN_SHADE} />
  </>
);

/** Späherin Mina: grüner Kapuzenumhang, dunkles kurzes Haar. */
const Mina = () => (
  <>
    <path d="M14 30q0-21 18-21t18 21v34H14z" fill="#2f5a3a" />
    <path d="M-8 64c2-10 15-15 35-16h10c20 1 33 6 35 16z" fill="#244a2f" />
    <path d="M26 46.5l6 6 6-6" stroke="#c9a24a" stroke-width="1.4" fill="none" />
    <Face brow="#2a1d16" mouth="M29.3 35.2q2.7 1.6 5.4 0" />
    <path d="M21 25q1-11 11-11t11 11q-5-3-8-2.5-2 2.5-6 2.5t-8 0z" fill="#2a1d16" />
    <path d="M19 30q0-17 13-17t13 17" stroke="#3c7149" stroke-width="2" fill="none" />
  </>
);

const DRAWINGS: Record<string, () => JSXOutput> = {
  fokus: Vera,
  momentum: Odo,
  ziel: Ilka,
  bilanz: Ben,
  ideen: Mina,
};

/** Dateinamen der eigenen Bilder je Berater, z. B. src/assets/portraits/vera.webp. */
const PHOTO_NAMES: Record<string, string> = {
  fokus: 'vera',
  momentum: 'odo',
  ziel: 'ilka',
  bilanz: 'ben',
  ideen: 'mina',
};

/**
 * Eigene Bilder aus src/assets/portraits/. Vite bindet nur vorhandene Dateien ein
 * und hängt einen Hash an den Namen (lange cachebar).
 */
const PHOTOS = import.meta.glob<string>('../assets/portraits/*.{webp,avif,jpg,jpeg,png}', {
  eager: true,
  query: '?url',
  import: 'default',
});

export function photoUrl(k: string): string | undefined {
  const name = PHOTO_NAMES[k];
  if (!name) return undefined;

  const hit = Object.keys(PHOTOS).find((path) => path.split('/').pop()!.split('.')[0] === name);

  if (!hit) return undefined;

  const url = PHOTOS[hit];
  const base = import.meta.env.BASE_URL;

  // Absolute URLs und bereits korrekt präfixierte URLs nicht verändern.
  if (/^https?:\/\//.test(url) || url.startsWith(base)) {
    return url;
  }

  return `${base.replace(/\/?$/, '/')}${url.replace(/^\/+/, '')}`;
}

/**
 * Porträt für einen Berater: das eigene Bild, falls vorhanden, sonst die Zeichnung.
 * Unbekannte Berater bekommen ihr Monogramm.
 */
export const Portrait = ({ k, mono, square }: { k: string; mono: string; square?: boolean }) => {
  const photo = photoUrl(k);
  if (photo) {
    return <img src={photo} alt="" width={44} height={44} decoding="async" />;
  }
  const Draw = DRAWINGS[k];
  if (!Draw) return <span>{mono}</span>;
  // Rund für die kleinen Porträts im Ratssaal, eckig für die große Ansicht im Profil.
  const clip = square ? undefined : `url(#portrait-${k})`;
  return (
    <svg
      viewBox="0 0 64 64"
      width="100%"
      height="100%"
      // Groß: Fläche füllen, Schultern bleiben am unteren Rand.
      preserveAspectRatio={square ? 'xMidYMax slice' : undefined}
      aria-hidden="true"
    >
      {!square && (
        <clipPath id={`portrait-${k}`}>
          <circle cx="32" cy="32" r="32" />
        </clipPath>
      )}
      <g clip-path={clip}>
        <rect width="64" height="64" fill="#13263a" />
        <Draw />
      </g>
    </svg>
  );
};
