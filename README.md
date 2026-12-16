# Reich der Projekte

<img src="public/reich-der-projekte.png" alt="Screenshot vom Reich der Projekte" />

Nebenprojekte als Städte auf einer Hex-Strategiekarte. Jede Stadt wächst mit erledigten
Meilensteinen (Lager → Dorf → Stadt → Großstadt → Metropole → Weltwunder), Ideen liegen als „?“ im
Nebel, und vernachlässigte Projekte rauchen. Fünf Berater im Ratssaal kommentieren Fokus,
Momentum, den nächsten Meilenstein, die Wochenbilanz und deine Ideen.

Gebaut mit [Astro](https://astro.build) 7 und [Qwik](https://qwik.dev) 2
(`@qwik.dev/astro`, `@qwik.dev/core`).

## Loslegen

```bash
corepack enable
pnpm install
pnpm dev
```

| Befehl         | Zweck                                   |
| -------------- | --------------------------------------- |
| `pnpm dev`     | Entwicklungsserver auf `localhost:4321` |
| `pnpm build`   | Statische Seite nach `./dist/` bauen    |
| `pnpm preview` | Bauen und lokal ansehen                 |
| `pnpm check`   | Prettier, ESLint und `astro check`      |
| `pnpm test`    | Tests der Spiellogik (Vitest)           |
| `pnpm fix`     | ESLint-Fixes und Formatierung anwenden  |

## Daten

Alles wird im `localStorage` des Browsers gespeichert (`reich-der-projekte:v1`). Beim ersten Start
erscheinen markierte Beispielstädte, die sich mit einem Klick entfernen lassen. Über
**Exportieren**/**Importieren** unten auf der Seite sicherst du dein Reich als JSON-Datei. Beim
Importieren wählst du: **Zusammenführen** (Neues aus der Datei kommt dazu, deine Städte bleiben)
oder **Ersetzen**.

## Mehrere Reiche

Unter dem Titel steht der Name des geöffneten Reichs. Ein Klick darauf zeigt alle Reiche in diesem
Browser: wechseln, ein neues anlegen (z. B. **Arbeit** und **Privat**), umbenennen oder löschen. Eine
Stadt gehört genau einem Reich.
Mit **In anderes Reich umsiedeln** (in der Ansicht einer Stadt) zieht sie samt Meilensteinen,
Notizen und Repo um; die Chronik beider Reiche vermerkt es. Ist das Ziel in einem anderen Tab offen,
übernimmt dieser Tab die Stadt, statt sie beim nächsten Speichern zu überschreiben.

Jedes Reich hat eine eigene Adresse, z. B. `…/?reich=arbeit`. Als Lesezeichen gespeichert, öffnet sie
direkt dieses Reich; ohne `?reich=` öffnet sich das zuletzt benutzte. Der Kurzname ändert sich nicht,
wenn man das Reich umbenennt, nur wenn man ihn selbst ändert.

Jedes Reich gleicht für sich ab, mit eigenem Sync-Code. Links und QR-Codes zum Abgleichen enthalten
das Reich. Gibt es dieses auf dem anderen Gerät noch nicht, fragt die App, ob sie es anlegen soll.
Ein Zugang zum Abgleich-Dienst erlaubt bis zu drei Reiche.
Vor dem Verbinden per Sync-Code schaut die App nach, welches Reich auf dem Dienst liegt. Heißt es
wie das geöffnete, verbindet sie gleich (außer dieses Reich ist schon verbunden). Sonst fragt sie, wohin es soll: ins geöffnete
Reich oder in ein neues mit dem Namen von dort (oder ein gleichnamiges, das es hier schon gibt).
Der **Name** des Reichs gleicht mit ab: Wer zuletzt umbenennt, gewinnt. Der Kurzname in der Adresse
bleibt auf jedem Gerät, wie er ist, damit dortige Lesezeichen weiter funktionieren.

Das erste Reich nutzt die Speicherschlüssel von vorher (`reich-der-projekte:v1`), weitere Reiche
eigene mit angehängter Kennung (`src/lib/realms.ts`).

### Inselkarte

<img src="docs/inselkarte.webp" alt="Inselkarte mit drei Reichen (Privat, Arbeit, Verein) und Seewegen zwischen gleichnamigen Städten" />

`…/?ansicht=inseln` zeigt alle Reiche dieses Browsers als Inseln
auf einem Meer, mit Gebiet und Städten. Ein Klick auf eine Insel öffnet das Reich. Gestrichelte
**Seewege** verbinden Städte in verschiedenen Reichen, die gleich heißen oder mit demselben Repo
verknüpft sind. In der Mitte jedes Seewegs stehen die Namen der beiden Städte (einer, wenn sie gleich heißen), ebenso in der Liste rechts, damit man sie auch ohne Tooltip auf dem Handy sieht. Ein Klick auf das Schild scrollt zum Eintrag in der Liste und hebt ihn kurz hervor. Auf dem Handy wird das Schild groß, zeigt den vollen Namen (umbrochen statt gekürzt) und rückt über den Finger, solange man es hält; erst das Loslassen springt zur Liste, Wegwischen bricht ab. Beim ersten Mal mit Seewegen erklärt auf Touch-Geräten ein Hinweis auf der Inselkarte das Schild, bis man „Verstanden“ wählt oder ein Schild antippt (`reich-der-projekte:tipp-schild`). Damit nicht alle Inseln gleich aussehen, ist jede fest um ein Vielfaches von 60°
gedreht. Die Inselkarte ist nur zum Ansehen, sie ändert nichts (`src/lib/world.ts`).

Seewege sind Links: Ein Klick auf ein Ende eines Seewegs oder auf einen Reichsnamen in der Liste
öffnet die Stadt in ihrem Reich. Auf der Karte eines Reichs trägt jede Stadt mit Seeweg einen
kleinen Anker, und im Seitenpanel der Stadt führt „Seeweg nach …“ direkt zur selben Stadt in den
anderen Reichen. Jede Stadt hat dafür eine eigene Adresse, `…/?reich=arbeit#stadt=<id>`. Sie
steht in der Adresszeile, solange die Stadt gewählt ist, und lässt sich als Lesezeichen speichern.

Unter dem Seeweg steht der gemeinsame Stand, zum Beispiel „Zusammen 6 von 16 Meilensteinen in
3 Reichen · zuletzt vor 2 Tagen in Arbeit“. Im Seitenpanel lässt sich unter **Seewege** einstellen,
wie eine Stadt verbunden ist:

- **Automatisch** (Standard): gleicher Name oder gleiches Repo.
- **Eigenes Thema**: verbindet statt des Namens. Städte mit verschiedenen Namen gehören so
  zusammen, und gleichnamige Städte ohne Bezug bleiben getrennt.
- **Verbinden mit …**: übernimmt das Thema einer Stadt aus einem anderen Reich.
- **Keine Seewege**: Die Stadt ist mit keinem anderen Reich verbunden, auch nicht über das Repo.

Das Thema wird wie die anderen Felder zwischen Geräten abgeglichen. „Auch in anderem Reich gründen“
legt dieselbe Stadt in einem anderen Reich an, mit Name, Provinz, Repo und Thema. Eigene Meilensteine
und Notizen bleiben im ursprünglichen Reich.
Auf jeder Karte führt die kleine Inselkarte unten rechts dorthin. Das geöffnete Reich ist
dort golden.

## Straßen

Braucht ein Projekt ein anderes, etwa „Podcast braucht Website“, führt eine **Straße** von der
gebrauchten Stadt zu der, die sie braucht. In der Ansicht einer Stadt unter **Straßen** wählst du
bei „Braucht …“ die andere Stadt und klickst **Straße bauen**. Die Straße folgt den Feldern der Karte,
ein Pfeil in der Mitte zeigt die Richtung.

- **Gestrichelt** heißt im Bau: Die gebrauchte Stadt ist noch nicht fertig. Die Stadt zeigt dann
  oben „Wartet auf …“.
- **Golden und durchgezogen** heißt gepflastert: Die gebrauchte Stadt ist fertig. Die Chronik
  vermerkt das, sobald sie fertig wird.
- Unter **Straßen** steht auch, welche Städte diese brauchen. Ein Klick auf einen Namen öffnet
  die Stadt, **×** reißt die Straße ab.
- Kreise gehen nicht: Braucht A schon B (auch über Umwege), bietet B die Stadt A nicht an.
- Straßen gibt es nur innerhalb eines Reichs. Wer umsiedelt, lässt seine Straßen zurück; zwischen
  Reichen verbinden die Seewege. Straßen gleichen wie die übrigen Felder mit anderen Geräten ab
  (`needs` in `src/lib/roads.ts`).

## Offline

Die gebaute Seite bringt einen Service Worker mit (`sw.js`, erzeugt von
`src/integrations/service-worker.ts`). Nach dem ersten Besuch hält der Browser alle Dateien vor,
und die Seite bzw. die installierte Web-App startet auch ohne Netz oder wenn der Server aus ist.
Online kommt die Seite immer frisch vom Server. Ein neuer Stand wird beim nächsten Start vollständig
übernommen, sobald kein altes Fenster mehr offen ist.

Browser erlauben Service Worker nur über **HTTPS** oder auf `localhost`. Über `http://<ip>:8080`
läuft die Seite weiter, aber ohne Offline-Vorrat. Im Dev-Server und in der Desktop-App ist er
abgeschaltet.

## Mit anderen Geräten abgleichen

**Mit Gerät abgleichen** verbindet zwei Geräte direkt miteinander (WebRTC), ohne Server
dazwischen. Das klappt im Browser, als installierte Web-App und in der Desktop-App, auch zwischen
diesen.

1. Gerät 1: **Mit Gerät abgleichen** → **Dieses Gerät beginnt**. Es zeigt einen QR-Code und
   denselben Inhalt als Link.
2. Gerät 2: den QR-Code mit der **Kamera-App** scannen und den Link öffnen. Die App startet und
   erzeugt sofort eine Antwort, ebenfalls als QR-Code und Link.
3. Gerät 1: die Antwort scannen oder den Link öffnen. Die Geräte verbinden sich und gleichen ab.

Statt zu scannen lässt sich jeder Link auch **kopieren** oder **teilen** und auf dem anderen Gerät
antippen (Messenger, Mail an sich selbst) oder dort in den Dialog einfügen. So geht es auch mit
Geräten ohne Kamera. Öffnet der Link einen neuen Tab, übergibt der die Antwort an den Tab, in dem
die Kopplung begonnen hat. Codes und Links gelten nur für diese eine Verbindung.

Der Link führt zu der Adresse, unter der Gerät 1 die App geöffnet hat. Nutzt das andere Gerät
eine andere Adresse (etwa GitHub Pages statt Homelab), landet der Abgleich in dessen Daten zu
dieser Adresse. Am besten nutzen beide Geräte dieselbe Adresse. In der Desktop-App und unter
`localhost` (etwa mit `pnpm dev`) kennt die App keine Adresse, die andere Geräte erreichen. Dort
lässt sich im Dialog unter **Adresse der App für andere Geräte** angeben, wo sie die App öffnen
(etwa `http://192.168.x.y:8080/`), dann wird der QR-Code ein Link dorthin. Ohne Angabe enthält er
nur den Code. Die Antwort vom anderen Gerät kommt in diesem Fall per Einfügen oder **Mit Kamera
scannen** zurück, denn ein Link öffnet sich unter der anderen Adresse und erreicht den Tab unter
`localhost` nicht.

Lädt der Handy-Browser die Seite neu, während man in einer anderen App ist (Handys tun das, um
Speicher zu sparen), geht die Verbindung verloren. Die App erkennt das und sagt Bescheid. Mit
Kamera-App und Link muss man in der Regel nicht zurückwechseln.

Beim Abgleich werden beide Reiche zusammengeführt, beide Geräte haben danach denselben Stand:

- Städte, Meilensteine und Chronik-Einträge, die es nur auf einem Gerät gibt, kommen dazu.
- Was auf einem Gerät gelöscht wurde, verschwindet auch auf dem anderen. Die Lösch-Vermerke
  bleiben 400 Tage gespeichert. Ein Gerät, das länger nicht abgeglichen hat, bringt Gelöschtes
  unter Umständen zurück. Das gilt auch für Löschungen von vor diesem Update und für alte
  Export-Dateien, die zusammengeführt werden.
- Wurde dieselbe Stadt auf beiden Geräten geändert, gewinnt pro Feld (Name, Kategorie, Status,
  Notiz, Fortschritt, Repo) und pro Meilenstein die jüngere Änderung. Grundlage ist die Uhr des
  jeweiligen Geräts.
- Landen zwei Städte auf demselben Feld, bleibt die ältere und die jüngere zieht um.

Weil bei Änderungen die Uhrzeit entscheidet, prüfen beide Geräte vor dem Abgleich:

- **Uhren vergleichen:** Jedes Gerät schickt seine Uhrzeit mit. Weichen die Uhren um mehr als
  2 Minuten ab, lehnen beide ab und übernehmen nichts. Abhilfe: auf beiden Geräten die Uhrzeit
  automatisch stellen lassen.
- **Zeitangaben aus der Zukunft:** Enthalten die Daten des anderen Geräts Zeitstempel, die mehr
  als 2 Minuten nach der eigenen Uhrzeit liegen, wird der Abgleich ebenfalls abgelehnt. Solche
  Daten stammen von einer früher vorgehenden Uhr oder wurden verändert und würden sonst jede
  spätere echte Änderung überstimmen. Dieselbe Prüfung gilt beim Importieren einer Datei.

Erst wenn beide Seiten die Daten der anderen geprüft und bestätigt haben, führen sie zusammen.

Diese Prüfungen schützen vor falschen Uhren und vor Zeitstempeln, mit denen sich ein Gerät
Vorrang verschaffen will. Sie schützen nicht davor, dass ein Gerät mit richtiger Uhr absichtlich
falsche Inhalte schickt, etwa Lösch-Vermerke für alle Städte. Koppel daher nur deine eigenen
Geräte. Wer den Code nicht hat, kann sich nicht verbinden.

Damit sich Geräte in **verschiedenen Netzen** finden, fragt der Browser einen öffentlichen
STUN-Server (Cloudflare, Google) nach seiner eigenen Adresse im Internet. Inhalte laufen nie
darüber, die Verbindung zwischen den Geräten ist verschlüsselt. Wer das nicht möchte, setzt im
Dialog **Nur im eigenen Netz verbinden**. Dann müssen beide Geräte im selben Netz sein. Einen
Relay-Server (TURN) gibt es nicht: In Netzen, die direkte Verbindungen sperren (manche Firmennetze
oder Mobilfunkanbieter), klappt der Abgleich nur, wenn beide Geräte ins selbe WLAN gehen.

Wo der Browser es erlaubt, scannt **Mit Kamera scannen** den Code auch direkt in der Seite.

**HTTPS:** Live-Kamerabild, Zwischenablage und Teilen erlauben Browser nur über HTTPS oder auf
`localhost`. Über HTTP (etwa `http://192.168.x.y:4321` oder der Container ohne TLS) fehlen deshalb
**Mit Kamera scannen** und „Teilen“; Kopieren nutzt dann einen älteren Weg, der meist noch geht.
Scannen mit der Kamera-App und Öffnen des Links funktioniert immer. GitHub Pages läuft über HTTPS. Im Homelab hilft ein
Reverse-Proxy mit TLS vor dem Container (z. B. Caddy oder Traefik). Der Abgleich selbst (WebRTC)
geht auch über HTTP.

Den QR-Code liest der Browser selbst, wo er das kann (Chrome auf Android und macOS), sonst
[jsQR](https://github.com/cozmo/jsQR). Gezeichnet wird er mit [uqr](https://github.com/unjs/uqr).

## Repos verknüpfen (GitHub und Gitea)

Jede Stadt lässt sich im Stadt-Panel unter **Repository** mit einem Repo verbinden,
etwa `github.com/besitzer/repo`, `besitzer/repo` (GitHub) oder
`http://gitea.lan:3000/besitzer/repo` (jede andere Adresse gilt als Gitea). Die Stadt wird dann
zum Abbild des Repos:

- Die Meilensteine des Repos (offene und geschlossene) erscheinen in der Stadt. Ein Meilenstein, der
  im Repo geschlossen wird, zählt als erreicht und landet in der Chronik.
- Eigene Meilensteine mit gleichem Titel werden beim ersten Abgleich übernommen statt verdoppelt.
  Eigene Meilensteine ohne Gegenstück bleiben erhalten und lassen sich weiter abhaken.
- Die letzte Änderung am Repo (GitHub: letzter Push) zählt als Aktivität. Ruht das Repo, raucht die
  Stadt.
- Wird das Repo archiviert, wird die Stadt zum Weltwunder.
- **Trennen** löst die Verknüpfung, die Meilensteine bleiben als eigene.

Schon beim **Gründen** lässt sich ein Repo angeben. **Prüfen** zeigt, welche Meilensteine es dort
gibt (der Projektname wird, falls leer, mit dem Repo-Namen gefüllt). Dann wählst du: verbinden
und übernehmen, einmalig als eigene Meilensteine kopieren (abhakbar, ohne Verbindung) oder nicht
übernehmen.

Abgeglichen wird beim Öffnen (wenn der letzte Abgleich mehr als 10 Minuten zurückliegt) und mit
**Abgleichen**. Ohne Token gilt: nur öffentliche Repos, nur lesend. Verknüpfte Meilensteine
pflegst du dann im Repo, in der App sind sie schreibgeschützt. GitHub erlaubt ohne Anmeldung 60
Abrufe pro Stunde und IP-Adresse, ein Abgleich braucht zwei.

### Mit Token: private Repos und Ändern im Repo

Unter dem verknüpften Repo führt **Token für … hinterlegen** zu einem Feld für einen Zugriffstoken.
Er gilt für den ganzen Server (alle Städte an GitHub bzw. an diesem Gitea). Die App prüft ihn beim
Speichern und zeigt, wem er gehört. Mit Token:

- liest die App auch **private Repos**. Scheitert beim Gründen die Prüfung eines Repos, bietet sie
  das Token-Feld gleich an,
- lassen sich verknüpfte Meilensteine in der App **abhaken und wieder öffnen**. Das schließt bzw.
  öffnet sie im Repo,
- legt **Hinzufügen** neue Meilensteine **im Repo** an (abschaltbar mit „Im Repo anlegen“, dann
  bleiben sie wie bisher eigene),
- gilt bei GitHub das Limit von 5000 Abrufen pro Stunde.

Löschen und Umbenennen verknüpfter Meilensteine geht weiterhin nur im Repo, denn dort können Issues
und PRs daran hängen. Der kleine Pfeil ↗ neben einem verknüpften Meilenstein öffnet ihn im Repo,
**Meilensteine auf GitHub/Gitea** unter dem Repo die Übersicht. Danach **Abgleichen**, dann
verschwindet ein dort gelöschter Meilenstein auch hier.

| Server | Token                                                                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub | [Fine-grained Token](https://github.com/settings/personal-access-tokens/new) mit Zugriff auf die Repos und **Issues: Read and write** (Meilensteine gehören dazu) |
| Gitea  | Einstellungen → Anwendungen, mit **issue: Lesen und Schreiben**, **repository: Lesen** und **user: Lesen**                                                        |

Der Token bleibt auf dem Gerät: Er steht nicht im Reich, nicht im Export und geht nicht in den
Abgleich mit anderen Geräten. Jedes Gerät braucht ihn also einmal selbst.

**Im Browser** ist er mit einem **Passwort** verschlüsselt, das du beim ersten Token festlegst
(mindestens 8 Zeichen, gilt für alle Tokens in diesem Browser). Daraus wird per PBKDF2 (SHA-256,
600 000 Runden) ein AES-256-GCM-Schlüssel. Im `localStorage` (`reich-der-projekte:tokens`) stehen nur
Salt, ein Prüfwert und die verschlüsselten Tokens, nie das Passwort. Nach dem Entsperren hält der
Tab den Schlüssel im `sessionStorage`, Neuladen fragt also nicht erneut. Ein neuer Tab oder ein
Neustart des Browsers fragt einmal nach dem Passwort. Bis dahin sind Städte mit Token gesperrt: Der
Abgleich lässt sie aus, statt es ohne Token zu versuchen. **Sperren** vergisst den Schlüssel sofort.
**Passwort vergessen?** löscht die verschlüsselten Tokens, danach hinterlegst du sie neu.

Das schützt den Token, wenn jemand an die Daten des Browsers kommt (Profilordner, Backup,
DevTools). Gegen ein fremdes Skript, das in der entsperrten Seite selbst läuft, hilft es nicht.

**In der Desktop-App** liegt er im Schlüsselbund des Systems (macOS Schlüsselbund,
Windows-Anmeldeinformationsverwaltung, unter Linux der Secret Service, etwa GNOME Keyring oder
KWallet), ein Passwort braucht es dort nicht. Gibt es unter Linux keinen Secret Service, fragt die
App nach einem Passwort und verschlüsselt wie im Browser. **Token entfernen** löscht ihn wieder.

**Gitea** antwortet Browsern von anderen Adressen nur mit freigeschaltetem CORS. In der `app.ini`
des Gitea-Servers:

```ini
[cors]
ENABLED = true
ALLOW_DOMAIN = *
METHODS = GET,HEAD,POST,PATCH,OPTIONS
HEADERS = Content-Type,Authorization
```

Nur lesen ohne Token reicht `METHODS = GET,HEAD,OPTIONS` ohne `HEADERS`. Für den Token braucht es
`Authorization`, für das Ändern `POST` und `PATCH`.

Von GitHub Pages aus (HTTPS) blockiert der Browser Abrufe an einen Gitea-Server über HTTP. Gitea-Repos
lassen sich daher nur aus dem Container im Homelab, mit `pnpm dev` oder in der Desktop-App
abgleichen, solange Gitea kein HTTPS hat.

## Desktop-App (Tauri)

Dieselbe Oberfläche läuft als Desktop-App mit [Tauri](https://v2.tauri.app) für Windows, macOS und
Linux. Die Dateien aus `dist/` stecken direkt in der App, ein Webserver ist nicht nötig. Die
Tauri-Teile liegen in `src-tauri/`.

Voraussetzungen auf dem Rechner, auf dem gebaut wird (Details: [Prerequisites](https://v2.tauri.app/start/prerequisites/)):

- [Rust](https://rustup.rs) (mindestens 1.92)
- **Windows:** Microsoft C++ Build Tools und WebView2 (ab Windows 11 vorhanden)
- **macOS:** Xcode Command Line Tools (`xcode-select --install`)
- **Linux (Debian/Ubuntu):** `libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev
libayatana-appindicator3-dev librsvg2-dev`
- **Fedora Linux:** `sudo dnf install openssl3-libs webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel && sudo dnf group install c-development`

| Befehl               | Zweck                                                                |
| -------------------- | -------------------------------------------------------------------- |
| `pnpm desktop`       | App im Entwicklungsmodus starten (mit `astro dev` im Hintergrund)    |
| `pnpm desktop.build` | Installer für das aktuelle System bauen                              |
| `pnpm desktop.icon`  | Linux: `.desktop`-Datei anlegen, damit die Taskleiste das Icon zeigt |

Die Installer landen in `src-tauri/target/release/bundle/` (z. B. `.msi`/`.exe`, `.dmg`, `.deb`,
`.AppImage`). Gebaut wird immer für das System, auf dem der Befehl läuft. Die Versionsnummer im
Dateinamen kommt aus dem letzten Git-Tag (`v0.5.1` → `0.5.1`, siehe `scripts/tauri.mjs`); ohne Tag
gilt der Platzhalter `0.0.0`.

In der App läuft die Oberfläche unter `/`, auf GitHub Pages unter `/reich-der-projekte/`. Das
erkennt `astro.config.ts` an `TAURI_ENV_PLATFORM`, das Tauri beim Starten und Bauen setzt. Der
Container baut mit `BASE_PATH=/` (siehe `Dockerfile`); `BASE_PATH` überschreibt `base` generell.

Ein **AppImage für Linux** baut der GitHub-Workflow `Desktop AppImage`, sobald auf GitHub ein
Release veröffentlicht wird, und hängt es an dieses Release. Von Hand: „Run workflow“ mit dem
Release-Tag.

Oben rechts zeigt die App ihre **Version**. Das AppImage aus dem Release **aktualisiert sich
selbst**: Beim Start fragt es `latest.json` im neuesten GitHub-Release ab; gibt es eine neuere
Version, erscheint „Update auf x.y.z“. Ein Klick lädt sie, ersetzt das AppImage und startet neu. Ein
Klick auf die Versionsnummer sucht erneut. Updates sind signiert; dafür braucht das GitHub-Repo
einmalig ein Schlüsselpaar aus `pnpm tauri signer generate -w ~/.tauri/reich.key`:

| Wo auf GitHub (Settings → Secrets and variables → Actions) | Inhalt                         |
| ---------------------------------------------------------- | ------------------------------ |
| Variable `TAURI_UPDATER_PUBKEY`                            | Inhalt von `reich.key.pub`     |
| Secret `TAURI_SIGNING_PRIVATE_KEY`                         | Inhalt von `reich.key`         |
| Secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`                | Passwort (falls eines gesetzt) |

Ohne diese Einträge baut der Workflow das AppImage wie bisher, nur ohne Updater und ohne
`latest.json`. Lokale Builds (`pnpm desktop.build`) haben den Updater nur, wenn
`TAURI_UPDATER_PUBKEY` gesetzt ist; `.deb`/`.rpm`/Windows/macOS-Builds zeigen nur die Version, weil
das Release nur ein AppImage enthält.

Die Daten liegen in der App im `localStorage` ihrer WebView, getrennt von den Daten im Browser.
Übertragen lässt sich ein Reich mit **Mit Gerät abgleichen** oder Exportieren/Importieren.

Links nach draußen (Repo, Meilensteine, Token-Seiten, Quellcode) öffnet die App im Browser des
Systems (`tauri-plugin-opener`, erlaubt sind nur `http://`, `https://`, `mailto:` und `tel:`).

Unter Linux schaltet die App in WebKitGTK WebRTC und die Kamera ein (`src-tauri/src/lib.rs`), das
braucht WebKitGTK ab 2.38 mit WebRTC-Unterstützung. Unter macOS fragt das System beim ersten
Scannen nach der Kamera (Text dafür in `src-tauri/Info.plist`).

Steht der Abgleich-Dienst hinter einem Proxy mit **mTLS** (Client-Zertifikat), importiert man das
Zertifikat einmal unter Abgleich-Dienst → **Client-Zertifikat** als `.p12`- oder `.pfx`-Datei mit
Passwort. Die App legt Schlüssel und Zertifikat im Schlüsselbund des Systems ab und behält die
Datei nicht. Die Abrufe zum Dienst laufen dann in Rust (`src-tauri/src/sync_fetch.rs`, reqwest mit
rustls), nicht im WebView, auf Linux, macOS und Windows gleich. Das Zertifikat gilt für genau eine
Adresse (`https://…`), nur dorthin geht `sync_fetch`, ohne Umleitungen; alles andere läuft wie
bisher über das WebView. Das Serverzertifikat muss von einer öffentlichen Stelle stammen (Wurzeln
von Mozilla, `webpki-roots`), wie im Browser auch.

Aus PEM-Dateien (früher unter Linux `~/.config/ch.devn.reich-der-projekte/client.crt` und
`client.key`, die liest die App nicht mehr) wird so eine `.p12`:
`openssl pkcs12 -export -in client.crt -inkey client.key -out client.p12`. Prüfen lässt sich der
Dienst mit `curl --cert client.crt --key client.key https://…/v1/health`.

## Abgleich-Dienst für unterwegs

Der direkte Abgleich braucht beide Geräte gleichzeitig. Für unterwegs gibt es zusätzlich den
**Abgleich-Dienst**. Er hält einen Stand deines Reichs bereit:
Jedes Gerät holt ihn, führt ihn mit dem eigenen zusammen (wie oben beschrieben) und legt das
Ergebnis zurück. Die Geräte müssen dafür nicht gleichzeitig online sein.

**Ende-zu-Ende verschlüsselt:** Beim Einrichten erzeugt das Gerät einen zufälligen Sync-Schlüssel.
Daraus leitet es die Kennung des Reichs auf dem Dienst, einen Zugangs-Token und den AES-Schlüssel
ab (HKDF, AES-256-GCM). Der Dienst sieht nur verschlüsselte, komprimierte Daten, nie den Schlüssel
und nie Städte oder Notizen. Vom Token speichert er nur den Hash.

In der App unter **Abgleich-Dienst**:

1. Erstes Gerät: **Dieses Gerät zuerst einrichten**, Adresse des Dienstes und deinen
   **Zugangscode** eingeben. Beides bekommst du vom Betreiber des Dienstes. Der Zugangscode wird
   nur hier gebraucht und nicht auf dem Gerät gespeichert.
2. **Weiteres Gerät verbinden** zeigt einen QR-Code mit Link (`…/#sync=RDS1,…`). Mit der
   Kamera-App des anderen Geräts scannen oder den Link hinüberschicken. Das andere Gerät zeigt
   den Dienst an und verbindet erst nach Bestätigung.
3. Danach gleicht die App von selbst ab: beim Öffnen, beim Zurückwechseln in die App, wenn das
   Netz wieder da ist, wenige Sekunden nach jeder Änderung und alle zwei Minuten, solange die App
   sichtbar ist. So kommen auch Änderungen anderer Geräte oder der KI an, ohne dass du etwas tust.
   Den Abstand stellst du im selben Fenster ein (aus, 2, 5, 15 oder 60 Minuten oder einmal am
   Tag); er gilt für dieses Gerät. Der grüne Punkt am Knopf zeigt die Verbindung, rot einen
   Fehler.

Der Sync-Code ist der Schlüssel zu deinem Reich: Wer ihn hat, kann es lesen und ändern. Gib ihn
nur an eigene Geräte. Uhrenvergleich und Prüfung auf Zeitangaben aus der Zukunft gelten auch
hier, verglichen wird mit der Uhr des Dienstes. **Trennen** beendet den Abgleich auf diesem Gerät,
der Stand bleibt überall erhalten.

In der Desktop-App liegt der Sync-Schlüssel im Schlüsselbund des Systems, im `localStorage` nur die
Adresse des Dienstes. Im Browser und ohne Schlüsselbund bleibt der Schlüssel im `localStorage`;
ein solcher Eintrag gilt weiter, bis man neu verbindet.

Ist dein Zugang abgelaufen oder gesperrt, holt die App weiter Neues vom Dienst, legt aber nichts
mehr ab. Deine Änderungen bleiben auf dem Gerät, und der Knopf zeigt einen roten Punkt.

Die App braucht dafür **HTTPS** (oder `localhost`), denn ohne sichere Verbindung gibt der Browser
keine Verschlüsselung frei. Läuft die App über HTTPS, muss auch der Dienst über HTTPS erreichbar
sein, sonst blockiert der Browser die Anfragen.

## Mit KI steuern

Claude Code, Claude Desktop oder ein anderer MCP-Client kann dein Reich lesen und ändern: „Zeige
die Städte“, „Hake Skizzen in Traumi ab“, „Was rät mir der Rat?“. Dafür gibt es einen
MCP-Server, der als weiteres Gerät am [Abgleich-Dienst](#abgleich-dienst-für-unterwegs) hängt.
Er entschlüsselt lokal; der Dienst sieht weiterhin nur verschlüsselte Daten. Änderungen stehen in
der Chronik mit einem kleinen „KI“ daneben.

Der Server ist eine einzelne Datei und braucht nur Node 26 oder neuer. Jedes Release hat sie als
`reich-mcp.js` dabei, mit Prüfsumme:

```sh
mkdir -p ~/.local/share/reich-mcp && cd ~/.local/share/reich-mcp
curl -fsSLO https://github.com/vanvuongngo/reich-der-projekte/releases/latest/download/reich-mcp.js
curl -fsSLO https://github.com/vanvuongngo/reich-der-projekte/releases/latest/download/reich-mcp.js.sha256
sha256sum -c reich-mcp.js.sha256
```

Dann den Sync-Code aus der App (unter Abgleich-Dienst) in `~/.config/reich-der-projekte/mcp.json`
eintragen, Rechte 600, und den Server einbinden:

```json
{ "realms": [{ "slug": "reich", "sync": "RDS1,…" }] }
```

```sh
chmod 600 ~/.config/reich-der-projekte/mcp.json
claude mcp add reich -- node ~/.local/share/reich-mcp/reich-mcp.js
```

Der Sync-Code gibt vollen Zugriff auf das Reich: nie auf der Kommandozeile übergeben. Mehrere
Reiche, nur Lesen, Client-Zertifikat, Löschen von Städten und alle Werkzeuge beschreibt
[mcp/README.md](mcp/README.md).

## Eigene Porträts

Die Berater im Ratssaal sind gezeichnete SVG-Porträts. Wer eigene Bilder möchte, legt sie als
`vera.webp`, `odo.webp`, `ilka.webp`, `ben.webp` bzw. `mina.webp` in `src/assets/portraits/` (Details
dort im README). Vorhandene Bilder ersetzen die Zeichnung, fehlende Bilder lassen sie stehen.

## Aufbau

```
src/
  lib/          Spiellogik ohne UI
    types.ts    Datenmodell (Projekt, Meilenstein, Chronik)
    hex.ts      Hex-Geometrie, Gelände, Platzierung neuer Städte
    game.ts     Stufen, Unruhe, Berater
    actions.ts  Zustandsänderungen + Chronik + Speichern
    storage.ts  localStorage, Import/Export, Beispieldaten
    realms.ts   Mehrere Reiche: Liste, Kurznamen, Adresse, Speicherschlüssel
    merge.ts    Zwei Stände eines Reichs zusammenführen
    pairing.ts  Kopplungs-Codes (QR/Text) und Übertragungsformat
    peer.ts     Direkte Verbindung zwischen Geräten (WebRTC)
    cloud.ts    Abgleich-Dienst: Verschlüsselung und Abgleich
    repo.ts     Repo-Adressen erkennen, GitHub/Gitea lesen und (mit Token) schreiben
    tokens.ts   Tokens je Server, nur auf diesem Gerät (verschlüsselt bzw. Schlüsselbund)
    sync.ts     Meilensteine mit dem Repo abgleichen
    roads.ts    Straßen: wer wen braucht, Kreise, Wege über die Felder
  components/   Qwik-Komponenten (eine Insel: reich.tsx; Abgleich: pairing.tsx, cloud.tsx, qr.tsx)
  integrations/ Build-Schritt: Service Worker für den Offline-Betrieb
  layouts/      Astro-Layout
  pages/        index.astro
```

## Deployment im Homelab

Die Seite läuft als Container mit nginx (ohne Root-Rechte, Port 8080).

```bash
docker build -t reich-der-projekte .
docker run --rm -p 8080:8080 reich-der-projekte
```

Bei jedem Push auf `main` prüft die CI den Code. Ist der Check grün, baut sie das Image und schiebt
es als `gitea.lan:3000/<USER>/reich-der-projekte:latest` (und mit dem Commit-Hash als Tag) in die
Gitea-Registry. Auf dem Server einmal den Besitzer eintragen, dann starten:

```bash
cp deploy/.env.example deploy/.env   # REGISTRY_OWNER=<USER> setzen
docker compose -f deploy/compose.yaml pull
docker compose -f deploy/compose.yaml up -d
```

Voraussetzungen für den Image-Job:

- Secrets `REGISTRY_USER` und `REGISTRY_TOKEN` im Repo (Token mit Recht `write:package`)
- Der Runner darf Docker nutzen (in der act_runner-Konfiguration ist `container.docker_host` nicht `-`)
- Die Registry läuft ohne HTTPS: Docker-Daemon auf Runner und Server braucht
  `"insecure-registries": ["gitea.lan:3000"]` in `/etc/docker/daemon.json`
