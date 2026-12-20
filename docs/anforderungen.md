# Anforderungen PWA-Prototyp – Zeichen-Präsentations-App

Dec 19, 2026 · @Max

## Ziel und Rahmen

Version 1 ist ein PWA-Prototyp, mit dem gezeichnete Präsentationen mit KI-Unterstützung auf dem eigenen iPad getestet werden, bevor in Mac und native App investiert wird.

- **Nutzer:** nur der Entwickler selbst, ein Gerät: iPad mit Apple Pencil Pro, App über Safari „Zum Home-Bildschirm“ installiert.
- **Zweck:** Kernkonzept im Alltag prüfen – Zeichnen auf Slides, KI-Unterstützung, Präsentieren, Export.
- **Lernziel für Phase 2:** herausfinden, welche Werkzeuge, Bedienung und KI-Funktionen sich bewähren. Phase 2 (native SwiftUI-App für den App Store) ist nicht Teil dieses Dokuments.
- **Wiederverwendung:** Der Code ist ein Prototyp und wird später ersetzt. Datenmodell, KI-Prompts und KI-Antwortformate werden sauber dokumentiert, weil sie in die native App übernommen werden.
- **Sprache der Oberfläche:** Deutsch.

## Technik und Umgebung

Gebaut wird am Windows-PC mit Claude Code, versioniert auf GitHub und als PWA über GitHub Pages ausgeliefert.

| Bereich | Festlegung |
| --- | --- |
| Zielgerät | iPad mit iPadOS 26, Safari, als Home-Bildschirm-App |
| Sprache und Build | TypeScript, Vite, React |
| PWA | Web-App-Manifest und Service Worker (z. B. vite-plugin-pwa), App startet offline |
| Strichdarstellung | perfect-freehand (druckabhängige Strichkonturen), Zeichnen auf HTML-Canvas |
| Speicher | IndexedDB (z. B. über Dexie) |
| PDF-Export | jsPDF |
| PowerPoint-Export | PptxGenJS |
| KI | Anthropic Messages API, direkt aus dem Browser mit eigenem API-Schlüssel |
| Hosting | GitHub Pages (HTTPS, nötig für Service Worker) |

- **Testen während der Entwicklung:** Vite-Entwicklungsserver im WLAN, iPad ruft die IP des PCs auf. Offline-Funktion und Installation werden über die GitHub-Pages-Version geprüft.
- **Deployment:** GitHub Action baut bei jedem Push auf `main` und veröffentlicht auf GitHub Pages.
- **Sicherheit:** Kein API-Schlüssel im Code oder Repository. Der Schlüssel wird nur in den App-Einstellungen eingegeben und lokal im Gerät gespeichert.
- **Lizenzen:** Nur Bibliotheken mit freier Lizenz (MIT, Apache 2.0 o. ä.), damit später nichts im Weg steht.

## Datenmodell und Speicherung

Alle Präsentationen liegen in einer Bibliothek im Browser-Speicher (IndexedDB). Eine Backup-Datei sichert sie gegen Datenverlust.

**Grundprinzip:** Jede Slide hat ein festes logisches Koordinatensystem von 1920 × 1080 Einheiten (16:9), unabhängig von Bildschirmgröße und Zoom. Alle Positionen werden in diesen Einheiten gespeichert. Das Modell wird in `docs/datenmodell.md` dokumentiert, weil es in die native App übernommen wird.

| Objekt | Wichtige Felder |
| --- | --- |
| Präsentation | id, Titel, erstellt, geändert, Liste der Slides, schemaVersion |
| Slide | id, Reihenfolge, Hintergrund (weiß, kariert, Punkte, Linien), Liste der Ebenen |
| Ebene | id, Name, sichtbar, gesperrt, Liste der Elemente |
| Strich | id, Werkzeug (Stift, Marker, Bleistift), Farbe, Breite, Deckkraft, Punkte mit x, y, Druck, Neigung, Zeit |
| Form | id, Art (Linie, Pfeil, Rechteck, Ellipse, Dreieck), Geometrie, Farbe, Breite |
| Textbox | id, Position, Größe, Text, Schriftgröße, Farbe, fett, kursiv, Ausrichtung |
| Bild | id, Position, Größe, Verweis auf gespeichertes Bild |

