# Datenmodell

Stand: Meilenstein 8. Dieses Dokument wird in die native App (Phase 2) übernommen und mit jedem Meilenstein aktualisiert.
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
| `background` | `"white"` \| `"grid"` \| `"dots"` \| `"lines"` | Hintergrundmuster: weiß, kariert, Punkte, Linien |
| `layers` | `Layer[]` | Ebenen; **erste Ebene liegt unten** |

Format immer 16:9 (1920 × 1080 Einheiten). Neue Slides haben zwei Ebenen: „Hintergrund“ und „Zeichnung“ und übernehmen den Hintergrund der Slide, nach der sie eingefügt werden.

### Hintergrundmuster

- Wahl pro Slide über den Knopf „Hintergrund“ in der oberen Leiste (ein Rückgängig-Schritt).
- Fester Rasterabstand **40 Einheiten**. Kariert und Linien: Linien `#d5d9e0`, 1,5 Einheiten breit; Punkte: Radius 2,5, `#c3c8d1`.
- Das Muster ist kein Element: Es liegt unter allen Ebenen, lässt sich nicht bemalen, radieren oder auswählen. Es wird beim Präsentieren und Exportieren gezeichnet; `drawSlide(…, { background: false })` lässt es weg (Schalter im Export-Dialog, M7).

## Ebene (`Layer`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | |
| `name` | string | z. B. „Hintergrund“, „Zeichnung“ |
| `visible` | boolean | ausgeblendete Ebenen werden nicht gezeichnet, präsentiert oder exportiert |
| `locked` | boolean | gesperrte Ebenen lassen sich nicht verändern und nicht mit dem Lasso auswählen |
| `elements` | `SlideElement[]` | Elemente; **erstes Element liegt unten** |

`SlideElement` ist `Stroke`, `Shape`, `TextBox` oder `ImageElement` (Unterscheidung über das Feld `type`).

- Höchstens **10 Ebenen** pro Slide, mindestens eine.
- Gezeichnet, radiert und mit dem Lasso ausgewählt wird nur auf der **aktiven Ebene**. Sie wird im Ebenen-Panel gewählt (pro Slide, nur für die laufende Sitzung, nicht gespeichert). Ohne Wahl gilt die oberste sichtbare, nicht gesperrte Ebene.
- Ist die aktive Ebene gesperrt oder ausgeblendet, wird nichts verändert; die App zeigt einen Hinweis.
- Ebenen-Panel: hinzufügen (über der aktiven, Name „Ebene n“), umbenennen, nach oben/unten, ein-/ausblenden, sperren, löschen (mit Rückfrage, wenn sie Elemente enthält). Alle Änderungen sind Rückgängig-Schritte.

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

Es werden die **Rohdaten** gespeichert, nicht das gerenderte Bild. So bleiben Striche bearbeitbar und können später von der KI verarbeitet werden. Alle Zwischenpunkte (`getCoalescedEvents()`) werden übernommen – aber nur zeitlich neue: Safari auf dem iPad liefert dort teils schon gemeldete Punkte erneut, der Strich würde sonst immer wieder ein Stück zurückspringen.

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
| Text (Schriftgröße) | 36 · 56 · 88 | 12–240 | Schwarz, 56, links |
| Radierer (Durchmesser) | 12 · 32 · 80 | 4–200 | 32, Modus „ganzer Strich“ |

Standardfarben: `#1d1d1f #8e8e93 #ffffff #e5484d #f76b15 #ffc53d #30a46c #2f5bea #8e4ec6 #a1662f`.
Werkzeugeinstellungen und „Meine Farben“ (bis zu 12 eigene Farben, erst nach „Übernehmen“ gespeichert, im Bearbeiten-Modus löschbar) werden lokal gespeichert (`localStorage`, Schlüssel `presentdrawing.tools.v1`), ebenso die Position der Werkzeugleiste.

## Form (`Shape`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | |
| `type` | `"shape"` | |
| `tool` | `"pen"` \| `"marker"` \| `"pencil"` | Werkzeug, mit dem die Form gezeichnet wurde; bestimmt die Darstellung (Formen-Werkzeug → `pen`) |
| `color` | string | Farbe `#rrggbb` |
| `width` | number | gleichmäßige Linienbreite in Slide-Einheiten (Stift: 0,8 × Werkzeugbreite, sonst Werkzeugbreite) |
| `opacity` | number | Marker 0,4, sonst 1 |
| `geometry` | `ShapeGeometry` | siehe unten |

`ShapeGeometry` (alle Werte in Slide-Einheiten, Winkel in Radiant):

