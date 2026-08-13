# Umfragentool

Live-Umfragen und Quiz im Kahoot-/Mentimeter-Stil, im Design der ICT Scouts.
Teilnehmende scannen einen QR-Code, antworten anonym auf dem Handy, und die
Ergebnisse erscheinen sofort auf dem Beamer.

Läuft als ein einziger Container. Keine externe Datenbank, kein Build-Schritt,
keine Fremd-CDNs.

## Deployment mit Dockge

Stack `ict-survey` in `/opt/stacks/ict-survey/`.

1. In Dockge einen neuen Stack `ict-survey` anlegen.
2. Inhalt von [`compose.yaml`](compose.yaml) einfügen.
3. Im `.env`-Feld die fünf Variablen setzen – siehe [`.env.example`](.env.example):
   `ROOT_PATH`, `APP_NAME`, `FRIENDLY_NAME`, `ADMIN_PASSWORD`, `SESSION_SECRET`.
4. Deploy.

Kein `chown` nötig: der Container startet kurz als root, richtet
`/opt/stacks/ict-survey/data` ein und läuft dann als `node`.

Erreichbar unter `https://${APP_NAME}.${ROOT_PATH}`, Admin unter `/admin`.
Beim ersten Start werden zwei Beispielumfragen importiert: **Tagesfeedback**
(die acht Feedbackfragen) und **Mini-Quiz: ICT & Technik**.

Voraussetzungen: DNS-Record auf den Server, externes Netzwerk `proxy`, Traefik
mit Entrypoint `websecure` und Certresolver `le` – wie bei den anderen
Diensten. WebSockets brauchen keine Extra-Labels, Traefik reicht das Upgrade
durch.

### Aktualisieren

Bei jedem Push auf `main` baut eine GitHub Action das Image und legt es unter
`ghcr.io/ict-scouts/survey:latest` ab. Auf dem Server genügt danach der
**Update**-Knopf in Dockge (`docker compose pull` + `up -d`). Die Daten in
`./data` bleiben unangetastet.

Alternative ohne Registry: [`compose.build.yaml`](compose.build.yaml) baut
direkt aus GitHub. Dann rebuildet Dockges Update-Knopf allerdings nicht, das
geht nur über Dockges Terminal mit `docker compose -f compose.build.yaml up -d --build`.

## Lokal testen

Ohne Traefik, mit Portfreigabe auf 3000:

```bash
docker compose -f compose.local.yaml up -d --build
```

Ohne Docker:

```bash
npm install
npm run dev
```

Node 22.5 oder neuer wird gebraucht (das Tool nutzt das eingebaute `node:sqlite`).

## Konfiguration

Alles über Umgebungsvariablen, siehe `.env.example`:

| Variable | Bedeutung |
| --- | --- |
| `APP_NAME`, `ROOT_PATH` | Ergeben die Domain `${APP_NAME}.${ROOT_PATH}` für Traefik, Homepage und Kuma |
| `FRIENDLY_NAME` | Anzeigename in Homepage und Uptime Kuma |
| `ADMIN_PASSWORD` | Gemeinsames Passwort für den Admin-Bereich |
| `SESSION_SECRET` | Signiert die Cookies. `openssl rand -hex 32` |
| `PUBLIC_BASE_URL` | Basis-URL in QR-Codes. Leer = aus dem Request ableiten |
| `TRUST_PROXY` | `1` hinter Traefik, damit Secure-Cookies und `https://` in den QR-Codes stimmen |
| `PORT` | Port im Container (Standard 3000) |
| `DATA_DIR` | Ablage der SQLite-Datei (Container: `/data`) |

**`ADMIN_PASSWORD` und `SESSION_SECRET` vor dem Livegang setzen.** Ohne die
beiden startet das Tool zwar, nutzt aber Standardwerte und warnt im Log. Die
Seite ist öffentlich erreichbar – das Admin-Passwort ist die einzige Hürde.

## Ablauf einer Session

1. **Umfrage anlegen** unter `/admin` – neu erstellen oder JSON importieren.
2. **Starten** – erzeugt einen *Durchlauf* mit eigenem Code (z.B. `YF4S7W`).
   Jeder Tag bekommt seinen eigenen Durchlauf, die Vorlage bleibt unverändert.
3. **QR zeigen** – Steuerungsseite, «QR-Plakat» zum Ausdrucken oder «Beamer-Ansicht».
4. **Teilnehmen** – Scan öffnet `/j/CODE`, ganz ohne Login.
5. **Live mitschauen** – `/live/CODE` aktualisiert sich selbst über WebSocket.
6. **Auswerten** – `/admin/runs/<id>/summary`, dazu Export als CSV oder JSON.

### Zwei Modi