- **Rohdaten behalten:** Striche speichern die Original-Stiftpunkte inklusive Druck, nicht nur das gerenderte Bild. So bleiben sie bearbeitbar und können von der KI verarbeitet werden.
- **Automatisch speichern:** nach jeder Änderung, verzögert um ca. 1 Sekunde. Es gibt keinen Speichern-Knopf.
- **Bilder** werden als Blob getrennt gespeichert und auf maximal 2560 px Kantenlänge verkleinert.
- **Dauerhafter Speicher:** Beim ersten Start fragt die App `navigator.storage.persist()` an, damit Safari die Daten nicht von selbst löscht.
- **Backup-Export:** eine oder alle Präsentationen als eine Datei (ZIP mit JSON und Bildern), über das iPad-Teilen-Menü in der Dateien-App speicherbar.
- **Backup-Import:** liest die Datei wieder ein. Bei gleicher id fragt die App: ersetzen oder als Kopie anlegen.
- **Erinnerung:** Ist das letzte Backup älter als 7 Tage, zeigt die Bibliothek einen dezenten Hinweis.

## Bibliothek und Slides

Slides haben immer das feste Format 16:9. Mehrere Präsentationen werden in einer Bibliothek verwaltet.

**Bibliothek (Startbildschirm)**

- Kacheln mit Vorschau der ersten Slide, Titel und Änderungsdatum, sortiert nach zuletzt geändert
- Neue Präsentation, umbenennen, duplizieren, löschen (mit Bestätigung)
- Zugang zu Backup-Export, Backup-Import und Einstellungen

**Editor**

- Slide-Leiste links mit Miniaturen, ein- und ausklappbar
- Slide hinzufügen (nach der aktuellen), duplizieren, löschen, per Ziehen umsortieren
- Zoomen und Verschieben der Slide mit zwei Fingern, Knopf „Slide einpassen“
- Rückgängig und Wiederholen mit mindestens 50 Schritten pro Präsentation: als Knöpfe und als Geste (Tipp mit zwei Fingern = rückgängig, Tipp mit drei Fingern = wiederholen)
- Titel der Präsentation direkt im Editor änderbar

## Zeichnen

Nur der Apple Pencil zeichnet. Druck und Neigung steuern den Strich. Finger dienen zum Zoomen, Verschieben und für Gesten.

**Eingabe**

- Pointer Events: Nur `pointerType = "pen"` erzeugt Striche. Berührungen mit dem Finger oder Handballen zeichnen nie.
- Druck (`pressure`) steuert die Strichbreite, beim Bleistift auch die Deckkraft. Die Neigung (`tiltX`, `tiltY` bzw. `altitudeAngle`) macht den Bleistift breiter und heller.
- Alle Zwischenpunkte über `getCoalescedEvents()` verwenden, damit schnelle Striche glatt bleiben.
- Ziel: Der Strich folgt dem Stift ohne sichtbare Verzögerung, auch bei 20 Slides mit vielen Strichen.
- Optional: Meldet Safari das Schweben des Pencils, zeigt ein Kreis die Strichbreite an der Stiftposition.

**Werkzeuge**

| Werkzeug | Verhalten |
| --- | --- |
| Stift | deckend, Breite stark druckabhängig, runde Spitze |
| Marker | ca. 40 % Deckkraft, breit, wenig Druckeinfluss, überlagert sich innerhalb eines Strichs nicht selbst |
| Bleistift | leicht transparent und körnig, Druck steuert die Deckkraft, Neigung die Breite |
| Radierer | zwei Modi: ganzen Strich löschen oder Teile wegradieren (der Strich wird dabei geteilt) |
| Lasso | freie Auswahl, siehe unten |
| Formen | jeder Strich wird nach dem Absetzen in eine Form umgewandelt, siehe unten |

- Farben: 10 Standardfarben plus eigene Farbe per Farbwähler. Die zuletzt benutzten eigenen Farben bleiben gespeichert.
- Strichstärke: 3 Voreinstellungen pro Werkzeug plus Schieberegler. Jedes Werkzeug merkt sich Farbe und Stärke.

**Lasso**

- Freie Auswahl auf der aktiven Ebene: Striche, Formen, Textboxen und Bilder
- Auswahl verschieben, proportional skalieren, drehen, duplizieren, löschen und umfärben
- Antippen außerhalb hebt die Auswahl auf

**Formen-Erkennung (ohne KI, direkt im Gerät)**

