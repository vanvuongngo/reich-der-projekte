# reich-mcp

MCP-Server für Reich der Projekte: Claude Code, Claude Desktop oder ein anderer MCP-Client
kann damit das Reich lesen und ändern.

Der Server ist ein weiteres Gerät am Abgleich-Dienst. Er holt den Stand mit dem Sync-Code und
entschlüsselt ihn lokal. Beim Lesen legt er nichts ab. Eine Änderung holt den aktuellen Stand,
wendet sie mit denselben Regeln wie die App an und legt das Ergebnis verschlüsselt zurück;
gleichzeitige Änderungen auf anderen Geräten werden zusammengeführt. Der Dienst sieht weiterhin
nur verschlüsselte Daten.

## Herunterladen oder bauen

Jedes Release auf GitHub hat den fertigen Server als `reich-mcp.js` dabei, mit Prüfsumme
`reich-mcp.js.sha256` (gebaut von `.github/workflows/mcp-release.yml`). Die Datei braucht nur
Node 26+, kein `node_modules`:

```sh
mkdir -p ~/.local/share/reich-mcp && cd ~/.local/share/reich-mcp
curl -fsSLO https://github.com/vanvuongngo/reich-der-projekte/releases/latest/download/reich-mcp.js
curl -fsSLO https://github.com/vanvuongngo/reich-der-projekte/releases/latest/download/reich-mcp.js.sha256
sha256sum -c reich-mcp.js.sha256
```

Zum Aktualisieren dieselben Befehle noch einmal, dann in Claude Code `/mcp` → `reich` →
„Reconnect“.

Selbst bauen:

```sh
pnpm install
pnpm --filter reich-mcp build   # ergibt mcp/dist/reich-mcp.js
```

Unten steht `/pfad/zu/mcp/dist/reich-mcp.js`; mit der heruntergeladenen Datei stattdessen
`~/.local/share/reich-mcp/reich-mcp.js`.

## Einrichten

Den Sync-Code gibt es in der App unter Abgleich. Er gibt vollen Zugriff auf das Reich: Er
gehört nur in die Konfiguration und nirgends sonst hin.

Den Code nie auf der Kommandozeile übergeben (auch nicht per `claude mcp add --env` oder
`echo … >> ~/.bashrc`), sonst landet er in der Shell-History.

### Ein Reich: Umgebungsvariable `REICH_SYNC`

Wer `REICH_SYNC` nutzt, trägt sie mit einem Editor in `~/.bashrc` bzw. `~/.zshrc` ein:

```sh
# ~/.bashrc oder ~/.zshrc
export REICH_SYNC='RDS1,…'
# optional: Name des Reichs (Standard „reich“), nur lesen, Aufgeben von Städten erlauben
# export REICH_SLUG=arbeit
# export REICH_READ_ONLY=1
# export REICH_ALLOW_DELETE=1
```

Die Datei ist oft für alle Nutzer des Rechners lesbar, deshalb `chmod 600 ~/.bashrc` (bzw.
`~/.zshrc`). Danach eine neue Shell öffnen, Claude Code darin starten und den Server ohne Code
einbinden:

```sh
claude mcp add reich -- node /pfad/zu/mcp/dist/reich-mcp.js
```

Ob die Variable ankommt, zeigt `list_realms`. Clients, die nicht aus einer Shell starten (etwa
Claude Desktop), lesen `~/.bashrc` nicht: Dort die Konfigurationsdatei nutzen.

### Mehrere Reiche: Konfigurationsdatei

Die Sync-Codes stehen in `~/.config/reich-der-projekte/mcp.json`, Rechte 600. Ist `REICH_SYNC`
gesetzt, gilt nur die Variable und die Datei wird nicht gelesen.

```json
{
  "realms": [
    { "slug": "arbeit", "sync": "RDS1,…" },
    { "slug": "privat", "sync": "RDS1,…", "readOnly": true }
  ],
  "default": "arbeit",
  "allowDelete": false
}
```

Mit `readOnly` bietet der Server für dieses Reich nur die Lese-Werkzeuge an. `delete_city` gibt
es nur mit `"allowDelete": true`.

```sh
chmod 600 ~/.config/reich-der-projekte/mcp.json
claude mcp add reich -- node /pfad/zu/mcp/dist/reich-mcp.js
```

