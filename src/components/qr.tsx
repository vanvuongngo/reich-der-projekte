import type { QRL } from '@qwik.dev/core';
import { component$, useSignal, useVisibleTask$ } from '@qwik.dev/core';
import { encode } from 'uqr';

import { parseSyncCode } from '../lib/cloud';
import { extractCode } from '../lib/pairing';

/** QR-Code als SVG, schwarz auf weiß, damit jede Kamera ihn liest. */
export const QrCode = ({ text, label }: { text: string; label: string }) => {
  const { data, size } = encode(text, { ecc: 'L', border: 2 });
  let d = '';
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    })
  );
  return (
    <svg
      class="qr"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shape-rendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
};

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

type Read = (src: CanvasImageSource, w: number, h: number) => Promise<string | null>;

/** Nutzt den eingebauten QR-Leser des Browsers, sonst jsQR (wird erst dann geladen). */
async function makeDetector(): Promise<Read> {
  const BD = (
    globalThis as unknown as {
      BarcodeDetector?: { new (o: object): Detector; getSupportedFormats(): Promise<string[]> };
    }
  ).BarcodeDetector;
  if (BD && (await BD.getSupportedFormats().catch((): string[] => [])).includes('qr_code')) {
    const det = new BD({ formats: ['qr_code'] });
    return async (src) => (await det.detect(src))[0]?.rawValue ?? null;
  }
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return async (src, w, h) => {
    const scale = Math.min(1, 720 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    if (!canvas.width || !canvas.height) return null;
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}

/**
 * Kamerabild mit QR-Erkennung. Meldet den ersten QR-Code mit einem passenden Code (oder Link):
 * `pair` für die direkte Kopplung, `sync` für den Abgleich-Dienst.
 */
export const QrScanner = component$<{
  onCode$: QRL<(code: string) => void>;
  onError$: QRL<(msg: string) => void>;
  kind?: 'pair' | 'sync';
}>(({ onCode$, onError$, kind = 'pair' }) => {
  const video = useSignal<HTMLVideoElement>();

  // Kamera gibt es nur im Browser, und nur solange der Scanner zu sehen ist.
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ cleanup }) => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let frame = 0;
    cleanup(() => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
    });

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
      } catch {
        if (!stopped) {
          await onError$('Kein Zugriff auf die Kamera. Nutze stattdessen den Text-Code.');
        }
        return;
      }
      if (stopped || !video.value) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const v = video.value;
      v.srcObject = stream;
      await v.play().catch(() => {});
      const detect = await makeDetector();
      let busy = false;
      const tick = async () => {
        if (stopped) return;
        if (!busy && v.readyState >= 2) {
          busy = true;
          const found = await detect(v, v.videoWidth, v.videoHeight).catch(() => null);
          busy = false;
          const fits = kind === 'sync' ? !!parseSyncCode(found ?? '') : !!extractCode(found ?? '');
          if (found && fits && !stopped) {
            stopped = true;
            stream?.getTracks().forEach((t) => t.stop());
            await onCode$(found);
            return;
          }
        }
        frame = requestAnimationFrame(() => void tick());
      };
      void tick();
    })();
  });

  return (
    <div class="scan">
      <video ref={video} muted playsInline aria-label="Kamerabild zum Scannen" />
    </div>
  );
});
