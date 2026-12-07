# Eigene Porträts der Berater

Liegt hier ein Bild für einen Berater, ersetzt es dessen gezeichnetes Porträt. Fehlt es, bleibt
die Zeichnung. Der Dateiname entscheidet:

| Datei    | Berater                       |
| -------- | ----------------------------- |
| `vera.*` | Kanzlerin Vera (Fokus)        |
| `odo.*`  | Marschall Odo (Momentum)      |
| `ilka.*` | Gelehrte Ilka (Nächster Sieg) |
| `ben.*`  | Schatzmeister Ben (Bilanz)    |
| `mina.*` | Späherin Mina (Ideen)         |

Erlaubte Formate: `.webp`, `.avif`, `.jpg`, `.jpeg`, `.png`.

Empfohlen: quadratisch, **640 × 640 px**, als **WebP**, möglichst unter 80 KB. AVIF besser meiden: Die
Desktop-App nutzt unter Linux WebKitGTK, und das kann AVIF je nach Distribution nicht anzeigen (statt
des Bildes erscheint ein Fragezeichen). Das Bild
erscheint im Ratssaal als kleiner Kreis (44 px) und nach einem Klick auf das Porträt groß im Profil
des Beraters.

Die Bilder werden beim Build eingebunden: nach dem Hinzufügen oder Entfernen `pnpm dev` neu starten
bzw. committen und das Image neu bauen lassen.

Nur Bilder verwenden, an denen du die Rechte hast, und keine echten Personen nachbilden.