Den zuletzt gelesenen Stand legt der Server unter `~/.local/state/reich-mcp/` ab (Rechte 600).
So geht Lesen auch, wenn der Dienst kurz nicht erreichbar ist. Ändern geht nur mit Verbindung:
Ohne Dienst meldet der Server `SYNC_FAILED` und speichert nichts.

### Client-Zertifikat

Verlangt der Abgleich-Dienst ein Client-Zertifikat (mutual TLS), meldet der Server „Der
Abgleich-Dienst verlangt ein Client-Zertifikat“. Dann das Zertifikat in der Konfigurationsdatei
angeben, als PEM-Paar oder als PKCS#12-Datei (.p12/.pfx, etwa aus dem Browser exportiert):

```json
{
  "realms": [{ "slug": "arbeit", "sync": "RDS1,…" }],
  "clientCert": { "pfx": "~/.config/reich-der-projekte/client.p12", "passphrase": "…" }
}
```

oder `"clientCert": { "cert": "~/…/client.crt", "key": "~/…/client.key" }`. Pfade sind absolut
oder beginnen mit `~/`. Das Zertifikat gilt für alle Reiche. Schlüssel und .p12-Datei gehören
auf Rechte 600, die Konfigurationsdatei ohnehin.

Mit `REICH_SYNC` stattdessen `REICH_CLIENT_CERT` und `REICH_CLIENT_KEY` oder `REICH_CLIENT_PFX`
und `REICH_CLIENT_PASSPHRASE` in `~/.bashrc` bzw. `~/.zshrc` eintragen.

Passen Datei, Schlüssel oder Passwort nicht, startet der Server nicht und sagt das. Mit
Zertifikat geht der Abruf nicht über einen Proxy aus `NODE_USE_ENV_PROXY`.

## Werkzeuge

In Claude Code zeigt `/mcp` → `reich` → „View tools“ alle Werkzeuge mit ihren Parametern.

Lesen:

| Werkzeug        | Wofür                                                      |
| --------------- | ---------------------------------------------------------- |
| `list_realms`   | Konfigurierte Reiche mit Namen und Zahl der Städte         |
| `list_cities`   | Überblick, filterbar nach Status, Provinz und brachliegend |
| `get_city`      | Eine Stadt mit Meilensteinen, Straßen, Notiz und Repo      |
| `get_advice`    | Was der Rat empfiehlt                                      |
| `get_chronicle` | Was zuletzt passiert ist                                   |

Ändern (nicht in Reichen mit `readOnly`):

| Werkzeug             | Wofür                                                  |
| -------------------- | ------------------------------------------------------ |
| `create_city`        | Stadt gründen, mit Provinz, Status und Meilensteinen   |
| `update_city`        | Name, Provinz oder Notiz ändern                        |
| `set_status`         | idee, aktiv, pausiert oder fertig (Weltwunder)         |
| `add_milestone`      | Meilenstein anhängen                                   |
| `set_milestone_done` | Meilenstein abhaken oder wieder öffnen                 |
| `rename_milestone`   | Meilenstein umbenennen                                 |
| `remove_milestone`   | Meilenstein löschen                                    |
| `set_progress`       | Fortschritt von Hand, nur für Städte ohne Meilensteine |
| `add_road`           | Straße „city braucht needs“ bauen                      |
| `remove_road`        | Straße abreißen                                        |
| `delete_city`        | Stadt aufgeben, nur mit `allowDelete`, mit Namen       |

Städte lassen sich über Kennung (`p…`) oder Namen ansprechen, Meilensteine über Kennung (`m…`)
oder Text. Fehler beginnen mit einem Code wie `NOT_FOUND`, `AMBIGUOUS`, `INVALID`, `CYCLE`,
`READ_ONLY` oder `SYNC_FAILED`.

Was der Server ändert, steht in der Chronik der App mit einem kleinen „KI“ daneben; der Name des
Clients (z. B. `claude-code`) steht im Tooltip. Meilensteine aus verknüpften Repos ändert der
Server nicht, die werden im Repo geschlossen.

Die Werkzeuge selbst stehen in `src/lib/core/tools.ts`, damit sie dieselben Regeln nutzen wie
die App.