| `kind` | Felder | Bedeutung |
| --- | --- | --- |
| `line` | `a`, `b` (`{x, y}`) | Anfangs- und Endpunkt |
| `arrow` | `a`, `b` | Pfeilspitze bei `b`; Größe der Spitze: `min(0,45 · Länge, max(24, 4 · width))`, Öffnungswinkel ±25,7° |
| `curvedArrow` | `a`, `c1`, `c2`, `b` | Gebogener oder geschwungener Pfeil: kubische Bézier-Kurve von `a` nach `b` mit den Kontrollpunkten `c1`, `c2` (ein Bogen oder eine S-Kurve). Pfeilspitze bei `b`, ausgerichtet vom Kurvenpunkt bei t = 0,92 zur Spitze; Größe wie beim Pfeil mit der Kurvenlänge. Für den PPTX-Export (Meilenstein 7) als Freiform-Linie mit Pfeilende vorgesehen. |
| `rect` | `points` (4 Ecken) | Ecken in Umlaufreihenfolge; das Rechteck darf gedreht sein |
| `triangle` | `points` (3 Ecken) | |
| `ellipse` | `cx, cy, rx, ry, rotation` | Mittelpunkt, Halbachsen, Drehung; Kreis: `rx = ry` |

Darstellung: Linie mit runden Enden und Ecken; Bleistift-Formen mit Körnung wie der Bleistift (feste Stufe 0,75).

## Textbox (`TextBox`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | |
| `type` | `"text"` | |
| `x`, `y` | number | linke obere Ecke; Drehpunkt |
| `width` | number | Breite; der Text wird darauf umbrochen |
| `rotation` | number | Drehung in Radiant um (x, y) |
| `text` | string | Text, Zeilenumbrüche als `\n` |
| `fontSize` | number | Schriftgröße in Slide-Einheiten |
| `color` | string | `#rrggbb` |
| `bold`, `italic` | boolean | |
| `align` | `"left"` \| `"center"` \| `"right"` | Ausrichtung |

- Die **Höhe wird nicht gespeichert**: Sie ergibt sich aus dem Umbruch (Zeilenhöhe 1,25 × Schriftgröße, mindestens eine Zeile).
- Schrift: Systemschrift des Geräts (`system-ui, -apple-system, …`, auf dem iPad San Francisco); fett = 700.
- Umbruch: an Leerzeichen; ein zu langes Wort wird zeichenweise umbrochen; Leerzeichen am Zeilenende zählen nicht zur Breite (wie im Eingabefeld).
- Formatierung gilt immer für die ganze Textbox.
- Die KI-Funktion „Text aus Handschrift“ (M8) erzeugt Textboxen dieses Formats.

### Bearbeiten

- Werkzeug **Text**: Antippen (Stift, Maus oder ein Finger) legt an der Stelle eine Textbox an (Breite 720, am rechten Rand verkürzt bzw. nach links gerückt) oder öffnet die angetippte. Antippen außerhalb, Werkzeugwechsel, Slide- oder Ebenenwechsel und Antippen der übrigen Leisten beenden die Bearbeitung.
- Eingabe in ein echtes Textfeld (`<textarea>`) über der Slide – mit Tastatur oder dem Pencil über **Scribble**. Es folgt Zoom, Verschieben und Drehung; die Textbox selbst wird währenddessen nicht auf die Zeichenfläche gezeichnet.
- Werkzeugleiste: Farbe (Palette inkl. eigener Farben), Schriftgröße (36 · 56 · 88, frei 12–240 im Panel), fett, kursiv, Ausrichtung (links → Mitte → rechts). Änderungen gelten für die bearbeitete Textbox und neue Textboxen; beim Öffnen einer Textbox übernimmt die Leiste deren Format. Die Leiste nimmt dem Textfeld den Fokus nicht.
- Rahmen ziehen = verschieben, runder Griff rechts = Breite (mindestens 80).
- Übernommen wird beim Beenden als **ein** Rückgängig-Schritt; Leerzeichen am Ende entfallen. **Leere Textboxen werden gelöscht** (neue gar nicht erst angelegt).
- Standard: Schwarz, 56, normal, links.

## Bild (`ImageElement`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | |
| `type` | `"image"` | |
| `x`, `y` | number | linke obere Ecke; Drehpunkt |
| `width`, `height` | number | Größe auf der Slide |
| `rotation` | number | Drehung in Radiant um (x, y) |
| `imageId` | string (UUID) | Verweis auf das gespeicherte Bild (Tabelle `images`) |

