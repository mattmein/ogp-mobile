# Gartenplan (ogp-mobile)

Kleine Web-App für Handy und Tablet, die Pläne von
[Open Garden Planner](https://github.com/cofade/open-garden-planner) (`.ogp`) öffnet:

- **Kalender:** was in welchem Monat vorgezogen, gesät, ausgepflanzt und geerntet wird, für den
  ganzen Garten oder ein Beet.
- **Plan:** der Garten in 2D, zum Verschieben und Zoomen. Was im gewählten Monat ansteht, ist farbig.
- **Ernte:** Erträge für Pflanzen, Bäume und Beete eintragen. Sie stehen danach im Plan und
  erscheinen auch am Computer im Erntebericht. Gleiche Bäume sind von links nach rechts nummeriert.
- **Gemeinsam:** mehrere Personen arbeiten auf derselben Datei in Google Drive.

Am Layout ändert die App nichts. Der Kalender zeigt, was laut Plan ansteht, auch wenn es am Computer
schon als erledigt abgehakt ist. Die App läuft im Browser, lässt sich auf den Startbildschirm legen und
funktioniert auch ohne Netz; Einträge werden dann später abgeglichen.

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

### Zusammen mit dem Computer

Der Plan liegt in einem Ordner, den *Google Drive für den Desktop* abgleicht und der für die anderen
als *Mitbearbeiter* freigegeben ist. Open Garden Planner merkt nicht, wenn sich die Datei von außen
ändert. Deshalb:

- Plan am Computer schließen, wenn du fertig bist, und vor dem Weiterarbeiten neu öffnen.
- War er offen, während jemand am Handy eine Ernte eintrug, änderte oder löschte, überschreibt das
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
- Bedienung und Tastatur auf einem echten iPhone, iPad und Android-Gerät.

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
stammen aus Open Garden Planner. Enthalten ist Preact (MIT), siehe
[public/third-party-licenses.txt](public/third-party-licenses.txt).
