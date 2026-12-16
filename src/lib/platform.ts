/**
 * Wo läuft die Seite? Im Browser, in der Desktop-App oder in der App auf dem Handy.
 * Ohne Abhängigkeit (kein `@tauri-apps/plugin-os`): Tauri erkennt man an `__TAURI_INTERNALS__`,
 * das Handy am User-Agent des WebViews.
 */

/** Läuft die Seite in der Tauri-App (Desktop oder Handy)? Im Browser gibt es dieses Objekt nicht. */
export const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Android-WebView oder WKWebView auf iPhone/iPad. */
export function isMobileUserAgent(ua: string, maxTouchPoints = 0): boolean {
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS meldet sich wie ein Mac; ein Mac hat aber keinen Touchscreen.
  return /Macintosh/.test(ua) && maxTouchPoints > 1;
}

/** Läuft die Seite in der Tauri-App auf dem Handy? Dort gibt es keine Fenster und keinen Updater. */
export const inMobileApp = () =>
  inTauri() && isMobileUserAgent(navigator.userAgent, navigator.maxTouchPoints);

/** Läuft die Seite in der Tauri-App auf dem Desktop? */
export const inDesktopApp = () => inTauri() && !inMobileApp();