- Einfügen über den Knopf „Bild einfügen“: Dateiauswahl für **JPEG und PNG** (iPad: Fotos-Mediathek, Kamera oder Dateien-App).
- Gespeichert wird das Bild auf höchstens **2560 px** Kantenlänge verkleinert (JPEG Qualität 0,9 bzw. PNG mit Transparenz); kleinere Bilder unverändert.
- Platziert in der Mitte der aktiven Ebene, höchstens halbe Slide-Breite (960) und 80 % der Höhe, nie vergrößert; danach ausgewählt.
- Verschieben, proportional skalieren und drehen über die Auswahlgriffe (Finger oder Lasso).
- Mehrere Bild-Elemente können auf dasselbe gespeicherte Bild verweisen (Duplizieren, Kopie einer Präsentation).
- Solange ein Bild noch lädt oder fehlt, zeigt die Slide einen grauen Platzhalter.

## Formen-Erkennung

Ohne KI, im Gerät (`src/canvas/shapeRecognize.ts`). Ausgelöst durch
- **Halten:** mit Stift, Marker oder Bleistift zeichnen und am Ende **0,5 s** stillhalten (Bewegung ≤ 6 Bildschirmpunkte). Die Form ersetzt sofort den Strich in der Vorschau; weitere Bewegungen zählen nicht mehr.
- **Formen-Werkzeug:** jeder Strich wird nach dem Absetzen umgewandelt.

Nicht erkannt → der Strich bleibt unverändert. Eine erkannte Form wird gleich ausgewählt und lässt sich an Griffen anpassen (mit dem Finger oder im Lasso-Werkzeug).

Ablauf (Strich entrauscht – Zitterpunkte mit Abstand < max(2, 1 % der Größe) entfallen, Auf- und Abhebe-Häkchen an den Enden (≤ 16 Einheiten, ≤ 25 % des Wegs, zurücklaufend) werden abgeschnitten –, dann auf 96 gleichmäßig verteilte Punkte umgerechnet; Mindestlänge 30 Einheiten):
1. **Linie:** Sehne / Weglänge ≥ 0,92 und größte Abweichung ≤ max(6, 7 % der Länge). Winkel nahe 0°/90° (±4°) wird eingerastet.
2. **Offener Strich → Pfeil (ein Zug):** Spitze = erste scharfe Umkehr (Richtungsänderung > 100° über ±4 Punkte, frühestens bei 25 % des Strichs), genau: der Punkt, der in diesem Bereich in Zeichenrichtung am weitesten vorne liegt. Davor der **Schaft**:
   - **gerade** (Sehne/Weg ≥ 0,9, Abweichung ≤ max(8, 8 %)) → `arrow`, Richtung = Sehne;
   - **gebogen oder geschwungen** → `curvedArrow`: Sehne ≥ 30 % des Wegs (keine Spirale), keine Ecke (Richtungsänderung über ±4 Punkte ≤ 45°), kubische Bézier-Kurve passt (Enden fest, Kontrollpunkte nach kleinsten Quadraten, Parameter per Newton nachgeführt; mittlere Abweichung ≤ max(2,5; 1,5 % des Wegs), größte ≤ max(7; 5 %)). Richtung = vom Kurvenpunkt bei t = 0,95 zur Spitze. Ein fast gerader Schaft bleibt gerade, außer er weicht ≥ max(4, 3 %) ab und sein Ende läuft > 12° schräg zur Sehne (leichtes S).
   Danach die Spitze (Bezugslänge = Schaftlänge): mindestens 5 % davon, alle Punkte innerhalb von 60 % um die Spitze, im Mittel zurücklaufend, und entweder **auf beiden Seiten** des Schafts (seitlich ≥ max(4, min(3 % des Schafts, 20 % der Spitzengröße))) oder **ein einzelner gerader Widerhaken** (Sehne/Weg ≥ 0,85, 5–50 % des Schafts, 5–70° schräg zurück). Wird auch umgekehrt geprüft (Spitze zuerst gezeichnet).
   **Pfeilspitze nachträglich (wird vor allen anderen Formen geprüft):** Der Strich wird an Knicken > 60° (über ±3 Punkte) in 1–4 gerade Teilstücke zerlegt (Stücke unter ca. 10 % des Strichs zählen nicht; ein stark gerundeter Knick wird am Punkt mit dem größten Abstand zur Sehne geteilt). Ziele sind die Enden von Linien, die Spitze vorhandener (gebogener) Pfeile und die Enden **freier Striche** auf der aktiven Ebene, die gerade oder ein sauberer Bogen bzw. eine S-Kurve sind (Prüfung wie beim Schaft oben). Jedes Teilstück muss ein Widerhaken an **demselben** Ende sein: höchstens 70 % der Schaftlänge, ein Ende ≤ max(30, halbe Stücklänge) am Schaftende, das andere 5–80° schräg zurück zur Endrichtung. So passen ein einzelner Haken, ein „V“ und „von der Spitze aus: Haken, zurück, Haken“. Linie → Pfeil, freier Strich → Pfeil bzw. gebogener Pfeil (gleiche id, Farbe, Breite und Werkzeug; ein Rückgängig-Schritt). Weitere Haken an der Spitze eines vorhandenen Pfeils werden aufgenommen (kein neues Element, kein Rückgängig-Schritt).
   Prüfung mit echten iPad-Strichen (Backup „Pfeiltest“, 19 Pfeile in einem Zug, 5 aus Linie + Spitze): alle erkannt, alle als gerade Pfeile. Realistischer Zufallstest `node dev/shape-random-test.ts` (runde Ecken, Wackeln, Aufsetzhaken, Halten; je 200 pro Zeichenweise): gerade Pfeile 93–100 %, Bögen 93–100 %, S-Kurven 72–98 %; Fehltreffer: 1 von 200 Kritzeleien, 2 von 200 zittrigen Bögen, sonst keine (Haken, saubere Bögen ohne Spitze, Zickzack, S- und Wellenlinien, Häkchen, L-Ecken, Spiralen).
   Formen-Werkzeug: Wird nichts erkannt, erscheint der Hinweis „Keine Form erkannt“ und der Strich bleibt.
