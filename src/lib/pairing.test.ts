import { describe, expect, it } from 'vitest';

import {
  CHUNK,
  CodeError,
  REFUSED_TEXT,
  RefusedError,
  checkClock,
  cleanUrl,
  codeLink,
  collector,
  protocol,
  refuseMsg,
  refusalOf,
  decodeSignal,
  encodeSignal,
  extractCode,
  signalType,
  splitRealm,
} from './pairing';

// So sieht ein Angebot von Chromium aus (Datenkanal, lokale Adresse über mDNS, eine über STUN).
const OFFER = [
  'v=0',
  'o=- 8695638180566819143 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=candidate:628626961 1 udp 2113937151 889aba82-22df-476a-8c21-504ca6d77138.local 53092 typ host generation 0 network-cost 999',
  'a=candidate:842163049 1 udp 1677729535 203.0.113.7 61234 typ srflx raddr 0.0.0.0 rport 0 generation 0',
  'a=candidate:1 1 tcp 1518280447 192.168.1.5 9 typ host tcptype active',
  'a=ice-ufrag:+v8+',
  'a=ice-pwd:CF9vXUvolMonH/iA9ZGfYJrw',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 5F:77:DE:47:F7:67:A3:16:A3:86:11:1B:94:A8:EE:F7:70:E0:B6:02:C1:5C:04:A6:02:9F:16:0E:28:22:A4:B0',
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n');

const attr = (sdp: string, key: string) =>
  sdp.split('\r\n').filter((l) => l.startsWith(`a=${key}`));

describe('Kopplungs-Code', () => {
  it('ist kurz genug für QR-Code und Kopieren', () => {
    const code = encodeSignal({ type: 'offer', sdp: OFFER });
    expect(code.length).toBeLessThan(200);
    expect(code).toMatch(/^RDP1,o,x,0,/);
    expect(signalType(code)).toBe('offer');
  });

  it('enthält nach dem Entpacken alles, was die Verbindung braucht', () => {
    const { type, sdp } = decodeSignal(encodeSignal({ type: 'answer', sdp: OFFER }));
    expect(type).toBe('answer');
    for (const key of ['ice-ufrag', 'ice-pwd', 'fingerprint', 'setup', 'mid']) {
      expect(attr(sdp, key), key).toEqual(attr(OFFER, key));
    }
    expect(attr(sdp, 'candidate')).toEqual([
      'a=candidate:1 1 udp 2113937151 889aba82-22df-476a-8c21-504ca6d77138.local 53092 typ host',
      'a=candidate:2 1 udp 1677729535 203.0.113.7 61234 typ srflx',
    ]);
    expect(sdp).toContain('m=application 9 UDP/DTLS/SCTP webrtc-datachannel');
  });

  it('übersteht Zeilenumbrüche und Leerzeichen beim Kopieren', () => {
    const code = encodeSignal({ type: 'offer', sdp: OFFER });
    const broken = code.slice(0, 40) + '\n  ' + code.slice(40, 90) + ' \r\n' + code.slice(90);
    expect(decodeSignal(broken).sdp.split('\r\n').slice(4)).toEqual(
      decodeSignal(code).sdp.split('\r\n').slice(4)
    );
  });

  it('lehnt fremde und beschädigte Codes ab', () => {
    const code = encodeSignal({ type: 'offer', sdp: OFFER });
    for (const bad of [
      '',
      'hallo',
      code.replace('RDP1', 'RDP9'),
      code.replace(',o,', ',z,'),
      code.slice(0, 50),
      code + ',h;1.2.3.4;99999;1',
      code + ',h;<script>;1;1',
    ]) {
      expect(() => decodeSignal(bad), bad).toThrow(CodeError);
    }
    expect(signalType('hallo')).toBeNull();
  });
});

describe('Übertragung des Reichs', () => {
  it('setzt die Stücke wieder zusammen', () => {
    const json = JSON.stringify({ text: 'ä'.repeat(CHUNK * 2 + 5) });
    const msgs = splitRealm(json);
    expect(msgs).toHaveLength(4);
    const add = collector();
    const out = msgs.map(add);
    expect(out.slice(0, -1)).toEqual([null, null, null]);
    expect(out.at(-1)).toBe(json);
  });

  it('erkennt fremde Gegenstellen und alte Versionen', () => {
    expect(() => collector()('kein json')).toThrow(CodeError);
    expect(() => collector()('{"k":"realm","app":"x","v":2,"parts":1,"now":1}')).toThrow(CodeError);
    // Version 1 schickte noch keine Uhrzeit mit.
    expect(() => collector()('{"k":"realm","app":"reich-der-projekte","v":1,"parts":1}')).toThrow(
      'andere App-Version'
    );
  });
});

describe('Uhrenvergleich', () => {
  const MIN = 60_000;

  it('lässt kleine Abweichungen durch', () => {
    expect(() => checkClock(1_000_000 + 90_000, 1_000_000, 2 * MIN)).not.toThrow();
    expect(() => checkClock(1_000_000 - 90_000, 1_000_000, 2 * MIN)).not.toThrow();
  });

  it('lehnt größere Abweichungen ab und sagt, in welche Richtung', () => {
    expect(() => checkClock(10 * MIN, 0, 2 * MIN)).toThrow('geht 10 Minuten vor');
    expect(() => checkClock(0, 3 * 3_600_000, 2 * MIN)).toThrow('geht 3 Stunden nach');
    expect(() => checkClock(5 * 86_400_000, 0, 2 * MIN)).toThrow('5 Tage vor');
    try {
      checkClock(10 * MIN, 0, 2 * MIN);
    } catch (e) {
      expect(e).toBeInstanceOf(RefusedError);
      expect((e as RefusedError).reason).toBe('clock');
    }
  });
});

describe('Ablauf zwischen zwei Geräten', () => {
  /** Spielt den Austausch im Speicher durch: Was eine Seite antwortet, geht an die andere. */
  function run(
    a: { now: number; validate?: (json: string) => void },
    b: { now: number; validate?: (json: string) => void }
  ) {
    const side = (o: typeof a, own: string) => ({
      receive: protocol({ now: () => o.now, maxSkew: 2 * 60_000, validate: o.validate }),
      out: splitRealm(own, o.now),
      result: null as string | null,
      error: null as Error | null,
    });
    const A = side(a, '{"von":"A"}');
    const B = side(b, '{"von":"B"}');
    // Wie der Datenkanal: Jede Richtung liefert in Reihenfolge, beide senden zuerst ihr Reich.
    const toA = [...B.out];
    const toB = [...A.out];
    const step = (me: typeof A, inbox: string[], outbox: string[]) => {
      const m = inbox.shift()!;
      if (me.error || me.result != null) return;
      try {
        const { reply, result } = me.receive(m);
        if (reply) outbox.push(reply);
        if (result != null) me.result = result;
      } catch (e) {
        me.error = e as Error;
        if (e instanceof RefusedError) outbox.push(refuseMsg(e.reason));
      }
    };
    while (toA.length || toB.length) {
      if (toA.length) step(A, toA, toB);
      if (toB.length) step(B, toB, toA);
    }
    return { A, B };
  }

  it('tauscht aus, wenn die Uhren passen', () => {
    const { A, B } = run({ now: 1_000_000 }, { now: 1_030_000 });
    expect(A.result).toBe('{"von":"B"}');
    expect(B.result).toBe('{"von":"A"}');
  });

  it('beide lehnen ab, wenn die Uhren auseinanderliegen', () => {
    const { A, B } = run({ now: 0 }, { now: 3_600_000 });
    expect(A.result).toBeNull();
    expect(B.result).toBeNull();
    expect(B.error?.message).toContain('geht 60 Minuten nach');
    expect(A.error).toBeInstanceOf(CodeError);
  });

  it('übernimmt nichts, wenn eine Seite die Daten der anderen ablehnt', () => {
    const { A, B } = run(
      {
        now: 0,
        validate: () => {
          throw new RefusedError('Zukunft', 'data');
        },
      },
      { now: 0 }
    );
    expect(A.result).toBeNull();
    expect(A.error?.message).toBe('Zukunft');
    expect(B.result).toBeNull();
    expect(B.error?.message).toBe(REFUSED_TEXT.data);
  });

  it('versteht nur bekannte Ablehnungen', () => {
    expect(refusalOf(refuseMsg('clock'))).toBe('clock');
    expect(refusalOf('{"k":"refuse","r":"<b>frei erfunden</b>"}')).toBe('format');
    expect(refusalOf('{"k":"ok"}')).toBeNull();
  });
});

describe('Kopplungs-Link', () => {
  const code = encodeSignal({ type: 'offer', sdp: OFFER });
  const link = codeLink(code, 'https://example.org/reich-der-projekte/');

  it('steckt den Code hinter #pair= und holt ihn wieder heraus', () => {
    expect(link).toBe(`https://example.org/reich-der-projekte/#pair=${code}`);
    expect(extractCode(link)).toBe(code);
    expect(extractCode(code)).toBe(code);
    expect(extractCode('hallo')).toBeNull();
  });

  it('versteht Links mit Prozent-Kodierung und Umbrüchen aus Messengern', () => {
    expect(extractCode(encodeURI(link).replace(/,/g, '%2C'))).toBe(code);
    expect(extractCode(link.slice(0, 60) + '\n' + link.slice(60))).toBe(code);
  });

  it('lässt sich direkt als Link entschlüsseln', () => {
    expect(signalType(link)).toBe('offer');
    expect(decodeSignal(link).sdp).toEqual(expect.stringContaining(attr(OFFER, 'fingerprint')[0]));
  });
});

describe('cleanUrl', () => {
  it('ergänzt Protokoll und Schrägstrich', () => {
    expect(cleanUrl('192.168.1.20:8080')).toBe('http://192.168.1.20:8080/');
    expect(cleanUrl('192.168.1.20')).toBe('http://192.168.1.20/');
    expect(cleanUrl('meinserver:8080')).toBe('http://meinserver:8080/');
    expect(cleanUrl('vanvuongngo.github.io/reich-der-projekte')).toBe(
      'https://vanvuongngo.github.io/reich-der-projekte/'
    );
    expect(cleanUrl(' http://gitea.lan:8080/reich/ ')).toBe('http://gitea.lan:8080/reich/');
  });

  it('lehnt Ungültiges ab', () => {
    for (const bad of ['', 'foo bar', 'ftp://x', 'javascript://x', 'https://x_y.de']) {
      expect(cleanUrl(bad), bad).toBeNull();
    }
  });
});