- Erkannt werden Linie, Pfeil, Rechteck, Ellipse bzw. Kreis und Dreieck.
- Auslösung durch Halten: Mit jedem Stift-Werkzeug zeichnen und am Ende ca. 0,5 Sekunden stillhalten. Der Strich wird umgewandelt.
- Auslösung mit dem Formen-Werkzeug: Jeder Strich wird nach dem Absetzen umgewandelt.
- Nicht erkannt: Der Strich bleibt unverändert.
- Erkannte Formen behalten Farbe und Stärke und lassen sich danach an Griffen in Größe und Lage anpassen.

**Ebenen**

- Jede neue Slide hat zwei Ebenen: „Hintergrund“ und „Zeichnung“.
- Im Ebenen-Panel: hinzufügen (bis 10), umbenennen, Reihenfolge ändern, ein- und ausblenden, sperren, löschen.
- Gezeichnet und eingefügt wird immer auf der aktiven Ebene. Gesperrte Ebenen lassen sich nicht verändern und nicht mit dem Lasso auswählen.

## Textboxen, Bilder und Hintergründe

Neben Strichen kann jede Slide Textboxen, Bilder und ein Hintergrundmuster enthalten.

**Textboxen**

- Werkzeug „Text“: Antippen der Slide erzeugt eine Textbox und öffnet die Eingabe. Tippen über die Tastatur oder Schreiben mit dem Pencil über iPadOS-Scribble.
- Formatierung gilt in Version 1 für die ganze Textbox: Schriftgröße (Voreinstellungen plus frei), Farbe aus der Zeichenpalette, fett, kursiv, Ausrichtung links, Mitte oder rechts.
- Schrift: Systemschrift des iPad.
- Breite per Griff einstellbar, die Höhe wächst mit dem Text. Verschieben durch Ziehen am Rahmen.
- Leere Textboxen werden beim Verlassen automatisch gelöscht.

**Bilder**

- Einfügen aus der Fotos-App oder der Dateien-App, als JPEG oder PNG
- Das Bild landet in der Mitte der aktiven Ebene, auf maximal halbe Slide-Breite skaliert
- Verschieben, proportional skalieren und drehen über Griffe oder das Lasso

**Hintergründe**

- Pro Slide wählbar: weiß, kariert, Punkte oder Linien, mit festem Rasterabstand von 40 Einheiten
- Das Muster liegt unter allen Ebenen und lässt sich nicht bemalen
- Beim Präsentieren und Exportieren ist das Muster sichtbar. Ein Schalter im Export-Dialog blendet es aus.

## KI-Funktionen

Vier KI-Funktionen laufen über Claude mit dem eigenen API-Schlüssel. Jede zeigt zuerst eine Vorschau und ändert die Slide erst nach „Übernehmen“.

| Funktion | Auslöser | An Claude gesendet | Ergebnis |
| --- | --- | --- | --- |
| Gliederung erzeugen | Bibliothek oder Editor: „Gliederung mit KI“ | Thema, optional Stichworte, Zielgruppe, gewünschte Anzahl Slides | Liste von Slide-Titeln. Neue Slides mit je einer Titel-Textbox oben, Rest leer zum Zeichnen. Neue Präsentation oder an die aktuelle angehängt |
| Skizze verbessern | Striche mit Lasso wählen, „Mit KI verbessern“ | Ausschnitt als Bild plus vereinfachte Strichdaten (Punkte, Farbe, Stärke) | Saubere, bearbeitbare Striche und Formen in gleicher Farbe und Stärke, ersetzen die Originalstriche |
| Gestaltungsideen | Editor: „Ideen für diese Slide“ | Titel, Texte und Bild der aktuellen Slide, Thema der Präsentation | 3 Vorschläge mit Name, Layout-Beschreibung und Zeichenideen. Gewählter Vorschlag erscheint als gestrichelte Hilfsrahmen mit Beschriftung, die nicht zur Slide gehören und ausblendbar sind |
| Text aus Handschrift | Handschrift mit Lasso wählen, „In Text umwandeln“ | Ausschnitt als Bild | Erkannter Text mit Zeilenumbrüchen. Wird zur Textbox an gleicher Stelle, Schriftgröße passend zur Schreibhöhe, ersetzt die Striche |

**Gemeinsame Regeln**