3. **Geschlossen** (Abstand Anfang–Ende < 30 % der Größe): Eckpunkte per Ramer-Douglas-Peucker (ε = 6 % der Diagonale), fast gerade Knicke (< 28°) entfallen.
   - 3 Ecken und mittlere Abweichung < 5 % der Diagonale → **Dreieck**
   - 4 Ecken und Abweichung < 5 % → **Rechteck**, ausgerichtet an der längsten Kante (nahe der Achsen ±8° eingerastet), Größe aus den 4–96-%-Quantilen
   - sonst Ellipse anpassen (Hauptachsen aus der Kovarianz); mittlere relative Radiusabweichung < 14 % → **Ellipse**, Achsenverhältnis > 0,85 → **Kreis**
4. Sonst: nicht erkannt.

Testseite: `npm run dev`, dann `/dev/shape-test.html`.

## Lasso und Auswahl

- Freie Linie auf der aktiven Ebene; ausgewählt wird jedes Element, von dem mindestens **50 %** der Punkte (bei Formen: Umrisspunkte; bei Textboxen und Bildern ein Raster von 7 × 7 Punkten über die Fläche) innerhalb liegen. Kurzes Antippen wählt das oberste Element unter dem Stift (Textbox und Bild: irgendwo auf der Fläche).
- Eine einzelne Textbox bzw. ein einzelnes Bild zeigt einen mitgedrehten Rahmen.
- Auswahlrahmen mit Griffen: Ecken **skalieren proportional** (gegenüberliegende Ecke bleibt fest), runder Griff oben **dreht** (Einrasten auf 45°-Schritte ±3°), Ziehen im Rahmen **verschiebt**.
- Einzelne Form: statt der Eckgriffe die Formgriffe – Endpunkte (Linie, Pfeil), Ecken (Rechteck bleibt rechtwinklig, gegenüberliegende Ecke fest; Dreieck frei), Achsenenden (Ellipse, symmetrisch um die Mitte). Gebogener Pfeil: zwei Endgriffe (die Kurve dreht und streckt sich mit, das andere Ende bleibt fest) und zwei Griffe **auf der Kurve** bei t = 1/3 und 2/3 – die Kontrollpunkte werden so berechnet, dass die Kurve durch beide Griffe läuft.
- Menü: **Duplizieren** (Kopie um 30 Einheiten versetzt, wird ausgewählt), **Farbe** (Standard- und eigene Farben; Bilder bleiben unverändert, bei reiner Bildauswahl ausgeblendet), **Löschen**.
- Verändern geht mit **einem Finger** (Finger auf Rahmen oder Griff, in jedem Werkzeug) und im Lasso-Werkzeug auch mit dem Stift. Ein zweiter Finger bricht ab und zoomt stattdessen. Mit Zeichenwerkzeugen zeichnet der Stift immer – auch auf Griffen, damit z. B. eine Pfeilspitze direkt am Ende der eben erkannten Linie beginnen kann.
- Antippen außerhalb (Stift oder ein Finger) und Werkzeugwechsel heben die Auswahl auf.
- Skalieren ändert bei Strichen Punkte und `width`; bei Formen Geometrie und `width`; bei Textboxen `width` und `fontSize`; bei Bildern `width` und `height`. Drehen addiert bei Textbox und Bild zu `rotation`. Druck und Neigung bleiben.
- Jede Veränderung ist **ein** Rückgängig-Schritt.

## Radierer

