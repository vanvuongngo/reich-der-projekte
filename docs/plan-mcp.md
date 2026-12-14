# Plan: Das Reich per KI steuern (MCP) und eine Schnittstelle für Erweiterungen

Stand: 2026-12-14. Phase 1 bis 3 umgesetzt (PR A #63, PR B #64, PR C).

## Ziel

- Ein KI-Agent (Claude Code, Claude Desktop, jeder MCP-Client) kann das Reich lesen und ändern:
  Städte anlegen, Meilensteine abhaken, Status setzen, Straßen bauen, den Rat befragen.
- Die statische Seite und das Hosting bleiben unverändert. Die Ende-zu-Ende-Verschlüsselung bleibt.
- Später kann dieselbe Schnittstelle in der Seite angeboten werden (`window.reich`, WebMCP).

## Grundidee: der MCP-Server ist ein weiteres Gerät

```
Claude ──stdio──▶ reich-mcp (lokal) ──holen/zurücklegen, verschlüsselt──▶ Abgleich-Dienst ◀── Browser / Desktop-App
                     │
                     └─ src/lib/core: dieselben Regeln wie die App (apply + mergeRealm)
```

- `reich-mcp` meldet sich mit dem Sync-Code eines Reichs an, wie ein neues Gerät.
- Jede schreibende Aktion: Stand holen und zusammenführen, Änderung anwenden, zurücklegen.
  Parallele Änderungen am Handy oder im Browser fängt `mergeRealm` auf (Zeitstempel pro Feld,
  Grabsteine für Gelöschtes).
- Kein Dateimodus (Export/Import) in v1: Der Server braucht den Abgleich-Dienst. Nachrüsten ginge
  später, weil nur die Quelle des Stands wechselt.

---

## Phase 1: Kern von Speicherung und Oberfläche trennen (Voraussetzung)

Heute macht jede Funktion in `src/lib/actions.ts` alles auf einmal: Sie ändert den Qwik-Store
(`RealmState`), schreibt die Chronik, ruft `commit()` auf (localStorage und Abgleich planen) und
zeigt Meldungen (`showToast` mit `setTimeout`). `realmOf()` liest den Reichsnamen über
`realmMeta()` aus dem localStorage. Das läuft so nicht in Node.

**Neu: `src/lib/core/ops.ts`, rein und ohne Browser-APIs**

```ts
export type Op =
  | {
      type: 'createCity';
      name: string;
      cat: CategoryKey;
      status: Status;
      milestones: string[];
      note?: string;
    }
  | { type: 'updateCity'; id: string; patch: { name?: string; cat?: CategoryKey; note?: string } }
  | { type: 'setStatus'; id: string; status: Status }
  | { type: 'addMilestone'; id: string; text: string }
  | { type: 'setMilestoneDone'; id: string; msId: string; done: boolean }
  | { type: 'removeMilestone'; id: string; msId: string }
  | { type: 'setProgress'; id: string; value: number }
  | { type: 'addRoad'; id: string; needId: string }
  | { type: 'removeRoad'; id: string; needId: string }
  | { type: 'setSeaTopic'; id: string; topic: string | undefined }
  | { type: 'deleteCity'; id: string };

export interface Ctx {
  now: number;
  newId: (prefix: string) => string;
}

export interface Outcome {
  changed: boolean; // ohne Änderung nicht speichern
  toast?: string; // kurze Rückmeldung, z. B. „Meilenstein erreicht“
  id?: string; // neue Stadt bzw. neuer Meilenstein
  log: string[]; // neue Chronik-Einträge
}

export class OpError extends Error {
  constructor(
    public code: OpErrorCode,
    message: string
  ) {
    super(message);
  }
}
export type OpErrorCode =
  'NOT_FOUND' | 'REMOTE_MILESTONE' | 'HAS_MILESTONES' | 'CYCLE' | 'LIMIT' | 'INVALID';

/** Der Teil des Zustands, den Änderungen brauchen. Passt auf den Store der App und auf ein Realm. */
export interface Draft {
  projects: Project[];
  chronicle: ChronicleEntry[];
  deleted: Record<string, number>;
}

/** Führt eine Änderung direkt auf `d` aus (Chronik, Stempel, Grabsteine inklusive). */
export function apply(d: Draft, op: Op, ctx?: Ctx): Outcome;
```

- Die Regeln wandern aus `actions.ts` hierher: `celebrate`, `log`, `touch`, `tombstone`, die
  Straßenprüfungen (`wouldCycle`, `NEEDS_MAX`), `placeCity`.
- `apply` ändert den Stand direkt, statt eine Kopie zurückzugeben. So bleibt die Reaktivität
  des Qwik-Stores feingranular; wer den Ausgangsstand braucht (MCP-Server), klont vorher.
- Die Funktionen in `actions.ts` werden dünn: `apply(s, op)` auf dem Store, dann Meldung und
  `commit(s)`. Ihre Signaturen bleiben gleich, die Komponenten merken nichts davon.
- Was Netz oder Tokens braucht (`toggleRemote`, `addRepoMilestone`, Repo-Abgleich, `moveProject`,
  `foundElsewhere` über mehrere Reiche), bleibt vorerst in `actions.ts`. `apply` lehnt verknüpfte
  Meilensteine mit `REMOTE_MILESTONE` ab.
- Umstellung Aktion für Aktion. Die bestehenden Tests in `actions.test.ts` müssen dabei grün
  bleiben, das ist die Absicherung.
- Neue Tests in `core/ops.test.ts`: jede Op einzeln, und für jede Op: Zusammenführen mit dem alten
  Stand verliert die Änderung nicht.
- Stand: umgesetzt in PR A (#63).

**Gemeinsame Tool-Beschreibungen: `src/lib/core/tools.ts`**

Name, Beschreibung, JSON-Schema für Ein- und Ausgabe und die Abbildung auf `Op`, einmal
definiert. MCP-Server (Phase 2) und Seiten-API/WebMCP (Phase 4) nutzen dieselbe Datei.

---

## Phase 2: Paket `mcp/` mit den lesenden Tools

- Workspace-Paket `mcp/` (`pnpm-workspace.yaml` um `packages: [mcp]` ergänzen), Abhängigkeit
  `@modelcontextprotocol/sdk`, Transport stdio.
- Bundle per esbuild zu einer Datei `mcp/dist/reich-mcp.js`, die `src/lib/core`, `cloud.ts` und
  `merge.ts` direkt einbindet. Node 20+ hat `fetch` und `crypto.subtle`, `cloud.ts` läuft also ohne
  Anpassung (vorher prüfen, ob `cloud.ts` etwas aus `realms.ts` mit localStorage-Zugriff braucht;
  `createRealm`/`scopedKey` gehören dann hinter einen Parameter).
- Gerätespeicher: `~/.local/state/reich-mcp/<reich>.json`, also der letzte zusammengeführte Stand.
  Damit gehen eigene Änderungen nicht verloren, wenn der Dienst kurz nicht erreichbar ist (wie im
  Browser).

**Konfiguration** `~/.config/reich-der-projekte/mcp.json` (Rechte 0600):

```json
{
  "realms": [
    { "slug": "arbeit", "sync": "<Sync-Code aus der App>" },
    { "slug": "privat", "sync": "<Sync-Code>", "readOnly": true }
  ],
  "default": "arbeit",
  "allowDelete": false
}
```

Oder für ein einzelnes Reich als Umgebungsvariable `REICH_SYNC`. Lesen nutzt `peekRealm` und legt
nichts ab; der zuletzt gelesene Stand liegt in `~/.local/state/reich-mcp/` für Offline-Lesen.
Stand: umgesetzt in PR B (Lese-Werkzeuge), Anleitung in `mcp/README.md`.

**Einbinden**

```sh
claude mcp add reich -- node /pfad/zu/reich-der-projekte/mcp/dist/reich-mcp.js
```

---

## Phase 3: die schreibenden Tools

Ablauf jeder Schreibaktion im Server:

1. `syncOnce(cfg, cache)` holt den aktuellen Stand und führt zusammen.
2. Die Stadt auflösen (siehe unten), `apply(realm, op, ctx)`.
3. `syncOnce(cfg, neu)` legt zurück. Bei Konflikt (ein anderes Gerät war schneller) erledigt
   `syncOnce` das Wiederholen schon selbst.
4. Cache schreiben, Antwort mit Ergebnis und Effekten.

Kennzeichnung in der Chronik: Einträge vom Agenten bekommen ein optionales Feld `by: 'ki'` (oder
den Client-Namen aus dem MCP-Handshake). Dafür muss `parseRealm` das Feld durchlassen und
`mergeChronicle` es behalten, und die Chronik zeigt ein kleines Symbol. Ausweichlösung ohne
Formatänderung: Präfix im Text.
Stand: umgesetzt in PR C. `by` ist der Client-Name aus dem Handshake (höchstens 40 Zeichen,
sonst „ki“), die Chronik zeigt ein „KI“ mit dem Namen im Tooltip. Ändern geht nur mit
Verbindung zum Dienst; ohne gibt es `SYNC_FAILED` statt einer Warteschlange.

---

## Tool-Schemas

### Gemeinsame Regeln

- **`realm`** (optional bei allen Tools): Slug aus der Konfiguration, sonst gilt `default`.
- **`city`**: die ID (`p…`) oder der genaue Name, ohne Groß-/Kleinschreibung. Bei mehreren
  Treffern gibt es den Fehler `AMBIGUOUS` mit der Liste der Kandidaten. Das hilft Modellen, die
  eher Namen als IDs nennen.
- **`milestone`**: die ID (`m…`) oder der genaue Text.
- Antworten haben `structuredContent` passend zum `outputSchema` und zusätzlich einen kurzen Text
  für Clients ohne strukturierte Ausgabe.
- Fehler kommen mit `isError: true` und dem Text `CODE: Meldung`. Codes: `NOT_FOUND`, `AMBIGUOUS`,
  `REMOTE_MILESTONE`, `HAS_MILESTONES`, `CYCLE`, `LIMIT`, `INVALID`, `READ_ONLY`, `DELETE_DISABLED`,
  `SYNC_FAILED`, `CLOCK_SKEW` (aus `futureStamp`).
- Längengrenzen sind Vorschläge, damit Modelle das Reich nicht mit Text überfluten. Abzustimmen mit
  `parseRealm`, das heute für Städtenamen und Notizen keine harten Grenzen setzt.

Wiederverwendete Teile:

```json
{
  "$defs": {
    "realm": {
      "type": "string",
      "maxLength": 32,
      "description": "Slug des Reichs; ohne Angabe das Standardreich."
    },
    "city": {
      "type": "string",
      "minLength": 1,
      "maxLength": 80,
      "description": "ID (p…) oder genauer Name der Stadt."
    },
    "category": { "type": "string", "enum": ["code", "kreativ", "business", "lernen", "leben"] },
    "status": {
      "type": "string",
      "enum": ["idee", "aktiv", "pausiert", "fertig"],
      "description": "idee = im Nebel, aktiv = in Arbeit, pausiert, fertig = Weltwunder"
    },
    "cityBrief": {
      "type": "object",
      "properties": {
        "id": { "type": "string" },
        "name": { "type": "string" },
        "category": { "$ref": "#/$defs/category" },
        "status": { "$ref": "#/$defs/status" },
        "progress": { "type": "integer", "minimum": 0, "maximum": 100 },
        "level": { "type": "string", "description": "Stufe aus LEVELS, z. B. Dorf, Stadt" },
        "milestones": {
          "type": "object",
          "properties": { "done": { "type": "integer" }, "total": { "type": "integer" } }
        },
        "stale": { "type": "boolean", "description": "Seit mehr als 14 Tagen nichts passiert" },
        "daysSinceActivity": { "type": "integer" },
        "waitingFor": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Namen gebrauchter Städte, die nicht fertig sind"
        },
        "repo": { "type": "string", "description": "owner/name, falls verknüpft" }
      },
      "required": ["id", "name", "category", "status", "progress", "level", "milestones", "stale"]
    }
  }
}
```

### Lesen (`annotations: { readOnlyHint: true }`)

#### `list_realms`

Welche Reiche der Server kennt.

```json
{ "type": "object", "properties": {}, "additionalProperties": false }
```

Ausgabe: `{ realms: [{ realm, name, cities: integer, default: boolean, readOnly: boolean, stale?, error? }] }`

#### `list_cities`

Überblick über die Städte eines Reichs, optional gefiltert.

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "status": { "type": "array", "items": { "$ref": "#/$defs/status" }, "uniqueItems": true },
    "category": { "type": "array", "items": { "$ref": "#/$defs/category" }, "uniqueItems": true },
    "staleOnly": { "type": "boolean", "default": false }
  },
  "additionalProperties": false
}
```

Ausgabe: `{ realm: string, cities: cityBrief[] }`, sortiert nach Status (aktiv zuerst), dann
nach letzter Aktivität.

#### `get_city`

Alles zu einer Stadt.

```json
{
  "type": "object",
  "properties": { "realm": { "$ref": "#/$defs/realm" }, "city": { "$ref": "#/$defs/city" } },
  "required": ["city"],
  "additionalProperties": false
}
```

Ausgabe: `cityBrief` und zusätzlich
`note`, `created`, `lastActivity` (ISO),
`milestoneList: [{ id, text, done, doneAt?, due?, fromRepo: boolean }]`,
`needs: [{ id, name, status }]`, `neededBy: [{ id, name, status }]`,
`seaTopic: string | null`, `repo?: { kind, origin, owner, name, openIssues?, pushedAt? }`.

#### `get_advice`

Der Rat des Reichs (`advisors()`): Fokus, Momentum und so weiter, als Empfehlung für den nächsten
Schritt.

```json
{
  "type": "object",
  "properties": { "realm": { "$ref": "#/$defs/realm" } },
  "additionalProperties": false
}
```

Ausgabe: `{ advice: [{ advisor, role, mood: "ok"|"warn"|"bad"|"gold"|"muted", text, city?: { id, name } }] }`.
`text` setzt `before`, den Namen aus `link` und `after` zu einem Satz zusammen.

#### `get_chronicle`

Was zuletzt passiert ist.

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 20 },
    "since": { "type": "string", "format": "date-time" }
  },
  "additionalProperties": false
}
```