- **Selbstlauf** – alle klicken sich in eigenem Tempo durch. Standard fürs Tagesfeedback.
- **Präsentation** – alle sehen dieselbe Frage; weitergeschaltet wird über die
  Steuerungsseite (oder mit Pfeiltasten / Leertaste). Standard fürs Quiz.

Der Modus lässt sich während eines Durchlaufs umschalten.

### Beamer-Ansicht

`/live/CODE`, ohne Login erreichbar. Was dort steht, richtet sich nach dem Modus:

- **Selbstlauf** – der QR-Code bleibt gross im Bild, daneben ein Balken je
  Frage mit «wie viele der Anwesenden haben sie schon beantwortet». Vollständig
  beantwortete Fragen werden grün. Sinnvoll, weil im Selbstlauf alle an
  unterschiedlichen Fragen sitzen und eine einzelne Frage nichts aussagen würde.
- **Präsentation** – bis zur ersten Antwort der QR-Code, danach die aktuelle
  Frage gross mit ihren Ergebnissen. Code und QR rutschen in die Fusszeile,
  damit Nachzügler weiterhin einsteigen können.

Oben rechts (erscheint bei Mauskontakt): **QR zeigen / Ergebnisse** schaltet
manuell um, **Alle Fragen** blättert durch sämtliche Ergebnisse, **Vollbild**
macht die Leiste weg. Welche Frage im Präsentationsmodus auf der Leinwand
steht, bestimmen die Nummern-Knöpfe in der Steuerung – auch im Selbstlauf,
wenn du dort auf Ergebnisse umschaltest.

### Quiz-Auflösung

Quizantworten bleiben verborgen, bis eines von beidem passiert:

- alle bisher beigetretenen Geräte haben geantwortet (`autoReveal`), oder
- die Steuerung drückt «Auflösen» bzw. «Weiter».

Vorher liefert auch die API keine Trefferzahlen und markiert keine richtige
Antwort – Mitlesen im Netzwerk bringt also nichts. Im Selbstlauf-Modus erfährt
jede Person direkt nach dem Antworten, ob es richtig war.

Punkte: `points` pro Frage, mit `speedBonus` gibt es zwischen 50 % und 100 %
davon, je nach Antwortzeit innerhalb des `timeLimit`.

## Teilnehmende und Labels

Es gibt keine Benutzerkonten. Jedes Gerät bekommt beim ersten Besuch ein
langlebiges Cookie und ein zufälliges Alias wie «Kühne Katze 65». Dadurch
sehen wir unter `/admin/participants`, wie viele Geräte mehrfach dabei waren –
ohne zu wissen, wer dahintersteckt.

**Labels** entstehen aus Fragen mit einem `labelKey`. Beispiel aus dem
Tagesfeedback:

```json
{
  "id": "ort",
  "type": "text",
  "title": "Woher kommst du?",
  "labelKey": "ort",
  "text": { "multiline": false, "maxLength": 60 }
}
```

Die Antwort wird als Label `ort` am Gerät gespeichert und taucht danach bei
allen weiteren Umfragen dieses Geräts auf – in der Teilnehmenden-Übersicht, in
der Auswertung und neben den Freitextantworten. Schreibweisen wie
«St. Gallen», «st. gallen» und «St.Gallen» werden zusammengefasst.

## Umfrage-JSON

Import und Export laufen über genau dieses Format. Der Editor hat einen
JSON-Tab, in dem sich dasselbe direkt bearbeiten lässt.

```json
{
  "title": "Tagesfeedback",
  "description": "Kurzes Feedback am Ende des Tages.",
  "settings": {
    "showResultsToParticipants": true,
    "autoReveal": true,
    "defaultMode": "self",
    "allowChangeAnswer": false
  },
  "questions": [ ... ]
}
```

Jede Frage hat `id`, `type`, `title` und optional `help`, `required`, `labelKey`.

| Typ | Konfiguration | Auswertung |
| --- | --- | --- |
| `scale` | `{ min, max, style: number\|smiley\|stars, minLabel, maxLabel }` | Verteilung + Durchschnitt |
| `text` | `{ multiline, maxLength, placeholder }` | Liste der Antworten |
| `wordcloud` | `{ maxWords, maxLength, placeholder }` | Wortwolke, Schreibweisen zusammengefasst |
| `choice` | `{ multiple, options: [{ id, label, emoji }] }` | Balken pro Option |
| `quiz` | `{ multiple, options: [{ id, label, correct }], points, speedBonus, timeLimit }` | Balken + Rangliste, erst nach Auflösung |

Beim Import wird alles geprüft und normalisiert; fehlende IDs werden ergänzt,
unbekannte Felder fallen weg. Bei Fehlern kommt eine deutsche Meldung mit dem
betroffenen Pfad.

