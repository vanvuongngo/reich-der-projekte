/**
 * Kopplungs-Codes für den direkten Abgleich zwischen zwei Geräten (WebRTC ohne Server).
 *
 * Ein Gerät erzeugt ein Angebot, das andere eine Antwort. Beide werden als kurzer Text
 * übertragen: als QR-Code oder zum Kopieren. Aus der Sitzungsbeschreibung (SDP) des Browsers
 * bleibt dafür nur, was die Gegenseite wirklich braucht: Zugangsdaten für die Verbindung, der
 * Fingerabdruck des Schlüssels und die Adressen, unter denen das Gerät erreichbar ist. Daraus
 * baut die Gegenseite eine gültige SDP wieder zusammen.
 *
 * Aufbau: RDP1,<o|a>,<setup>,<mid>,<ufrag>,<pwd>,<fingerprint>,<kandidat>,<kandidat>…
 * Kandidat: <h|s|r|p>;<adresse>;<port>;<priorität>. Adressen der Form <uuid>.local (mDNS, so
 * verbergen Browser die lokale IP) werden zu „~“ plus 22 Zeichen verkürzt.
 */

export type SignalType = 'offer' | 'answer';

export interface Signal {
  type: SignalType;
  sdp: string;
}

const PREFIX = 'RDP1';
const SETUP = { actpass: 'x', active: 'a', passive: 'p' } as const;
const TYPES = { host: 'h', srflx: 's', relay: 'r', prflx: 'p' } as const;

export class CodeError extends Error {}

const invert = <K extends string, V extends string>(o: Record<K, V>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k])) as Record<V, K>;

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

function fromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

const hexToBytes = (hex: string) =>
  Uint8Array.from(hex.match(/[0-9a-f]{2}/gi) ?? [], (h) => parseInt(h, 16));

const bytesToHex = (b: Uint8Array, sep = '') =>
  [...b].map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(sep);

const MDNS = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i;

function packAddress(addr: string) {
  const m = MDNS.exec(addr);
  return m ? '~' + b64url(hexToBytes(m.slice(1).join(''))) : addr;
}

function unpackAddress(s: string) {
  if (!s.startsWith('~')) return s;
  const h = bytesToHex(fromB64url(s.slice(1))).toLowerCase();
  if (h.length !== 32) throw new CodeError('Adresse im Code ist beschädigt.');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`;
}

const line = (sdp: string, key: string) =>
  sdp
    .split(/\r?\n/)
    .find((l) => l.startsWith(`a=${key}:`))
    ?.slice(key.length + 3)
    .trim();

/** Verkürzt eine vollständige SDP auf einen Kopplungs-Code. */
export function encodeSignal({ type, sdp }: Signal): string {
  const ufrag = line(sdp, 'ice-ufrag');
  const pwd = line(sdp, 'ice-pwd');
  const fp = line(sdp, 'fingerprint');
  const setup = line(sdp, 'setup') as keyof typeof SETUP | undefined;
  const mid = line(sdp, 'mid') ?? '0';
  if (!ufrag || !pwd || !fp || !setup || !(setup in SETUP)) {
    throw new CodeError('Die Verbindungsdaten sind unvollständig.');
  }
  const [algo, hash] = fp.split(' ');
  if (algo.toLowerCase() !== 'sha-256' || !hash) {
    throw new CodeError('Dieser Browser nutzt einen unbekannten Schlüssel-Fingerabdruck.');
  }

  const cands: string[] = [];
  const seen = new Set<string>();
  for (const l of sdp.split(/\r?\n/)) {
    if (!l.startsWith('a=candidate:')) continue;
    // foundation component protocol priority address port "typ" type …
    const f = l.slice(12).trim().split(/\s+/);
    if (f.length < 8 || f[1] !== '1' || f[2].toLowerCase() !== 'udp') continue;
    const t = TYPES[f[7] as keyof typeof TYPES];
    if (!t) continue;
    const c = [t, packAddress(f[4]), f[5], Number(f[3]).toString(36)].join(';');
    const key = `${f[4]}:${f[5]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cands.push(c);
  }
  return [
    PREFIX,
    type === 'offer' ? 'o' : 'a',
    SETUP[setup],
    mid,
    ufrag,
    pwd,
    b64url(hexToBytes(hash)),
    ...cands,
  ].join(',');
}