Ausgabe: `{ entries: [{ ts (ISO), text, category?, by? }] }`

### Schreiben

#### `create_city`

Gründet eine Stadt (`status: "idee"` setzt sie in den Nebel).
`annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }`

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "name": { "type": "string", "minLength": 1, "maxLength": 80 },
    "category": { "$ref": "#/$defs/category" },
    "status": { "$ref": "#/$defs/status", "default": "idee" },
    "milestones": {
      "type": "array",
      "items": { "type": "string", "minLength": 1, "maxLength": 200 },
      "maxItems": 50,
      "default": []
    },
    "note": { "type": "string", "maxLength": 2000 }
  },
  "required": ["name", "category"],
  "additionalProperties": false
}
```

Ausgabe: `{ city: cityBrief, chronicle: string[] }`.
Gibt es den Namen schon, wird trotzdem angelegt, aber `warning` mitgeschickt, damit das Modell
nicht aus Versehen doppelt gründet.

#### `update_city`

Name, Kategorie oder Notiz ändern.

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "city": { "$ref": "#/$defs/city" },
    "name": { "type": "string", "minLength": 1, "maxLength": 80 },
    "category": { "$ref": "#/$defs/category" },
    "note": { "type": "string", "maxLength": 2000, "description": "Ersetzt die Notiz vollständig." }
  },
  "required": ["city"],
  "minProperties": 2,
  "additionalProperties": false
}
```

