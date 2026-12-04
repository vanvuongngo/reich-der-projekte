# Reich der Projekte

<img src="public/reich-der-projekte.png" alt="Screenshot vom Reich der Projekte" />

Nebenprojekte als Städte auf einer Hex-Strategiekarte. Jede Stadt wächst mit erledigten
Meilensteinen (Lager → Dorf → Stadt → Großstadt → Metropole → Weltwunder), Ideen liegen als „?“ im
Nebel, und vernachlässigte Projekte rauchen. Fünf Berater im Ratssaal kommentieren Fokus,
Momentum, den nächsten Meilenstein, die Wochenbilanz und deine Ideen.

Gebaut mit [Astro](https://astro.build) 7.4.13 und [Qwik](https://qwik.dev) 2
(`@qwik.dev/astro` 1.2.0, `@qwik.dev/core` 2.0.0-rc.5).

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
**Exportieren**/**Importieren** unten auf der Seite sicherst du dein Reich als JSON-Datei oder
überträgst es auf ein anderes Gerät.

## Repos verknüpfen (GitHub und Gitea)

Jede Stadt lässt sich im Stadt-Panel unter **Repository** mit einem öffentlichen Repo verbinden,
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
pflegst du im Repo, in der App sind sie schreibgeschützt. GitHub erlaubt ohne Anmeldung 60 Abrufe
pro Stunde und IP-Adresse, ein Abgleich braucht zwei.

**Gitea** antwortet Browsern von anderen Adressen nur mit freigeschaltetem CORS. In der `app.ini`
des Gitea-Servers:

```ini
[cors]
ENABLED = true
ALLOW_DOMAIN = *
METHODS = GET,HEAD,OPTIONS
```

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

| Befehl               | Zweck                                                                |
| -------------------- | -------------------------------------------------------------------- |
| `pnpm desktop`       | App im Entwicklungsmodus starten (mit `astro dev` im Hintergrund)    |
| `pnpm desktop.build` | Installer für das aktuelle System bauen                              |
| `pnpm desktop.icon`  | Linux: `.desktop`-Datei anlegen, damit die Taskleiste das Icon zeigt |

Die Installer landen in `src-tauri/target/release/bundle/` (z. B. `.msi`/`.exe`, `.dmg`, `.deb`,
`.AppImage`). Gebaut wird immer für das System, auf dem der Befehl läuft.

In der App läuft die Oberfläche unter `/`, auf GitHub Pages unter `/reich-der-projekte/`. Das
erkennt `astro.config.ts` an `TAURI_ENV_PLATFORM`, das Tauri beim Starten und Bauen setzt. Der
Container baut mit `BASE_PATH=/` (siehe `Dockerfile`); `BASE_PATH` überschreibt `base` generell.

Ein **AppImage für Linux** baut der GitHub-Workflow `Desktop AppImage`, sobald auf GitHub ein
Release veröffentlicht wird, und hängt es an dieses Release. Von Hand: „Run workflow“ mit dem
Release-Tag.

Die Daten liegen in der App im `localStorage` ihrer WebView, getrennt von den Daten im Browser.
Übertragen lässt sich ein Reich mit Exportieren/Importieren.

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
    repo.ts     Repo-Adressen erkennen, GitHub/Gitea lesen
    sync.ts     Meilensteine mit dem Repo abgleichen
  components/   Qwik-Komponenten (eine Insel: reich.tsx)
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
es als `gitea.lan:3000/vvng/reich-der-projekte:latest` (und mit dem Commit-Hash als Tag) in die
Gitea-Registry. Auf dem Server:

```bash
docker compose -f deploy/compose.yaml pull
docker compose -f deploy/compose.yaml up -d
```

Voraussetzungen für den Image-Job:

- Secrets `REGISTRY_USER` und `REGISTRY_TOKEN` im Repo (Token mit Recht `write:package`)
- Der Runner darf Docker nutzen (in der act_runner-Konfiguration ist `container.docker_host` nicht `-`)
- Die Registry läuft ohne HTTPS: Docker-Daemon auf Runner und Server braucht
  `"insecure-registries": ["gitea.lan:3000"]` in `/etc/docker/daemon.json`