/** Anker im Link, hinter dem der Kopplungs-Code steht: …/reich-der-projekte/#pair=RDP1,… */
export const LINK_HASH = '#pair=';

/**
 * Macht aus einem Code einen Link zur App. Die Kamera-App eines Handys erkennt ihn im QR-Code und
 * öffnet damit direkt die App; im Messenger lässt er sich antippen.
 */
export const codeLink = (code: string, appUrl: string) => appUrl + LINK_HASH + code;

/**
 * Prüft eine eingegebene Adresse und ergänzt den Schrägstrich am Ende. Null, wenn ungültig.
 * Ohne Protokoll: http bei IP-Adressen und Ports (typisch im Heimnetz), sonst https.
 */
export function cleanUrl(input: string): string | null {
  const t = input.trim();
  if (!t || /\s/.test(t)) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(t)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') return null;
  const guess = /^[\d.]+(:\d+)?(\/|$)|:\d+(\/|$)/.test(t) ? 'http' : 'https';
  try {
    const u = new URL(scheme ? t : `${guess}://${t}`);
    if (!/^([a-z0-9-]+\.)*[a-z0-9-]+$|^\[[0-9a-f:]+\]$/i.test(u.hostname)) return null;
    const path = u.pathname.endsWith('/') ? u.pathname : u.pathname + '/';
    return u.origin + path;
  } catch {
    return null;
  }
}

/**
 * Holt den Code aus einem eingefügten oder gescannten Text: ein reiner Code oder ein Link, in dem
 * er steckt (auch prozent-kodiert, wie manche Messenger Links weitergeben). Null, wenn keiner drin ist.
 */
export function extractCode(text: string): string | null {
  let t = text.replace(/\s+/g, '');
  if (/%2C/i.test(t)) {
    try {
      t = decodeURIComponent(t);
    } catch {
      // so lassen
    }
  }
  const i = t.indexOf(PREFIX + ',');
  return i < 0 ? null : t.slice(i);
}

/** Baut aus einem Kopplungs-Code (oder einem Link damit) wieder eine SDP, die der Browser annimmt. */
export function decodeSignal(code: string): Signal {
  // Beim Kopieren über Messenger kommen gern Zeilenumbrüche oder Leerzeichen dazu.
  const clean = extractCode(code) ?? code.replace(/\s+/g, '');
  const parts = clean.split(',');
  if (parts[0] !== PREFIX || parts.length < 7) {
    throw new CodeError('Das ist kein Kopplungs-Code vom Reich der Projekte.');
  }
  const [, kind, setupCh, mid, ufrag, pwd, fp, ...cands] = parts;
  const type: SignalType | null = kind === 'o' ? 'offer' : kind === 'a' ? 'answer' : null;
  const setup = invert(SETUP)[setupCh as 'x' | 'a' | 'p'];
  if (!type || !setup || !/^[\w-]{1,32}$/.test(mid)) {
    throw new CodeError('Der Kopplungs-Code ist beschädigt.');
  }
  if (!/^[A-Za-z0-9+/]{4,256}$/.test(ufrag) || !/^[A-Za-z0-9+/]{22,256}$/.test(pwd)) {
    throw new CodeError('Der Kopplungs-Code ist beschädigt.');
  }
  let hash: Uint8Array;
  try {
    hash = fromB64url(fp);
  } catch {
    throw new CodeError('Der Kopplungs-Code ist beschädigt.');
  }
  if (hash.length !== 32) throw new CodeError('Der Kopplungs-Code ist unvollständig.');

  const types = invert(TYPES);
  const candLines = cands.filter(Boolean).map((c, i) => {
    const [t, addr, port, prio] = c.split(';');
    const typ = types[t as 'h' | 's' | 'r' | 'p'];
    const p = Number(port);
    const pr = parseInt(prio, 36);
    if (!typ || !addr || !Number.isInteger(p) || p <= 0 || p > 65535 || !Number.isFinite(pr)) {
      throw new CodeError('Eine Adresse im Kopplungs-Code ist beschädigt.');
    }
    const a = unpackAddress(addr);
    if (!/^[0-9a-zA-Z.:-]+$/.test(a)) throw new CodeError('Eine Adresse im Code ist ungültig.');
    return `a=candidate:${i + 1} 1 udp ${pr} ${a} ${p} typ ${typ}`;
  });

  const sdp = [
    'v=0',
    `o=- ${Math.floor(Math.random() * 1e15)} 2 IN IP4 127.0.0.1`,
    's=-',
    't=0 0',
    `a=group:BUNDLE ${mid}`,
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    ...candLines,
    'a=end-of-candidates',
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    `a=fingerprint:sha-256 ${bytesToHex(hash, ':')}`,
    `a=setup:${setup}`,
    `a=mid:${mid}`,
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    '',
  ].join('\r\n');
  return { type, sdp };
}

