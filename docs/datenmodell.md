# Datenmodell

Stand: Meilenstein 2. Dieses Dokument wird in die native App (Phase 2) übernommen und mit jedem Meilenstein aktualisiert.
Quelle im Code: [`src/model/types.ts`](../src/model/types.ts).

## Koordinatensystem

- Jede Slide hat ein festes logisches Koordinatensystem von **1920 × 1080 Einheiten** (16:9).
- Ursprung oben links, x nach rechts, y nach unten.
- Alle Positionen und Breiten werden in diesen Einheiten gespeichert – unabhängig von Bildschirmgröße, Pixeldichte und Zoom.
- Abbildung auf den Bildschirm: `bildschirm = slide × scale + offset` (CSS-Pixel). Zoom und Verschiebung sind reiner Ansichtszustand und werden nicht gespeichert.

## Strich (`Stroke`)

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `id` | string (UUID) | eindeutige Kennung |
| `type` | `"stroke"` | Elementart |
| `tool` | `"pen"` \| `"marker"` \| `"pencil"` | Werkzeug, bestimmt die Darstellung (ab M2 nur `pen`) |
| `color` | string `#rrggbb` | Farbe |
| `width` | number | Grundbreite in Slide-Einheiten (Voreinstellungen: 4, 8, 16) |
| `opacity` | number 0…1 | Deckkraft |
| `points` | `StrokePoint[]` | Original-Stiftpunkte (Rohdaten) |

### Stiftpunkt (`StrokePoint`)

Es werden die **Rohdaten** gespeichert, nicht das gerenderte Bild. So bleiben Striche bearbeitbar und können später von der KI verarbeitet werden. Alle Zwischenpunkte (`getCoalescedEvents()`) werden übernommen.

| Feld | Typ | Bedeutung |
| --- | --- | --- |
| `x`, `y` | number | Position in Slide-Einheiten, auf 0,01 gerundet |
| `p` | number 0…1 | Druck (`PointerEvent.pressure`), auf 0,001 gerundet. Maus: 0,5 |
| `tx`, `ty` | number −90…90 | Neigung in Grad (`tiltX`, `tiltY`) |
| `t` | number | Zeit in ms seit Beginn des Strichs |

Der Punkt des `pointerup`-Ereignisses wird nicht gespeichert, da er Druck 0 meldet.

### Darstellung Stift (`pen`)

Gerendert wird mit [perfect-freehand](https://github.com/steveruizok/perfect-freehand). Die Rohdaten werden **nur für die Darstellung** aufbereitet (`prepareInput` in `src/canvas/strokeRender.ts`), gespeichert bleiben die Originalpunkte:

1. **Druckkurve:** `p' = 0,1 + 0,9 · clamp(p, 0, 1)^1,2`
2. **Druck glätten:** gleitendes Mittel, neuer Wert mit Gewicht 0,2
3. **Punkte zusammenfassen:** Punkte näher als `max(0,75; 0,15 · width)` am vorigen werden verworfen (nur ihr Druck fließt ein)
4. **Position glätten:** zwei Durchläufe eines 1-2-1-Filters, Anfangs- und Endpunkt bleiben fest

Grund: Der Pencil liefert bis zu 240 Punkte/s, auf ganze Bildschirmpixel gerundet und mit leicht schwankendem Druck. Ohne Aufbereitung entstehen bei langsamen, leichten Strichen ausgefranste Ränder und Kerben (sich selbst kreuzender Umriss).

Optionen für perfect-freehand:

| Option | Wert |
| --- | --- |
| `size` | `width` |
| `thinning` | 0,65 |
| `smoothing` | 0,6 |
| `streamline` | 0,45 |
| `simulatePressure` | false (echter Pencil-Druck) |
| Kappen | rund an Anfang und Ende |

Testseite mit nachgestellten Pencil-Daten: `npm run dev`, dann `/dev/stroke-test.html` öffnen.

## Rückgängig / Wiederholen

- Jede Änderung ist ein umkehrbarer Befehl (`apply` / `revert`).
- Verlauf: bis zu 100 Schritte (Anforderung: mindestens 50). Ein neuer Befehl leert den Wiederholen-Stapel.
- Bedienung: Knöpfe, Tipp mit zwei Fingern (rückgängig), Tipp mit drei Fingern (wiederholen), am Computer Strg+Z / Strg+Umschalt+Z / Strg+Y.
- Der Verlauf wird nicht gespeichert.

## Noch nicht umgesetzt

Präsentation, Slide, Ebene, Form, Textbox und Bild (siehe [Anforderungen](anforderungen.md#datenmodell-und-speicherung)) folgen ab Meilenstein 3–6. Gespeichert wird ab Meilenstein 4 (IndexedDB); bis dahin gehen Striche beim Neuladen verloren.