`idempotentHint: true`

#### `set_status`

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "city": { "$ref": "#/$defs/city" },
    "status": { "$ref": "#/$defs/status" }
  },
  "required": ["city", "status"],
  "additionalProperties": false
}
```

`idempotentHint: true`. Bei `fertig` steht in der Ausgabe zusätzlich, welche Straßen jetzt
gepflastert sind.

#### `add_milestone`

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "city": { "$ref": "#/$defs/city" },
    "text": { "type": "string", "minLength": 1, "maxLength": 200 }
  },
  "required": ["city", "text"],
  "additionalProperties": false
}
```

Ausgabe: `{ milestone: { id, text } }`. Bei Städten mit Repo nur lokal; im Repo anlegen kommt mit
Token-Unterstützung (später).

#### `set_milestone_done`

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "city": { "$ref": "#/$defs/city" },
    "milestone": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200,
      "description": "ID (m…) oder genauer Text."
    },
    "done": { "type": "boolean", "default": true }
  },
  "required": ["city", "milestone"],
  "additionalProperties": false
}
```

`idempotentHint: true`. Ausgabe mit `levelUp?: string` (neue Stufe). Aus dem Repo übernommene
Meilensteine ergeben `REMOTE_MILESTONE` mit dem Hinweis, sie im Repo zu schließen.

#### `remove_milestone`

Schema wie `set_milestone_done` ohne `done`. `destructiveHint: true`.

#### `set_progress`

Fortschritt von Hand, nur für Städte ohne Meilensteine (sonst `HAS_MILESTONES`).

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "city": { "$ref": "#/$defs/city" },
    "percent": { "type": "integer", "minimum": 0, "maximum": 100 }
  },
  "required": ["city", "percent"],
  "additionalProperties": false
}
```

