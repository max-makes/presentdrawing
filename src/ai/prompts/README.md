# Prompts der KI-Funktionen

Jede Datei ist der Systemprompt einer KI-Funktion (`src/ai/*.ts`). Claude antwortet immer über ein
Werkzeug mit festem JSON-Schema (Tool Use); das Schema steht in der jeweiligen `.ts`-Datei und ist in
`docs/datenmodell.md` beschrieben.

| Datei | Funktion | Werkzeug |
| --- | --- | --- |
| `gliederung.md` | Gliederung erzeugen (`outline.ts`) | `gliederung` |
| `handschrift.md` | Text aus Handschrift (`handwriting.ts`) | `handschrift` |
| `gestaltungsideen.md` | Ideen für diese Slide (`designIdeas.ts`) | `gestaltungsideen` |
| `skizze.md` | Skizze verbessern (`improveSketch.ts`) | `skizze` |