- **Anbindung:** Anthropic Messages API per `fetch` direkt aus dem Browser, mit Header `anthropic-dangerous-direct-browser-access: true`.
- **Einstellungen:** API-Schlüssel (verdeckt angezeigt, nur lokal gespeichert), Modell-ID frei eintragbar, Knopf „Verbindung testen“.
- **Aufbau im Code:** eine KI-Schicht unter `src/ai/` mit einer Funktion pro KI-Funktion. Prompts liegen als eigene Dateien unter `src/ai/prompts/`, damit sie in die native App übernommen werden können.
- **Antwortformat:** Claude antwortet als JSON nach festem Schema (Tool Use). Die App prüft die Antwort gegen das Schema. Ist sie ungültig, erscheint eine Fehlermeldung und nichts wird verändert.
- **Bedienung:** Ladeanzeige mit „Abbrechen“, verständliche Fehlermeldungen (kein Schlüssel, offline, Limit erreicht, ungültige Antwort). Jedes Übernehmen ist ein Rückgängig-Schritt.
- **Zustimmung:** Beim ersten Aufruf einer KI-Funktion erklärt ein Hinweis, welche Daten an Anthropic gehen, mit „Zulassen“ und „Abbrechen“. Das übt bereits ein, was der App Store später verlangt.
- **Verbrauch:** Nach jedem Aufruf werden die verbrauchten Tokens kurz angezeigt, damit die Kosten abschätzbar sind.

**Größte Unsicherheit:** „Skizze verbessern“ ist die schwierigste Funktion. Der Prototyp soll zeigen, ob Claude aus Strichdaten verlässlich saubere Formen erzeugt. Die Ergebnisse werden während der Tests gesammelt und bewertet.

## Präsentieren und Export

Präsentiert wird im Vollbild am iPad. Weitergegeben wird als PDF oder PowerPoint-Datei über das Teilen-Menü.

**Präsentationsmodus**

- Start ab der ersten oder der aktuellen Slide. Die Slide füllt den Bildschirm, der Rand bleibt schwarz.
- Weiter und zurück durch Wischen oder Tippen auf die rechte bzw. linke Bildschirmhälfte.
- Kurz eingeblendete Anzeige „Slide 3 / 12“ beim Wechsel.
- Beenden über ein dezentes X oder durch Wischen nach unten.
- Nicht sichtbar: ausgeblendete Ebenen, KI-Hilfsrahmen, Auswahlrahmen und Werkzeuge.
- Auf einen Beamer oder Fernseher kommt die Präsentation über die normale Bildschirmspiegelung des iPad.

**Export**

| Format | Inhalt |
| --- | --- |
| PDF | eine Seite pro Slide im Format 16:9. Text ist auswählbar, Zeichnungen bleiben bei 200 % Zoom scharf |
| PowerPoint (.pptx) | eine Folie pro Slide im Format 16:9. Textboxen werden echte, bearbeitbare PowerPoint-Textfelder. Bilder bleiben Bilder. Striche und Formen kommen pro Ebene als transparentes Bild in hoher Auflösung |

- Es wird immer die ganze Präsentation exportiert, ohne ausgeblendete Ebenen.
- Der Export-Dialog hat einen Schalter für das Hintergrundmuster.
- Dateiname = Titel der Präsentation. Ausgabe über das iPad-Teilen-Menü (`navigator.share` mit Datei), sonst als Download.

## Bedienung und Oberfläche

Die Oberfläche ist für das iPad im Querformat mit Pencil gebaut und lässt der Slide möglichst viel Platz.

- **Obere Leiste:** zurück zur Bibliothek, Titel, Rückgängig, Wiederholen, KI-Menü, Präsentieren, Export.
- **Links:** Slide-Leiste mit Miniaturen, einklappbar.
- **Werkzeugleiste:** schwebend, standardmäßig unten mittig, verschiebbar. Enthält Werkzeuge, Farbe und Strichstärke. Ein zweites Antippen des aktiven Werkzeugs öffnet dessen Einstellungen.
- **Rechts:** Ebenen-Panel, bei Bedarf einblendbar.
- **Hochformat:** muss funktionieren, darf aber einfacher aussehen.
- **Berührungsziele:** mindestens 44 × 44 Punkte.
- **Browser-Verhalten abschalten:** Auf der Zeichenfläche dürfen kein Doppeltipp-Zoom, keine Lupe, keine Textauswahl, kein Kontextmenü bei langem Drücken und kein Scrollen der Seite auftreten (`touch-action: none`, `user-select: none`, `-webkit-touch-callout: none`).
- **Darstellung:** helles Design. Ein Dunkelmodus ist nicht nötig.
- **Einstellungen:** API-Schlüssel, Modell-ID, Verbindung testen, „Mit Finger zeichnen“ (standardmäßig aus), Datum des letzten Backups.