Der Radierer erzeugt keine eigenen Elemente, sondern verändert die Elementliste der aktiven Ebene. Eine Radierbewegung (Aufsetzen bis Absetzen) ist **ein** Rückgängig-Schritt. **Formen** werden in beiden Modi als Ganzes gelöscht. **Textboxen und Bilder** radiert der Radierer nicht – sie werden über die Auswahl gelöscht.

- **Ganzen Strich löschen:** Ein Strich wird entfernt, sobald die Radiererbewegung ihm näher als `radius + width/2` kommt (Strecke-zu-Strecke-Abstand, auch bei schnellen Bewegungen).
- **Teile wegradieren:** Die Punkte des Strichs werden verdichtet (Abstand ≤ radius/3, Werte linear interpoliert). Punkte näher als `radius + 0,3 · width` entfallen; der Strich wird an diesen Stellen in neue Striche geteilt (neue `id`, gleiche Eigenschaften). Teile mit weniger als 2 Punkten entfallen.

Testseite mit nachgestellten Pencil-Daten: `npm run dev`, dann `/dev/stroke-test.html` öffnen.

## Rückgängig / Wiederholen

- Die Daten sind unveränderlich: Jede Änderung erzeugt eine neue Präsentation, unveränderte Slides, Ebenen und Elemente werden weiterverwendet (geteilte Verweise).
- Ein Schritt speichert die Präsentation vorher und nachher sowie die jeweils angezeigte Slide.
- Verlauf **pro Präsentation**, bis zu 100 Schritte (Anforderung: mindestens 50). Ein neuer Schritt leert den Wiederholen-Stapel. Beim Schließen der Präsentation wird der Verlauf verworfen.
- Rückgängig-Schritte: neuer Strich oder neue Form, Textbox übernehmen, Bild einfügen, Hintergrund ändern, Radierbewegung, Auswahl verschieben/skalieren/drehen/duplizieren/umfärben/löschen, Formgriffe, Ebenen-Änderungen, Slide hinzufügen/duplizieren/löschen/verschieben, Titel ändern.
- Bedienung: Knöpfe, Tipp mit zwei Fingern (rückgängig), Tipp mit drei Fingern (wiederholen), am Computer Strg+Z / Strg+Umschalt+Z / Strg+Y.
- Der Verlauf wird nicht gespeichert.

## Speicherung

