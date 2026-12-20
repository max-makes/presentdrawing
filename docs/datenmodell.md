# Datenmodell

Stand: Meilenstein 4. Dieses Dokument wird in die native App (Phase 2) übernommen und mit jedem Meilenstein aktualisiert.
Quelle im Code: [`src/model/types.ts`](../src/model/types.ts).

## Koordinatensystem

- Jede Slide hat ein festes logisches Koordinatensystem von **1920 × 1080 Einheiten** (16:9).
- Ursprung oben links, x nach rechts, y nach unten.
- Alle Positionen und Breiten werden in diesen Einheiten gespeichert – unabhängig von Bildschirmgröße, Pixeldichte und Zoom.
- Abbildung auf den Bildschirm: `bildschirm = slide × scale + offset` (CSS-Pixel). Zoom und Verschiebung sind reiner Ansichtszustand und werden nicht gespeichert.

## Präsentation (`Presentation`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | eindeutige Kennung |
| `title` | string | Titel (leer → „Ohne Titel“) |
| `createdAt`, `updatedAt` | number | Zeitpunkte in ms seit 1970 (`Date.now()`) |
| `schemaVersion` | number | Version des Datenmodells, derzeit **1**. Beim Laden wird migriert; neuere Versionen werden abgelehnt |
| `slides` | `Slide[]` | Slides; **Reihenfolge = Reihenfolge im Array** |

## Slide (`Slide`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | eindeutig über alle Präsentationen |
| `background` | `"white"` \| `"grid"` \| `"dots"` \| `"lines"` | Hintergrundmuster (ab M6 wählbar, bis dahin `white`) |
| `layers` | `Layer[]` | Ebenen; **erste Ebene liegt unten** |

Format immer 16:9 (1920 × 1080 Einheiten). Neue Slides haben zwei Ebenen: „Hintergrund“ und „Zeichnung“.

## Ebene (`Layer`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | |
| `name` | string | z. B. „Hintergrund“, „Zeichnung“ |
| `visible` | boolean | ausgeblendete Ebenen werden nicht gezeichnet, präsentiert oder exportiert |
| `locked` | boolean | gesperrte Ebenen lassen sich nicht verändern (ab M5) |
| `elements` | `SlideElement[]` | Elemente; **erstes Element liegt unten** |

`SlideElement` ist derzeit nur `Stroke`; Form, Textbox und Bild folgen in M5/M6 (Unterscheidung über das Feld `type`).
Gezeichnet wird bis M5 auf der obersten sichtbaren, nicht gesperrten Ebene („Zeichnung“).

## Strich (`Stroke`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | eindeutige Kennung |
| `type` | `"stroke"` | Elementart |
| `tool` | `"pen"` \| `"marker"` \| `"pencil"` | Werkzeug, bestimmt die Darstellung |
| `color` | string `#rrggbb` | Farbe |
| `width` | number | Grundbreite in Slide-Einheiten (Voreinstellungen siehe unten) |
| `opacity` | number 0…1 | Deckkraft des ganzen Strichs (Stift 1, Marker 0,4, Bleistift 1 – Bleistift variiert pro Punkt) |
| `points` | `StrokePoint[]` | Original-Stiftpunkte (Rohdaten) |

### Stiftpunkt (`StrokePoint`)

Es werden die **Rohdaten** gespeichert, nicht das gerenderte Bild. So bleiben Striche bearbeitbar und können später von der KI verarbeitet werden. Alle Zwischenpunkte (`getCoalescedEvents()`) werden übernommen.

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `x`, `y` | number | Position in Slide-Einheiten, auf 0,01 gerundet |
| `p` | number 0…1 | Druck (`PointerEvent.pressure`), auf 0,001 gerundet. Maus: 0,5 |
| `tx`, `ty` | number −90…90 | Neigung in Grad (`tiltX`, `tiltY`), auf 0,1 gerundet. Meldet Safari nur `altitudeAngle`/`azimuthAngle`, wird umgerechnet: `tx = atan(cos(az)/tan(alt))`, `ty = atan(sin(az)/tan(alt))` |
| `t` | number | Zeit in ms seit Beginn des Strichs |

Der Punkt des `pointerup`-Ereignisses wird nicht gespeichert, da er Druck 0 meldet.

### Darstellung: Aufbereitung der Rohdaten (alle Werkzeuge)