## Meilensteine und Abnahme

Gebaut wird in 8 Schritten. Nach jedem ist eine lauffähige Version auf GitHub Pages online und wird am iPad getestet, bevor der nächste beginnt.

1. **Grundgerüst und PWA**
   - App lässt sich über „Zum Home-Bildschirm“ installieren und startet ohne Internet.
   - Jeder Push auf `main` ist nach wenigen Minuten online.
2. **Zeichenfläche mit Stift**
   - Eine 16:9-Slide, Stift mit Druck, Zoomen und Verschieben mit zwei Fingern, Rückgängig und Wiederholen.
   - Der Strich folgt dem Pencil ohne sichtbare Verzögerung. Schwacher und starker Druck ergeben deutlich unterschiedliche Breiten.
   - Eine aufgelegte Hand erzeugt keine Striche. Weder Lupe noch Seitenzoom noch Textauswahl tauchen auf.
3. **Alle Zeichenwerkzeuge**
   - Marker, Bleistift, beide Radierer-Modi, Farben und Strichstärken verhalten sich wie im Abschnitt Zeichnen beschrieben.
4. **Bibliothek, Slides und Speichern**
   - Mehrere Präsentationen, Slide-Leiste, automatisches Speichern, Backup-Export und -Import.
   - Nach dem Schließen und Neustarten der App ist alles unverändert da.
   - Ein Backup lässt sich nach dem Löschen und Neuinstallieren der App vollständig wieder einlesen.
5. **Lasso, Formen-Erkennung und Ebenen**
   - Ein grob gezeichneter Kreis, ein Rechteck und ein Pfeil werden beim Halten zuverlässig erkannt.
   - Gesperrte Ebenen lassen sich nicht verändern.
6. **Textboxen, Bilder und Hintergründe**
   - Scribble funktioniert in Textboxen. Fotos aus der Fotos-App lassen sich einfügen.
7. **Präsentieren und Export**
   - Das PDF öffnet in der Dateien-App, Text darin ist auswählbar.
   - Die .pptx-Datei öffnet in PowerPoint und Keynote, die Textfelder sind dort bearbeitbar.
8. **KI-Funktionen** in dieser Reihenfolge: Einstellungen und Verbindungstest, Gliederung erzeugen, Text aus Handschrift, Gestaltungsideen, Skizze verbessern.
   - Jede Funktion zeigt eine Vorschau. Abbrechen und Fehlerfälle ändern nichts an der Slide.

**Für jeden Meilenstein gilt:**

- Die Version läuft am iPad über GitHub Pages, ohne Fehler in der Konsole.
- `docs/datenmodell.md` und die Prompt-Dateien sind auf dem aktuellen Stand.
- Leistungstest ab Meilenstein 4: Eine Präsentation mit 20 Slides und je 200 Strichen bleibt beim Zeichnen und Wechseln der Slides flüssig.

## Nicht-Ziele, Annahmen und offene Fragen

**Nicht Teil von Version 1**

- Drücken (Squeeze) und Drehen (Barrel Roll) des Pencil Pro – im Browser nicht verfügbar, kommt mit der nativen App
- App Store, Login, Synchronisation, iCloud, eigener Server, Abo oder Bezahlfunktion
- Andere KI-Modelle als Claude, KI-Bildgenerierung
- Laserpointer oder Zeichnen während der Präsentation, Folienübergänge, Animationen
- Import von PowerPoint-Dateien, Formatierung einzelner Wörter in einer Textbox
- Englische Oberfläche, Dunkelmodus, Nutzung auf iPhone oder Computer

**Getroffene Annahmen (bei Bedarf ändern)**

- Stack React, TypeScript und Vite
- Formatierung gilt für die ganze Textbox
- Im PowerPoint-Export sind Zeichnungen Bilder, nur Text ist bearbeitbar
- Hintergrundmuster ist im Export standardmäßig sichtbar
- Höchstens 10 Ebenen pro Slide
- Voreingestelltes Modell ist das aktuelle Claude Sonnet, in den Einstellungen änderbar

**Offene Fragen vor dem Start**

- [ ] Arbeitstitel der App (für Manifest, Icon und Repository-Namen)
- [ ] Repository öffentlich oder privat? Mit einem kostenlosen GitHub-Konto funktioniert GitHub Pages nur für öffentliche Repositories. Bei privatem Code wäre Cloudflare Pages die kostenlose Alternative.