#### `add_road` / `remove_road`

„`city` braucht `needs`“. Beide Städte müssen im selben Reich liegen.

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "city": { "$ref": "#/$defs/city", "description": "Die Stadt, die etwas braucht." },
    "needs": { "$ref": "#/$defs/city", "description": "Die Stadt, die zuerst fertig sein muss." }
  },
  "required": ["city", "needs"],
  "additionalProperties": false
}
```

Fehler: `CYCLE` (über `wouldCycle`), `LIMIT` (mehr als `NEEDS_MAX` = 12).
Ausgabe: `{ built: boolean }` (gepflastert, wenn `needs` schon fertig ist).

#### `delete_city`

Gibt eine Stadt auf. Nur mit `allowDelete: true` in der Konfiguration registriert, sonst gibt es
das Tool gar nicht (zuverlässiger als ein Fehler).
`destructiveHint: true`

```json
{
  "type": "object",
  "properties": {
    "realm": { "$ref": "#/$defs/realm" },
    "city": { "$ref": "#/$defs/city" },
    "confirmName": { "type": "string", "description": "Muss dem Namen der Stadt entsprechen." }
  },
  "required": ["city", "confirmName"],
  "additionalProperties": false
}
```

### Bewusst später

- `set_sea_topic`, Umsiedeln und Gründen in anderen Reichen (`moveProject`, `foundElsewhere`):
  betreffen zwei Reiche und damit zwei Sync-Codes.
- Repo-Meilensteine schreiben: bräuchte die Tokens im MCP-Server. Besser: Der Agent arbeitet
  direkt mit `gh` oder der Gitea-API, und der Repo-Abgleich der App übernimmt das.
- MCP-Resources (`reich://arbeit/stadt/p123`) und Prompts (z. B. „Wochenrückblick“ aus
  `milestonesBetween` und `isoWeek`): nett, aber nicht nötig.