Gerendert wird mit [perfect-freehand](https://github.com/steveruizok/perfect-freehand). Die Rohdaten werden **nur für die Darstellung** aufbereitet (`preparePoints` in `src/canvas/strokeRender.ts`), gespeichert bleiben die Originalpunkte:

1. **Druckkurve:** `p' = 0,1 + 0,9 · clamp(p, 0, 1)^1,2`
2. **Druck und Neigung glätten:** gleitendes Mittel, neuer Wert mit Gewicht 0,2
3. **Punkte zusammenfassen:** Punkte näher als `max(0,75; 0,15 · width)` am vorigen werden verworfen (nur ihr Druck fließt ein)
4. **Position glätten:** zwei Durchläufe eines 1-2-1-Filters, Anfangs- und Endpunkt bleiben fest

Grund: Der Pencil liefert bis zu 240 Punkte/s, auf ganze Bildschirmpixel gerundet und mit leicht schwankendem Druck. Ohne Aufbereitung entstehen bei langsamen, leichten Strichen ausgefranste Ränder und Kerben (sich selbst kreuzender Umriss).

### Darstellung je Werkzeug

| Werkzeug | Verfahren | Parameter |
| --- | --- | --- |
| Stift `pen` | perfect-freehand-Umriss, deckend gefüllt | thinning 0,65 · smoothing 0,6 · streamline 0,45 · runde Kappen |
| Marker `marker` | perfect-freehand-Umriss, **ein** Füllvorgang mit Deckkraft 0,4 – dadurch keine Selbstüberlagerung innerhalb eines Strichs | thinning 0,12 · smoothing 0,7 · streamline 0,5 |
| Bleistift `pencil` | kurze Liniensegmente, deckend mit Mischart „darken“, Körnungsmuster | siehe unten |

Gemeinsam: `size = width`, `simulatePressure = false` (echter Pencil-Druck).

**Bleistift** (Mindestabstand der Punkte hier `max(0,75; 0,075 · width)`):

- Neigung `n` = Winkel zur Senkrechten aus tiltX/tiltY, normiert 0…1 (1 = flach)
- Deckkraft je Segment: `(0,12 + 0,88 · druck^0,9) · (1 − 0,45 · n)` – Druck steuert die Deckkraft, Neigung macht heller
- **Deckkraft ohne Transparenz:** Jede Stufe wird mit einer deckenden Farbe gezeichnet, die zum Papierweiß hin aufgehellt ist (`weiß + (farbe − weiß) · deckkraft · korn`), Mischart `darken` (Minimum je Farbkanal). Graphit dunkelt dadurch nur ab; überlappende Segmente addieren sich nicht. Mit Transparenz entstanden an jedem Stufenwechsel dunkle Punkte (überlappende runde Enden).
- Vorschau während des Zeichnens: die durchsichtige Vorschau-Ebene wird per CSS `mix-blend-mode: darken` über die Slide gelegt.
- **Hinweis für den Export (M7):** `darken` setzt einen hellen Untergrund voraus. Auf einer transparenten Ebene ergäbe es weißliche Ränder – beim Export pro Ebene muss der Bleistift daher in Transparenz umgerechnet werden (Weiß → durchsichtig).
- Breite je Segment: `width · (0,75 + 0,25 · druck) · (1 + 3 · s^1,5)` mit `s = max(0, (n − 0,35) / 0,65)` – ab ca. 30° Neigung deutlich breiter
- Deckkraft und Breite werden auf je 16 Stufen gerundet; Segmente gleicher Stufe werden zu einem Pfad zusammengefasst (Leistung), runde Enden
- Körnung: Rauschmuster 96 × 96, ca. 30 % der Pixel heller (Korn-Faktor 0…0,66), 1 Musterpixel = 0,5 Slide-Einheiten; Muster je Farbe und Stufe zwischengespeichert

### Werkzeug-Voreinstellungen

| Werkzeug | Voreinstellungen (Breite) | Schieberegler | Standard |
| --- | --- | --- | --- |
| Stift | 4 · 8 · 16 | 1–40 | Schwarz, 8 |
| Marker | 16 · 28 · 48 | 6–96 | Gelb, 28 |
| Bleistift | 3 · 6 · 10 | 1–24 | Schwarz, 6 |
| Radierer (Durchmesser) | 12 · 32 · 80 | 4–200 | 32, Modus „ganzer Strich“ |

Standardfarben: `#1d1d1f #8e8e93 #ffffff #e5484d #f76b15 #ffc53d #30a46c #2f5bea #8e4ec6 #a1662f`.
Werkzeugeinstellungen und „Meine Farben“ (bis zu 12 eigene Farben, erst nach „Übernehmen“ gespeichert, im Bearbeiten-Modus löschbar) werden lokal gespeichert (`localStorage`, Schlüssel `presentdrawing.tools.v1`), ebenso die Position der Werkzeugleiste.

## Radierer

Der Radierer erzeugt keine eigenen Elemente, sondern verändert die Strichliste. Eine Radierbewegung (Aufsetzen bis Absetzen) ist **ein** Rückgängig-Schritt.

- **Ganzen Strich löschen:** Ein Strich wird entfernt, sobald die Radiererbewegung ihm näher als `radius + width/2` kommt (Strecke-zu-Strecke-Abstand, auch bei schnellen Bewegungen).
- **Teile wegradieren:** Die Punkte des Strichs werden verdichtet (Abstand ≤ radius/3, Werte linear interpoliert). Punkte näher als `radius + 0,3 · width` entfallen; der Strich wird an diesen Stellen in neue Striche geteilt (neue `id`, gleiche Eigenschaften). Teile mit weniger als 2 Punkten entfallen.

Testseite mit nachgestellten Pencil-Daten: `npm run dev`, dann `/dev/stroke-test.html` öffnen.

## Rückgängig / Wiederholen

- Die Daten sind unveränderlich: Jede Änderung erzeugt eine neue Präsentation, unveränderte Slides, Ebenen und Elemente werden weiterverwendet (geteilte Verweise).
- Ein Schritt speichert die Präsentation vorher und nachher sowie die jeweils angezeigte Slide.
- Verlauf **pro Präsentation**, bis zu 100 Schritte (Anforderung: mindestens 50). Ein neuer Schritt leert den Wiederholen-Stapel. Beim Schließen der Präsentation wird der Verlauf verworfen.
- Rückgängig-Schritte: neuer Strich, Radierbewegung, Slide hinzufügen/duplizieren/löschen/verschieben, Titel ändern.
- Bedienung: Knöpfe, Tipp mit zwei Fingern (rückgängig), Tipp mit drei Fingern (wiederholen), am Computer Strg+Z / Strg+Umschalt+Z / Strg+Y.
- Der Verlauf wird nicht gespeichert.

## Speicherung

IndexedDB, Datenbank `presentdrawing` (über [Dexie](https://dexie.org)), Version 1:

| Tabelle | Schlüssel / Index | Inhalt |
| --- | --- | --- |
| `presentations` | `id`, Index `updatedAt` | Präsentation **ohne** Slide-Inhalte: `id, title, createdAt, updatedAt, schemaVersion, slideIds[]`, `thumbnail` (JPEG-Blob der ersten Slide, 384 px breit) |
| `slides` | `id`, Index `presentationId` | `{ id, presentationId, slide }` – eine Zeile pro Slide |
| `meta` | `key` | Einstellungen, z. B. `lastBackupAt` |

- **Automatisch speichern** ca. 1 s nach der letzten Änderung. Es werden nur geänderte Slides geschrieben (Vergleich per Objektverweis), entfernte Slides gelöscht. Das Vorschaubild wird nur neu erzeugt, wenn sich die erste Slide ändert.
- Beim Verlassen der App (Seite verborgen, `pagehide`) und beim Zurückgehen zur Bibliothek wird sofort gespeichert.
- Beim ersten Start fordert die App `navigator.storage.persist()` an.
- Lokal im Browser (`localStorage`), nicht im Backup: Werkzeugeinstellungen, „Meine Farben“, Position der Werkzeugleiste, Slide-Leiste ein/aus.

## Backup-Format

Eine ZIP-Datei (erstellt mit [fflate](https://github.com/101arrowz/fflate)):

```
manifest.json
presentations/<id>.json
images/<id>.<ext>        (ab Meilenstein 6)
```

`manifest.json`:

```json
{
  "format": "presentdrawing-backup",
  "formatVersion": 1,
  "schemaVersion": 1,
  "exportedAt": "2026-12-20T15:00:00.000Z",
  "presentations": ["<id>", "…"]
}
```

`presentations/<id>.json` enthält die vollständige `Presentation` (mit Slides, Ebenen, Elementen) wie oben beschrieben.

- **Export:** alle Präsentationen („Backup sichern“) oder eine einzelne (Kachel-Menü). Ausgabe über das Teilen-Menü (`navigator.share` mit Datei), sonst als Download. Nur ein vollständiges Backup setzt „letztes Backup“.
- **Import:** prüft `format` und `formatVersion`, migriert jede Präsentation. Bei bereits vorhandener `id`: **Ersetzen**, **Als Kopie anlegen** (durchgehend neue ids, Titel „… (Kopie)“) oder **Überspringen**.
- **Erinnerung:** Gibt es Präsentationen und ist das letzte vollständige Backup älter als 7 Tage (oder gibt es keines), zeigt die Bibliothek einen Hinweis.

## Leistung

- Zeichenfläche mit zwei Ebenen: Basis (fertige Elemente) und Vorschau (laufender Strich).
- Neuer Strich: wird nur obendrauf auf die Basis gezeichnet, wenn darüber keine Ebene Inhalt hat.
- Zoomen/Verschieben: Die Basis wird als Zwischenbild skaliert und erst nach der Geste scharf neu gezeichnet.
- Gemessen am PC (Chrome, iPad-Auflösung 2732 × 2048), Slide mit 200 gemischten Strichen: neu zeichnen ca. 30–70 ms (Bleistift ist am teuersten), eine geänderte Slide speichern ca. 25 ms, Präsentation mit 20 × 200 Strichen laden ca. 200 ms.
- Testdaten: Einstellungen → „Testpräsentation 20 × 200 Striche anlegen“.
