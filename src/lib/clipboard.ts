/**
 * `execCommand` ohne die als veraltet markierte Signatur aus lib.dom. Er bleibt nötig: Die
 * Zwischenablage-API gibt es nur über HTTPS, die App läuft im LAN aber auch über HTTP.
 */
type LegacyDocument = { execCommand(commandId: 'copy'): boolean };

/**
 * Kopiert `text` in die Zwischenablage. Ohne Zwischenablage-API wird `field` markiert und über
 * `execCommand` kopiert. Scheitert auch das, bleibt der Text markiert zum Selbstkopieren.
 * Ergebnis: ob kopiert wurde.
 */
export async function copyText(text: string, field: HTMLTextAreaElement | null): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // weiter mit der Markierung
    }
  }
  if (!field) return false;
  field.focus();
  field.select();
  field.setSelectionRange(0, field.value.length);
  try {
    return (document as unknown as LegacyDocument).execCommand('copy');
  } catch {
    return false;
  }
}
