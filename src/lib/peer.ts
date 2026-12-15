/**
 * Direkte Verbindung zwischen zwei Geräten über WebRTC, ohne eigenen Server. Die Codes zum
 * Verbinden tauscht der Mensch aus (QR-Code oder Kopieren), siehe pairing.ts.
 * Nur im Browser lauffähig.
 */
import { MAX_CLOCK_SKEW } from './merge';
import {
  CodeError,
  RefusedError,
  decodeSignal,
  encodeSignal,
  protocol,
  refuseMsg,
  splitRealm,
} from './pairing';

/**
 * Öffentliche STUN-Server: Sie verraten einem Gerät nur seine eigene Adresse im Internet, damit
 * sich Geräte auch aus verschiedenen Netzen finden. Inhalte laufen nie darüber. Im selben Netz
 * geht es auch ohne.
 */
export const STUN_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

/** So lange wird höchstens auf Adressen gewartet, bevor der Code erscheint. */
const GATHER_MS = 3000;
/** So lange darf der Austausch nach dem Verbinden dauern. */
const EXCHANGE_MS = 30_000;

export const peerSupported = () =>
  typeof RTCPeerConnection !== 'undefined' &&
  typeof RTCPeerConnection.prototype.createDataChannel === 'function';

/**
 * Hinweis, wenn {@link peerSupported} nein sagt. In der Desktop-App liegt es nicht am Browser,
 * sondern an der Web-Ansicht des Systems: Unter Linux bauen manche Distributionen WebKitGTK ohne
 * WebRTC, dann hilft auch das Einschalten in src-tauri/src/lib.rs nicht.
 */
export const peerUnsupportedMessage = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
    ? 'Die Web-Ansicht dieses Systems (z. B. WebKitGTK unter Linux) kann keine direkten Verbindungen (WebRTC). Gleiche stattdessen über einen Abgleich-Dienst ab.'
    : 'Dieser Browser kann keine direkten Verbindungen (WebRTC).';

export class Peer {
  private pc: RTCPeerConnection;
  private channel: Promise<RTCDataChannel>;
  private failed: Promise<never>;
  private setChannel: (c: RTCDataChannel) => void;

  constructor(opts: { stun: boolean }) {
    this.pc = new RTCPeerConnection({ iceServers: opts.stun ? STUN_SERVERS : [] });
    let setChannel!: (c: RTCDataChannel) => void;
    this.channel = new Promise((res) => (setChannel = res));
    this.pc.ondatachannel = (e) => setChannel(e.channel);
    this.setChannel = setChannel;
    this.failed = new Promise((_, rej) => {
      this.pc.onconnectionstatechange = () => {
        if (this.pc.connectionState === 'failed') {
          rej(
            new CodeError(
              opts.stun
                ? 'Die Geräte erreichen sich nicht. Sind beide online? Manche Netze (Firma, Mobilfunk) lassen direkte Verbindungen nicht zu.'
                : 'Die Geräte erreichen sich nicht. Ohne STUN-Server müssen beide im selben Netz sein.'
            )
          );
        }
      };
    });
    this.failed.catch(() => {});
  }

  /** Erster Schritt auf dem Gerät, das beginnt. Liefert den Code für das andere Gerät. */
  async offer(): Promise<string> {
    this.setChannel(this.pc.createDataChannel('reich', { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    return this.localCode('offer');
  }

  /** Auf dem zweiten Gerät: nimmt den Code an und liefert den Antwort-Code. */
  async answer(offerCode: string): Promise<string> {
    const offer = decodeSignal(offerCode);
    if (offer.type !== 'offer') {
      throw new CodeError('Das ist ein Antwort-Code. Hier gehört der Code vom ersten Gerät hin.');
    }
    await this.pc.setRemoteDescription(offer);
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    return this.localCode('answer');
  }

  /** Zurück auf dem ersten Gerät: Antwort eintragen, danach verbinden sich die Geräte. */
  async accept(answerCode: string): Promise<void> {
    const answer = decodeSignal(answerCode);
    if (answer.type !== 'answer') {
      throw new CodeError(
        'Das ist der eigene Code. Hier gehört die Antwort vom anderen Gerät hin.'
      );
    }
    if (this.pc.signalingState !== 'have-local-offer') {
      throw new CodeError('Dieser Code wurde schon verwendet. Fang bitte neu an.');
    }
    await this.pc.setRemoteDescription(answer);
  }

  /**
   * Wartet auf die Verbindung, schickt das eigene Reich und empfängt das andere. Liefert dessen
   * JSON, sobald beide Seiten alles haben. Vorher werden die Uhren verglichen und die Daten der
   * Gegenseite mit `validate` geprüft; schlägt eins fehl, lehnen beide Seiten ab.
   */
  async exchange(
    ownJson: string,
    opts: { onOpen?: () => void; validate?: (json: string) => void } = {}
  ): Promise<string> {
    const ch = await Promise.race([this.channel, this.failed]);
    if (ch.readyState !== 'open') {
      await Promise.race([
        new Promise<void>((res) => ch.addEventListener('open', () => res(), { once: true })),
        this.failed,
      ]);
    }
    opts.onOpen?.();
    return Promise.race([
      this.failed,
      new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(new CodeError('Der Abgleich hat zu lange gedauert. Versuch es noch einmal.')),
          EXCHANGE_MS
        );
        const receive = protocol({
          now: Date.now,
          maxSkew: MAX_CLOCK_SKEW,
          validate: opts.validate,
        });
        let done = false;
        ch.onmessage = (e) => {
          if (typeof e.data !== 'string' || done) return;
          try {
            const { reply, result } = receive(e.data);
            if (reply) ch.send(reply);
            if (result != null) {
              done = true;
              clearTimeout(timer);
              resolve(result);
            }
          } catch (err) {
            done = true;
            clearTimeout(timer);
            // Die Gegenseite soll wissen, warum, und ebenfalls nichts übernehmen.
            if (err instanceof RefusedError) {
              ch.send(refuseMsg(err.reason));
              // Kurz warten, damit die Ablehnung ankommt, bevor die Verbindung schließt.
              setTimeout(() => reject(err), 300);
            } else reject(err);
          }
        };
        ch.onclose = () => {
          if (!done) {
            clearTimeout(timer);
            reject(new CodeError('Das andere Gerät hat die Verbindung getrennt.'));
          }
        };
        for (const m of splitRealm(ownJson)) ch.send(m);
      }),
    ]);
  }

  close() {
    try {
      this.pc.close();
    } catch {
      // schon zu
    }
  }

  /** Wartet kurz, bis der Browser seine Adressen kennt, und baut daraus den Code. */
  private async localCode(type: 'offer' | 'answer'): Promise<string> {
    const pc = this.pc;
    if (pc.iceGatheringState !== 'complete') {
      await new Promise<void>((res) => {
        const t = setTimeout(res, GATHER_MS);
        pc.addEventListener('icegatheringstatechange', () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(t);
            res();
          }
        });
      });
    }
    const sdp = pc.localDescription?.sdp ?? '';
    if (!sdp.includes('a=candidate:')) {
      throw new CodeError('Dieses Gerät hat keine Netzwerkadresse gefunden. Ist es online?');
    }
    return encodeSignal({ type, sdp });
  }
}