/** Erkennt am Anfang, ob ein eingefügter Text ein Angebot oder eine Antwort ist. */
export function signalType(code: string): SignalType | null {
  const m = /^RDP1,([oa]),/.exec(extractCode(code) ?? '');
  return m ? (m[1] === 'o' ? 'offer' : 'answer') : null;
}

/**
 * Nachrichten über die Datenverbindung: erst ein Kopf mit der Uhrzeit des Absenders, dann der
 * Reich-JSON in Stücken. Danach bestätigt jede Seite mit „ok“ oder lehnt mit „refuse“ ab.
 */
export const CHUNK = 16_000;
export const PROTOCOL = 2;

export interface Header {
  k: 'realm';
  app: 'reich-der-projekte';
  v: typeof PROTOCOL;
  parts: number;
  /** Uhrzeit des Absenders beim Senden (ms seit 1970). */
  now: number;
}

/** Gründe für eine Ablehnung. Die Gegenseite zeigt dazu einen festen eigenen Text. */
export type Refusal = 'clock' | 'data' | 'format';

export const OK_MSG = '{"k":"ok"}';
export const refuseMsg = (r: Refusal) => JSON.stringify({ k: 'refuse', r });

/** Erkennt eine Ablehnung der Gegenseite. */
export function refusalOf(msg: string): Refusal | null {
  if (!msg.startsWith('{"k":"refuse"')) return null;
  try {
    const r = (JSON.parse(msg) as { r?: unknown }).r;
    return r === 'clock' || r === 'data' ? r : 'format';
  } catch {
    return null;
  }
}

export const REFUSED_TEXT: Record<Refusal, string> = {
  clock:
    'Das andere Gerät hat abgelehnt: Die Uhren der beiden Geräte gehen unterschiedlich. Stell auf beiden die Uhrzeit automatisch ein.',
  data: 'Das andere Gerät hat abgelehnt: Die Daten von diesem Gerät enthalten Zeitangaben aus der Zukunft.',
  format: 'Das andere Gerät hat abgelehnt. Sind beide auf demselben Stand der App?',
};

/** Fehler, der auch der Gegenseite gemeldet wird. */
export class RefusedError extends CodeError {
  constructor(
    message: string,
    readonly reason: Refusal
  ) {
    super(message);
  }
}