---

## Sicherheit

- Der Sync-Code gibt vollen Lese- und Schreibzugriff auf das Reich. Er gehört nur in die
  Konfigurationsdatei mit 0600 und wird nie geloggt oder an das Modell ausgegeben.
- `readOnly` pro Reich registriert nur die Lese-Tools.
- `delete_city` ist abgeschaltet, solange nicht ausdrücklich erlaubt. Alle anderen Änderungen
  lassen sich in der App rückgängig machen und stehen in der Chronik.
- Notizen und Meilensteintexte können Text von Dritten enthalten (aus Repos übernommen). Sie
  gehen als Daten an das Modell, in der Tool-Beschreibung als solche gekennzeichnet.

## Phase 4 (optional): Schnittstelle in der Seite

- `window.reich = { version: 1, tools, getRealm(), call(name, args) }`, dazu
  `window.dispatchEvent(new CustomEvent('reich:change'))` nach jedem `commit`.
  `call` nutzt dieselben Definitionen aus `core/tools.ts` und läuft über die dünnen Aktionen,
  damit die Oberfläche sofort aktuell ist.
- Browser-Erweiterungen und Userscripts nutzen das per Content-Script im MAIN world. Ein „SDK“ ist
  dann nur ein kleines Paket mit Typen (`reich-sdk`), mehr braucht es nicht.
- Wenn der Browser WebMCP (`navigator.modelContext`) anbietet, werden dieselben Tools dort
  registriert, per Feature-Erkennung, ohne Pflicht.
- Tokens und Sync-Schlüssel sind über diese Schnittstelle nicht erreichbar.

## Reihenfolge als PRs

| PR  | Inhalt                                                                  | Prüfung                                                                   |
| --- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| A   | `core/ops.ts`, `actions.ts` darauf umgestellt, keine sichtbare Änderung | `pnpm test`, `pnpm check`, App von Hand                                   |
| B   | `core/tools.ts`, Paket `mcp/` mit Lese-Tools, Datei- und Sync-Modus     | Vitest mit Mock-Dienst, `npx @modelcontextprotocol/inspector`             |
| C   | Schreib-Tools, Feld `by` in der Chronik                                 | Test: Änderung am MCP und gleichzeitig in der App, nach Abgleich beide da |
| D   | README-Abschnitt „Mit KI steuern“, Bundle als Release-Asset             | Einbinden in Claude Code nach Anleitung                                   |
| E   | optional: `window.reich`, WebMCP                                        | Userscript-Beispiel                                                       |

Stand: D umgesetzt (README „Mit KI steuern“, `.github/workflows/mcp-release.yml` hängt
`reich-mcp.js` mit Prüfsumme an jedes GitHub-Release).

## Entscheidungen

1. Chronik-Kennzeichnung über ein neues Feld `by` (PR C).
2. MCP-Server im selben Repo als Workspace-Paket `mcp/`, ohne die Web-App umzuziehen.
3. Kein Dateimodus in v1.
