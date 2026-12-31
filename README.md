# Gartenplan (ogp-mobile)

*[English version](README.en.md)*

Kleine Web-App für Handy und Tablet, die Pläne von
[Open Garden Planner](https://github.com/cofade/open-garden-planner) (`.ogp`) öffnet:

- **Kalender:** was in welchem Monat vorgezogen, gesät, ausgepflanzt und geerntet wird, für den
  ganzen Garten oder ein Beet. *Monat* ist eine Liste, *Jahr* zeigt eine Zeile je Pflanzenart mit Balken.
  Die Monate wischt man zur Seite, auch über Neujahr hinaus; *Heute* führt zurück.
- **Blüte und Ernte:** Hat eine Pflanze am Computer eigene Zeiträume dafür, stehen sie im Kalender, auch
  mehrere Ernten im Jahr und je Sorte. Ernten lassen sich abhaken, die Blüte ist nur ein Hinweis. Was keine
  Termine hat, fehlt im Kalender.
- **Obst & Nüsse:** Bäume und Sträucher mit Früchten oder Nüssen, die in keinem Beet stehen, lassen sich
  oben links zusammen auswählen wie ein Beet.
- **Aufgaben:** im Kalender abhaken, was erledigt ist, und mit *+* eigene Aufgaben eintragen, mit oder ohne
  Datum und Beet. Der aktuelle Monat beginnt mit dem, was überfällig ist. Haken und Aufgaben stehen auch am
  Computer, und umgekehrt.
- **Plan:** der Garten in 2D, zum Verschieben und Zoomen. Was im gewählten Monat ansteht, ist farbig.
  Der Schalter *2D | 3D* zeigt ihn als Modell: mit einem Finger drehen, mit zwei Fingern
  zoomen und verschieben. Blüte, Früchte und Herbstlaub richten sich nach dem Monat.
  In ein Gewächshaus sieht und tippt man hinein. Farben, die du am Computer vergibst, gelten auch hier.
  Wie fein das Modell ist, richtet sich nach dem Gerät. Die App misst beim Öffnen kurz, wie schnell es
  zeichnet, und merkt sich das: Ein starkes Tablet zeigt verzweigte Bäume mit einzelnen Blättern, Gras,
  Häuser mit Dachziegeln, Fenstern und Türen, dazu Holz, Kies und Steinplatten, wie sie im Plan stehen.
  Schwächere Geräte zeigen weniger Blätter und Gras, sehr schwache ein schlichtes Modell. Fenster und
  Türen stehen nicht im Plan: Die App setzt sie nach denselben Regeln wie Open Garden Planner am Computer.
- **Details:** Eine Pflanze antippen, dann *Details*: Termine, Ernte, Sorte, Pflanzdatum, Notizen, Standort,
  Pflege, Aussaat und Wuchs auf einer eigenen Seite, so wie sie am Computer eingetragen sind.
- **Sonne:** Der Sonnenknopf neben *2D | 3D* färbt den 2D-Plan danach, wie viele Stunden Sonne jede Stelle im
  gewählten Monat bekommt: von Blau für Schatten über Grün und Gelb bis Orange ab zwölf Stunden, mit Linien
  wie auf einer Wanderkarte.
- **Ernte:** Erträge für Pflanzen, Bäume und Beete eintragen. Sie stehen danach im Plan und
  erscheinen auch am Computer im Erntebericht. Gleiche Bäume sind von links nach rechts nummeriert.
- **Tagebuch:** Schädlinge und Krankheiten an Pflanzen und Beeten festhalten, dazu Notizen mit einer
  Nadel im 2D-Plan, jeweils mit Foto: gleich aufgenommen oder aus den Fotos und Dateien gewählt. Am
  schnellsten geht es über die Knöpfe, die beim Antippen einer Pflanze oder eines Beets erscheinen.
  Am Computer stehen die Einträge an derselben Stelle wie die dort gemachten.
- **Gemeinsam:** mehrere Personen arbeiten auf derselben Datei in Google Drive.

Am Layout ändert die App nichts, nur die Nadeln der Notizen kommen dazu. Die App läuft im Browser, lässt sich
auf den Startbildschirm legen und funktioniert auch ohne Netz; Einträge werden dann später abgeglichen.

Die App spricht Deutsch und Englisch. Sie richtet sich nach der Sprache des Geräts; umstellen kannst du sie auf
der Startseite.

## Benutzen

1. Die Adresse der App in **Safari** (iPhone, iPad, ab iOS 16.4) oder **Chrome** (Android) öffnen.
2. Auf den Startbildschirm legen: in Safari *Teilen → Zum Home-Bildschirm*, in Chrome
   *Menü → App installieren*.
3. *Aus Google Drive öffnen*, anmelden, Plan wählen. Die App sieht nur Dateien, die hier
   ausgewählt wurden, nicht den Rest der Ablage.

Die Anmeldung gilt etwa eine Stunde und endet auch, wenn die App ganz geschlossen wird. Danach genügt
ein Tipp auf die Statuszeile. Einträge warten so lange auf dem Gerät. Safari löscht aber die Daten von
Seiten, die sieben Tage nicht benutzt wurden: Lege die App deshalb auf den Startbildschirm und achte
darauf, dass oben *Gespeichert* steht. Steht dort *nicht gegengeprüft*, konnte die App noch nicht
nachsehen, ob gleichzeitig jemand anderes gespeichert hat. Sie holt das beim nächsten Abgleich nach.

### Aufgaben

- Ein Haken gilt für die ganze Pflanzenart in diesem Jahr, nicht für ein einzelnes Beet. So rechnet auch Open
  Garden Planner. Stehen weitere Pflanzen der Art woanders, sagt die App das dazu.
- Arbeiten aus dem Kalender gelten 14 Tage lang als überfällig, eigene Aufgaben, bis sie erledigt sind.
- Zurückstellen und verwerfen geht nur am Computer. Zurückgestelltes ist hier blasser und trägt sein Datum,
  Verworfenes fehlt.
- Aufgaben zum Boden und Frostwarnungen zeigt nur der Computer.
- Zeiträume für Blüte und Ernte legst du am Computer bei der Pflanze fest. Dafür braucht es eine Fassung von
  Open Garden Planner, die diese Zeiträume kennt; die App liest sie nur.

### Sonnenkarte

- Sie gilt für den 15. des Monats, bei wolkenlosem Himmel und auf ebenem Boden.
- Schatten wirft nur, was im Plan steht und eine Höhe hat. Das Haus des Nachbarn zählt also erst, wenn du es
  am Computer einzeichnest. Dort legst du auch den Standort fest; ohne ihn gibt es keine Karte.
- Bei Hochbeeten und Töpfen gilt die Sonne auf ihrer Erde, nicht die am Boden daneben.
- Gerechnet wird wie in Open Garden Planner, mit einem Unterschied: Kahle Bäume lassen hier etwa die Hälfte der
  Sonne durch. Am Computer sind sie das ganze Jahr dicht, im Winter zeigt er deshalb mehr Schatten.

### Fotos

Fotos gehen nur bei Plänen aus Google Drive. Beim ersten Foto steht oben *Ordner für Fotos wählen*:
Tippe darauf und wähle in Google Drive den Ordner, in dem dein Plan liegt. Die App legt dort
`pest_photos` und `journal_photos` an, wo auch Open Garden Planner die Fotos sucht. Gibt es dort schon
Fotos vom Computer, fragt sie stattdessen nach diesem Ordner.

- Die App verkleinert jedes Foto auf höchstens 2000 Pixel und entfernt dabei Angaben wie den Aufnahmeort.
- Bis ein Foto in Google Drive ist, liegt es auf dem Gerät und zählt oben als *noch nicht gespeichert*.
- Fotos, die am Computer oder mit einem anderen Google-Konto dazukamen, kann die App nicht anzeigen. Sie
  darf nur Dateien sehen, die mit diesem Konto in ihr entstanden oder ausgewählt wurden.
- Löschst du einen Eintrag, bleibt sein Foto in Google Drive liegen, wie beim Löschen am Computer.

### Zusammen mit dem Computer

Der Plan liegt in einem Ordner, den *Google Drive für den Desktop* abgleicht und der für die anderen
als *Mitbearbeiter* freigegeben ist. Open Garden Planner merkt nicht, wenn sich die Datei von außen
ändert. Deshalb:

- Plan am Computer schließen, wenn du fertig bist, und vor dem Weiterarbeiten neu öffnen.
- War er offen, während jemand am Handy etwas eintrug, änderte oder löschte, überschreibt das
  nächste Speichern am Computer diese Änderung. Die App auf diesem Handy bemerkt das beim nächsten
  Öffnen und bietet an, sie zu wiederholen.

### Ohne Google Drive

*Datei öffnen* arbeitet mit einer Kopie auf dem Gerät. Nach dem Eintragen mit *Datei sichern* wieder
herausgeben. Diese Kopie gleicht sich mit niemandem ab.

## Noch nicht erprobt

Die App ist mit automatischen Tests geprüft, die Google nachspielen. Das hier braucht echte Geräte und
Konten und steht noch aus:

- Anmeldung, Dateiauswahl und Speichern beim echten Google Drive, besonders aus der App auf dem
  Startbildschirm eines iPhones oder iPads,
- ob Google Drive jede Fassung sofort in seiner Versionsliste zeigt (davon hängt ab, wie gut
  gleichzeitiges Speichern erkannt wird),
- Fotos beim echten Google Drive: ob die App nach der Wahl des Ordners wirklich hineinschreiben darf,
- die Kamera und die Fotoauswahl auf echten Geräten,
- Bedienung und Tastatur auf einem echten iPhone, iPad und Android-Gerät,
- wie flüssig die 3D-Ansicht auf echten Geräten läuft und ob die App dort die passende Stufe wählt.

Bitte zuerst mit einer **Kopie** des Plans ausprobieren.

## Entwickeln

Voraussetzung: Node.js 22 oder neuer.

```bash
npm ci
npm run dev                       # http://localhost:5173
npm test                          # Logik, Datei, Kalender, Geometrie, Abgleich
npm run build                     # Typprüfung und fertige App in dist/
npx playwright install chromium webkit   # einmalig, für den nächsten Befehl
npm run e2e                       # die gebaute App im Browser
```

Aufbau und Regeln stehen in [CLAUDE.md](CLAUDE.md), Entscheidungen in [docs/adr](docs/adr).

## Veröffentlichen

Einmalig einzurichten. Die Google-Schritte kann nur der Besitzer des Google-Kontos machen. Menünamen
in der Google-Konsole ändern sich gelegentlich.

### 1. GitHub Pages

Mit einem kostenlosen GitHub-Konto muss das Repository dafür öffentlich sein.

1. *Settings → General → Danger Zone → Change visibility → Public*.
2. *Settings → Pages → Source: GitHub Actions*.

Die App liegt dann unter `https://<dein-name>.github.io/ogp-mobile/`.

### 2. Google Drive einrichten

In der [Google Cloud Console](https://console.cloud.google.com):

1. Neues Projekt anlegen. Die **Projektnummer** (nicht die ID) auf der Startseite notieren.
2. *APIs & Dienste → Bibliothek*: **Google Drive API** und **Google Picker API** aktivieren.
3. *Google Auth Platform* (früher *OAuth-Zustimmungsbildschirm*): Zielgruppe **Extern**, unter
   *Datenzugriff* nur den Bereich `.../auth/drive.file` hinzufügen. Unter *Branding* eintragen:
   - App-Name und Kontaktdaten des Entwicklers
   - Support-E-Mail: Google zeigt sie allen, die sich anmelden. Wer die eigene Adresse nicht zeigen will,
     nimmt eine eigene Google-Gruppe.
   - Startseite: `https://<dein-name>.github.io/ogp-mobile/`
   - Datenschutzerklärung: `https://<dein-name>.github.io/ogp-mobile/privacy.html`
   - Autorisierte Domain: `<dein-name>.github.io`
   - kein Logo, sonst verlangt Google eine Überprüfung
4. *Zielgruppe → App veröffentlichen*. Der Knopf ist gesperrt, solange unter *Branding* etwas fehlt. Im
   Zustand *Test* muss jede Person unter *Testnutzer* eingetragen sein, auch der Besitzer, sonst meldet
   Google *403: access_denied*. Dort läuft die Zustimmung nach 7 Tagen ab.
5. *Clients → Client erstellen → Webanwendung*:
   - Autorisierter Weiterleitungs-URI: `https://<dein-name>.github.io/ogp-mobile/`
     (genau so, mit Schrägstrich am Ende)
   - zum Entwickeln zusätzlich `http://localhost:5173/`

   Die **Client-ID** notieren. Das *Client Secret* wird nicht gebraucht; bitte nirgends eintragen.
6. *APIs & Dienste → Anmeldedaten → API-Schlüssel erstellen*, dann einschränken:
   - Websites: `https://<dein-name>.github.io/*`
   - APIs: nur **Google Picker API** und **Google Drive API**

### 3. Werte hinterlegen und veröffentlichen

In GitHub unter *Settings → Secrets and variables → Actions → **Variables***:

| Name | Wert |
| --- | --- |
| `VITE_GOOGLE_CLIENT_ID` | Client-ID aus Schritt 5 |
| `VITE_GOOGLE_API_KEY` | API-Schlüssel aus Schritt 6 |
| `VITE_GOOGLE_APP_ID` | Projektnummer aus Schritt 1 |

Diese Werte sind keine Geheimnisse, jeder Browser sieht sie. Geschützt sind sie durch die
Einschränkungen oben. Danach *Actions → Publish to GitHub Pages → Run workflow*.

Ohne diese Werte läuft die App auch, dann nur mit Dateien vom Gerät.

## Lizenz

GPL-3.0-or-later, wie Open Garden Planner. Der Beispielgarten und die Pläne unter `tests/fixtures`
stammen aus Open Garden Planner. Auch die Pflanzentabelle der
3D-Ansicht ist daraus erzeugt. Enthalten sind Preact und three.js (beide MIT), siehe
[public/third-party-licenses.txt](public/third-party-licenses.txt).