export function splitRealm(json: string, now = Date.now()): string[] {
  const parts: string[] = [];
  for (let i = 0; i < json.length; i += CHUNK) parts.push(json.slice(i, i + CHUNK));
  const head: Header = {
    k: 'realm',
    app: 'reich-der-projekte',
    v: PROTOCOL,
    parts: parts.length,
    now,
  };
  return [JSON.stringify(head), ...parts];
}

const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 120) return m === 1 ? '1 Minute' : `${m} Minuten`;
  const h = Math.round(ms / 3_600_000);
  return h < 48 ? `${h} Stunden` : `${Math.round(ms / 86_400_000)} Tage`;
};

/**
 * Prüft, ob die Uhr der Gegenseite ungefähr mit der eigenen übereinstimmt. Sonst würde beim
 * Zusammenführen das Gerät mit der vorgehenden Uhr jede Änderung des anderen überstimmen.
 */
export function checkClock(theirs: number, ours: number, maxSkew: number) {
  const diff = theirs - ours;
  if (Math.abs(diff) <= maxSkew) return;
  throw new RefusedError(
    `Die Uhr des anderen Geräts geht ${minutes(Math.abs(diff))} ${diff > 0 ? 'vor' : 'nach'}. ` +
      'Abgleich abgelehnt, damit keine falschen Änderungen gewinnen. Stell auf beiden Geräten die Uhrzeit automatisch ein.',
    'clock'
  );
}

/**
 * Setzt empfangene Nachrichten wieder zusammen. Liefert den JSON-Text, sobald er vollständig ist.
 * Prüft beim Kopf die Uhr der Gegenseite.
 */
export function collector(clock?: { now: () => number; maxSkew: number }) {
  let head: Header | null = null;
  const parts: string[] = [];
  return (msg: string): string | null => {
    if (!head) {
      let h: unknown;
      try {
        h = JSON.parse(msg);
      } catch {
        throw new CodeError('Das andere Gerät spricht ein unbekanntes Format.');
      }
      const x = h as Partial<Header>;
      if (x?.k !== 'realm' || x.app !== 'reich-der-projekte' || !Number.isInteger(x.parts)) {
        throw new RefusedError('Das andere Gerät spricht ein unbekanntes Format.', 'format');
      }
      if (x.v !== PROTOCOL || typeof x.now !== 'number' || !Number.isFinite(x.now)) {
        throw new RefusedError(
          'Das andere Gerät hat eine andere App-Version. Aktualisiere beide.',
          'format'
        );
      }
      if (clock) checkClock(x.now, clock.now(), clock.maxSkew);
      head = x as Header;
      return head.parts === 0 ? '' : null;
    }
    parts.push(msg);
    return parts.length >= head.parts ? parts.join('') : null;
  };
}

/**
 * Ablauf auf einer Seite der Verbindung, ohne Netz: Nimmt Nachrichten der Gegenseite an und sagt,
 * was zurückgeht. Fertig ist es erst, wenn beide Seiten die Daten der anderen geprüft und
 * bestätigt haben. Lehnt eine Seite ab, übernimmt keine etwas.
 */
export function protocol(opts: {
  now: () => number;
  maxSkew: number;
  /** Prüft die vollständigen Daten der Gegenseite; wirft einen RefusedError, wenn sie nicht passen. */
  validate?: (json: string) => void;
}) {
  const add = collector({ now: opts.now, maxSkew: opts.maxSkew });
  let theirs: string | null = null;
  let theyHaveOurs = false;
  return (msg: string): { reply?: string; result?: string } => {
    const refused = refusalOf(msg);
    if (refused) throw new CodeError(REFUSED_TEXT[refused]);
    let reply: string | undefined;
    if (theirs == null) {
      const json = add(msg);
      if (json != null) {
        opts.validate?.(json);
        theirs = json;
        reply = OK_MSG;
      }
    } else if (msg === OK_MSG) theyHaveOurs = true;
    return theirs != null && theyHaveOurs ? { reply, result: theirs } : { reply };
  };
}