IndexedDB, Datenbank `presentdrawing` (über [Dexie](https://dexie.org)), Version 2:

| Tabelle | Schlüssel / Index | Inhalt |
| --- | --- | --- |
| `presentations` | `id`, Index `updatedAt` | Präsentation **ohne** Slide-Inhalte: `id, title, createdAt, updatedAt, schemaVersion, slideIds[]`, `thumbnail` (JPEG-Blob der ersten Slide, 384 px breit) |
| `slides` | `id`, Index `presentationId` | `{ id, presentationId, slide }` – eine Zeile pro Slide |
| `meta` | `key` | Einstellungen, z. B. `lastBackupAt` |
| `images` | `id` | `{ id, blob, type, width, height }` – Bilder getrennt von den Slides (ab Version 2) |

- **Automatisch speichern** ca. 1 s nach der letzten Änderung. Es werden nur geänderte Slides geschrieben (Vergleich per Objektverweis), entfernte Slides gelöscht. Das Vorschaubild wird nur neu erzeugt, wenn sich die erste Slide ändert.
- Beim Verlassen der App (Seite verborgen, `pagehide`) und beim Zurückgehen zur Bibliothek wird sofort gespeichert.
- Bilder werden beim Zeichnen einmal dekodiert (`ImageBitmap`) und beim Verlassen des Editors freigegeben.
- Bilder, auf die keine Slide mehr verweist, löscht die App beim Öffnen der Bibliothek und beim Löschen einer Präsentation (nicht während der Bearbeitung – der Rückgängig-Verlauf kann sie noch brauchen).
- Beim ersten Start fordert die App `navigator.storage.persist()` an.
- Lokal im Browser (`localStorage`), nicht im Backup: Werkzeugeinstellungen, „Meine Farben“, Position der Werkzeugleiste, Slide-Leiste und Ebenen-Panel ein/aus.

## Backup-Format

Eine ZIP-Datei (erstellt mit [fflate](https://github.com/101arrowz/fflate)):

```
manifest.json
presentations/<id>.json
images/<id>.jpg | .png   (ab Meilenstein 6, unkomprimiert abgelegt)
```

`manifest.json`:

```json
{
  "format": "presentdrawing-backup",
  "formatVersion": 1,
  "schemaVersion": 1,
  "exportedAt": "2026-12-20T15:00:00.000Z",
  "presentations": ["<id>", "…"],
  "images": { "<imageId>": { "type": "image/jpeg", "width": 2560, "height": 1920 } }
}
```

`presentations/<id>.json` enthält die vollständige `Presentation` (mit Slides, Ebenen, Elementen) wie oben beschrieben.

- **Export:** alle Präsentationen („Backup sichern“) oder eine einzelne (Kachel-Menü). Ausgabe über das Teilen-Menü (`navigator.share` mit Datei), sonst als Download. Nur ein vollständiges Backup setzt „letztes Backup“.
- **Export** enthält alle Bilder, auf die die exportierten Präsentationen verweisen; `images` fehlt in älteren Backups.
- **Import:** prüft `format` und `formatVersion`, migriert jede Präsentation und übernimmt deren Bilder (gleiche Bild-ids; fehlende Bilder erscheinen als Platzhalter). Bei bereits vorhandener `id`: **Ersetzen**, **Als Kopie anlegen** (durchgehend neue ids, Titel „… (Kopie)“) oder **Überspringen**.
- **Erinnerung:** Gibt es Präsentationen und ist das letzte vollständige Backup älter als 7 Tage (oder gibt es keines), zeigt die Bibliothek einen Hinweis.

## Präsentieren

- Knopf „Präsentieren“ (obere Leiste): **ab der ersten** oder **ab dieser Slide**.
- Vollbild (Fullscreen-API, wo erlaubt; als Home-Bildschirm-App ohnehin bildschirmfüllend), Slide eingepasst, Rand schwarz. Gezeichnet wird nur der Inhalt: ohne ausgeblendete Ebenen, Auswahl, Werkzeuge; mit Hintergrundmuster.
- Weiter/zurück: Tippen auf die rechte/linke Hälfte, Wischen nach links/rechts (≥ 60 px), Tastatur (Pfeile, Leertaste, Bild auf/ab, Pos1/Ende). Mehrere Finger lösen nichts aus.
- Beim Wechsel 1,5 s Anzeige „Slide n / m“.
- Beenden: X oben rechts, Wischen nach unten, Esc. Bilder der Nachbar-Slides werden vorgeladen.
- Beamer/Fernseher: Bildschirmspiegelung des iPad.

## Export

Knopf „Exportieren“ (obere Leiste). Exportiert wird immer die ganze Präsentation **ohne ausgeblendete Ebenen**. Der Dialog merkt sich Format und den Schalter **Hintergrundmuster** (Standard: an). Nach dem Erzeugen öffnet „Teilen / Sichern“ das Teilen-Menü (`navigator.share` mit Datei, sonst Download) – ein eigener Knopf, weil iPadOS das Teilen-Menü nur direkt nach einem Antippen erlaubt. Dateiname = Titel. Die Bibliotheken werden erst beim Export geladen.

**Gruppen:** Die Elemente jeder sichtbaren Ebene werden in Stapelfolge zusammengefasst. Aufeinanderfolgende Zeichnungen werden **ein transparentes PNG**, auf ihren Umriss zugeschnitten, mit bis zu 3 Pixeln pro Slide-Einheit (höchstens 14 Mio. Pixel pro Bild, Canvas-Grenze des iPad). Jede Ebene ergibt eigene Bilder.

| | PDF ([jsPDF](https://github.com/parallax/jsPDF), MIT) | PowerPoint ([PptxGenJS](https://github.com/gitbrent/PptxGenJS), MIT) |
| --- | --- | --- |
| Seite / Folie | 960 × 540 pt (1 Einheit = 0,5 pt) | 13,333 × 7,5 Zoll (16:9) |
| Striche, Formen | PNG-Gruppen | PNG-Gruppen |
| Textbox | im PNG wie in der App gezeichnet; zusätzlich **unsichtbarer Text** (Helvetica, Zeile für Zeile auf die Breite gestreckt, mitgedreht) → auswähl- und durchsuchbar | echtes Textfeld: Schrift „Helvetica Neue“, Größe = fontSize × 0,5 pt, Zeilenabstand 1,25, Farbe, fett, kursiv, Ausrichtung, Drehung, Rand 0, Höhe mit 25 % Reserve |
| Bild | Original eingebettet (JPEG/PNG, gleiche Bilder nur einmal); gedrehte Bilder in der PNG-Gruppe | Original als Bild, gedreht (PowerPoint dreht um die Mitte – die Lage wird umgerechnet) |
| Hintergrundmuster | Vektorlinien bzw. -punkte | Folienhintergrund als PNG (3840 × 2160) |

Unsichtbarer PDF-Text nutzt die Standardschrift Helvetica (WinAnsi): Umlaute und ß gehen, Zeichen außerhalb davon (z. B. Emoji) sind im unsichtbaren Text nicht auswählbar; die sichtbare Darstellung ist davon nicht betroffen.

## Leistung

- Zeichenfläche mit zwei Ebenen: Basis (fertige Elemente) und Vorschau (laufender Strich).
- Neuer Strich: wird nur obendrauf auf die Basis gezeichnet, wenn darüber keine Ebene Inhalt hat.
- Zoomen/Verschieben: Die Basis wird als Zwischenbild skaliert und erst nach der Geste scharf neu gezeichnet.
- Gemessen am PC (Chrome, iPad-Auflösung 2732 × 2048), Slide mit 200 gemischten Strichen: neu zeichnen ca. 30–70 ms (Bleistift ist am teuersten), eine geänderte Slide speichern ca. 25 ms, Präsentation mit 20 × 200 Strichen laden ca. 200 ms.
- Testdaten: Einstellungen → „Testpräsentation 20 × 200 Striche anlegen“.

## KI-Funktionen

Vier Funktionen über Claude (Anthropic Messages API) mit dem eigenen API-Schlüssel. Code: `src/ai/` – eine Datei je Funktion, Systemprompts als eigene Dateien unter `src/ai/prompts/`.

### Einstellungen

- **API-Schlüssel** (verdeckt angezeigt, „Zeigen“ zum Prüfen) und **Modell-ID** (Standard `claude-sonnet-5-5`, frei änderbar). Beides nur lokal: IndexedDB, Tabelle `meta` (`aiApiKey`, `aiModel`). **Nicht** im Backup, nicht im Code oder Repository.
- **Verbindung testen**: fragt das Modell bei Anthropic ab (`GET /v1/models/{id}`, kostet keine Tokens) und meldet Erfolg mit Modellname oder einen verständlichen Fehler.
- **Mit Finger zeichnen** (Standard aus, `localStorage`): ein einzelner Finger zeichnet wie der Stift. Kommt ein zweiter Finger dazu, wird der Strich verworfen und es wird gezoomt (bzw. Rückgängig per Zwei-Finger-Tippen). Ein Finger auf einer Auswahl verschiebt sie weiterhin.
- Zustimmung: `meta.aiConsent` = Liste der Funktionen, für die „Zulassen“ gewählt wurde.

### Ablauf (alle Funktionen)

1. Ohne Schlüssel: Hinweis auf die Einstellungen.
2. Beim ersten Aufruf je Funktion: Hinweis, welche Daten an Anthropic gehen – „Zulassen“ / „Abbrechen“.
3. Ladeanzeige mit **Abbrechen** (bricht die Anfrage ab).
4. Antwort wird gegen das JSON-Schema geprüft. Ungültig → Fehlermeldung, nichts ändert sich.
5. **Vorschau** – erst **Übernehmen** ändert die Präsentation, als **ein** Rückgängig-Schritt.
6. Kurz eingeblendet: verbrauchte Tokens (Eingabe / Ausgabe).

Fehlermeldungen: kein Schlüssel, offline / keine Verbindung, Schlüssel ungültig (401), keine Berechtigung (403), Modell nicht gefunden (404), Limit erreicht (429), Guthaben aufgebraucht, überlastet (529), Serverfehler, Zeitüberschreitung (3 min), ungültige Antwort, Anfrage abgelehnt.

### Anfrage

- Offizielles SDK `@anthropic-ai/sdk` (Apache 2.0), direkt aus dem Browser (`dangerouslyAllowBrowser` setzt `anthropic-dangerous-direct-browser-access: true`). Das SDK wird erst beim ersten KI-Aufruf geladen. Bis zu 2 automatische Wiederholungen bei 429/5xx.
- Ein Werkzeug je Funktion mit festem Schema, `strict: true`, `tool_choice: auto` (neue Modelle lehnen erzwungene Werkzeugwahl ab; der Prompt verlangt den Werkzeugaufruf). `max_tokens` 16 000.
- Bei Modellen mit serverseitigem Ausweichmodell (Sonnet 5.5, Opus 5/5.5, Fable 5.1/5.2) ist `fallbacks: "default"` eingeschaltet (Beta `server-side-fallback-2026-07-01`): Lehnt das Modell aus Sicherheitsgründen ab, antwortet ein anderes. Lehnen alle ab → Meldung „abgelehnt“.
- Bilder: PNG, base64.

### Gliederung erzeugen

Auslöser: Bibliothek „Gliederung mit KI“ oder Editor → KI-Menü. Formular: Thema, Stichworte (optional), Zielgruppe (optional), Anzahl Slides 3–20 (Zielgruppe und Anzahl werden gemerkt).

```json
{ "titel": "Der Wasserkreislauf", "slides": [ { "titel": "Verdunstung" } ] }
```

Schema: `slides` 1–40 Einträge, Titel höchstens 200 Zeichen. Vorschau: Titel bearbeiten oder entfernen; im Editor wählbar **An diese Präsentation anhängen** (am Ende; besteht sie nur aus einer leeren Slide, wird diese ersetzt) oder **Neue Präsentation**. Jede neue Slide: Titel-Textbox auf der obersten bearbeitbaren Ebene („Zeichnung“), x 120, y 80, Breite 1680, Größe 72, fett, `#1d1d1f`, links; Rest leer, Hintergrund wie die aktuelle Slide.

### Text aus Handschrift

Auslöser: Lasso-Auswahl → „In Text umwandeln“. Gesendet: nur ein Bild der ausgewählten Striche und Formen (weißer Grund, 24 Einheiten Rand, lange Kante höchstens 1200 px).

```json
{ "text": "Erste Zeile\nZweite Zeile" }
```

Ergebnis: Textbox an der linken oberen Ecke der Striche. Schriftgröße aus der Schreibhöhe: Höhe ÷ (Zeilen × 1,25 − 0,25), auf 16–240 begrenzt. Breite = Breite der Striche, mindestens so breit wie die längste Zeile. Farbe = häufigste Strichfarbe. Ersetzt alle gezeichneten Elemente der Auswahl (Textboxen und Bilder in der Auswahl bleiben). Der Text ist in der Vorschau noch korrigierbar. Leerer Text → Meldung „keine Schrift erkannt“.

### Ideen für diese Slide (Gestaltungsideen)

Auslöser: Editor → KI-Menü „Ideen für diese Slide“. Gesendet: Bild der Slide (1280 px breit), Texte der sichtbaren Textboxen, Titel der Präsentation, Slide-Nummer.

```json
{ "vorschlaege": [ {
  "name": "Klare Dreiteilung",
  "layout": "Titel oben, darunter drei Spalten …",
  "zeichenideen": ["Sonne", "Wolke"],
  "rahmen": [ { "beschriftung": "Titel", "x": 80, "y": 60, "breite": 1760, "hoehe": 160 } ]
} ] }
```

Genau 3 Vorschläge; je 1–8 Zeichenideen und 1–8 Rahmen (Slide-Einheiten). Die Vorschau zeigt jeden Vorschlag mit Miniatur der Rahmen. Der gewählte erscheint als **Hilfsrahmen**: gestrichelte, violette Rechtecke mit Beschriftung, auf die Slide begrenzt.

**Hilfsrahmen gehören nicht zur Slide:** Sie stehen nicht im Datenmodell, nicht im Verlauf (kein Rückgängig-Schritt), nicht im Backup, nicht im Präsentieren und nicht im Export. Sie gelten für die Slide, für die sie erzeugt wurden, bis zum Schließen der Präsentation. KI-Menü: **Hilfsrahmen ausblenden / einblenden**, **Hilfsrahmen entfernen**.

### Skizze verbessern

Auslöser: Lasso-Auswahl → „Mit KI verbessern“. Gesendet: Bild der Auswahl (wie oben) und vereinfachte Strichdaten als Text: je Element Nummer, Art (Strich bzw. Formart), Farbe, Stärke, Punkte gerundet auf ganze Einheiten und ausgedünnt (Ramer-Douglas-Peucker, Toleranz 30 % der Stärke, mindestens 1,5; höchstens 120 Punkte); Formen über ihren Umriss.

```json
{ "elemente": [ { "art": "rechteck", "quelle": 1, "punkte": [ { "x": 300, "y": 200 }, … ] } ] }
```

| `art` | Punkte | wird zu |
| --- | --- | --- |
| `strich` | Verlauf (≥ 2) | Strich: Catmull-Rom-geglättet, Punktabstand ≈ 4, Druck 0,5 |
| `linie`, `pfeil` | Anfang, Ende | Form `line` / `arrow` |
| `bogenpfeil` | Anfang, Kontrollpunkt 1, 2, Ende | Form `curvedArrow` |
| `rechteck` | 4 Ecken | Form `rect` |
| `dreieck` | 3 Ecken | Form `triangle` |
| `ellipse` | Mittelpunkt, Ende 1. Halbachse, Ende 2. Halbachse | Form `ellipse` (Drehung aus der 1. Halbachse) |

`quelle` (1-basiert) bestimmt Werkzeug, Farbe, Stärke und Deckkraft. Falsche Punktzahl → ungültige Antwort. Vorschau: vorher / nachher im gleichen Ausschnitt. Übernehmen ersetzt die gezeichneten Elemente der Auswahl an der Stelle des untersten; die neuen Elemente sind danach ausgewählt und normal bearbeitbar.