Die Beispieldateien liegen unter `seed/` und werden nur beim allerersten Start
importiert (wenn noch keine Umfrage existiert).

## Daten, Backup und Umzug

Alles steckt in einer SQLite-Datei: `/opt/stacks/ict-survey/data/umfragentool.db`.

Gespeichert werden Umfragen, Durchläufe, Antworten, ein zufälliges Alias und
die Labels pro Gerät. Keine Namen, keine E-Mail-Adressen, keine IP-Adressen.

### Backup

**Die `.db` allein zu kopieren reicht nicht.** Die Datenbank läuft im
WAL-Modus, die zuletzt geschriebenen Antworten liegen in der Datei
`umfragentool.db-wal` daneben. Wer nur die `.db` kopiert, bekommt schlimmstenfalls
eine leere Datenbank.

Konsistenter Snapshot im laufenden Betrieb:

```bash
docker compose exec survey npm run --silent backup -- /data/backup.db
```

Die Datei liegt danach dank Bind-Mount direkt unter
`/opt/stacks/ict-survey/data/backup.db`. Ohne Argument schreibt der Befehl
`backup-<zeitstempel>.db` ins Datenverzeichnis. Ausgegeben werden Grösse und
Zeilenzahlen, damit man sieht, dass etwas drin ist.

Alternative ohne Skript: Stack stoppen und alle drei Dateien mitnehmen
(`umfragentool.db`, `-wal`, `-shm`).

### Umzug auf eine andere Instanz

Es gibt keinen Import für Ergebnisse – nur für Umfragen (siehe unten). Für
alles andere zieht die Datenbankdatei um:

```bash
docker compose exec survey npm run --silent backup -- /data/backup.db
```

Dann `data/backup.db` auf den neuen Server kopieren, dort als
`data/umfragentool.db` ablegen und den Stack starten. Mit umgezogen sind
Umfragen, Durchläufe, Antworten, Geräte und Labels; auch die alten
Beitrittscodes funktionieren weiter.

Zwei Dinge dazu:

- Der Seed greift nur, wenn noch keine Umfrage existiert. Eine mitgebrachte
  Datenbank wird also nicht mit den Beispielen überschrieben.
- Teilnehmende werden über ein Cookie mit dem rohen Token erkannt, nicht über
  eine Signatur. Ein neues `SESSION_SECRET` wirft also niemanden aus der
  Wiedererkennung – nur Admin-Sitzungen müssen sich neu anmelden. Bei einem
  Domainwechsel greifen die Cookies dagegen nicht mehr, dann zählen bekannte
  Geräte wieder als neu.

### Was Export und Import können

| Gegenstand | Export | Import |
| --- | --- | --- |
| Umfrage-Definition | JSON, pro Umfrage | ja, `JSON importieren` im Admin |
| Ergebnisse eines Durchlaufs | JSON und CSV | nein |
| Teilnehmende und Labels | nur eingebettet in den Durchlauf-Export | nein |

Umfragen lassen sich also verlustfrei zwischen Instanzen bewegen, Ergebnisse
nicht. Die Exporte sind zum Auswerten in Excel gedacht, nicht zum Wiedereinlesen.

## Später: Google OAuth

Der Admin-Login ist absichtlich austauschbar gebaut:

- `server/auth.js` – `loginWithSharedPassword()` und `loginAdminUser(req, res, user)`
  erzeugen dieselbe signierte Session. Für OAuth reicht es, nach dem
  Google-Callback `loginAdminUser()` mit der Zeile aus `admin_users` aufzurufen.
- Die Tabelle `admin_users` (`email`, `name`, `provider`, `role`, `last_login`)
  existiert bereits und ist leer.
- `requireAdmin` schützt alle Adminrouten und muss nicht angefasst werden.

Zu tun bleibt: Google-Client anlegen, Redirect-Route ergänzen, ID-Token
verifizieren, Domain-Whitelist prüfen, Zeile in `admin_users` anlegen.

## Aufbau

```
server/
  index.js        Express-App, Seiten-Routen, Seed, Shutdown
  db.js           SQLite-Schema
  auth.js         Admin-Session + Teilnehmenden-Cookie
  validate.js     Umfrage-JSON prüfen/normalisieren, Antworten, Punkte
  aggregate.js    Auswertung pro Frage, Labels, CSV
  realtime.js     WebSocket-Hub pro Durchlauf
  adminRoutes.js  /api (geschützt) – Umfragen, Durchläufe, QR, Teilnehmende
  publicRoutes.js /api (offen) – beitreten, antworten, Live-Ergebnisse
public/           Statische Seiten, ein JS-Modul pro Seite, kein Build
seed/             Beispielumfragen als JSON
```

Logo, Favicons und Farben stammen von ict-scouts.ch.
