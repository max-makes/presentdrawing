/**
 * Hilfsrahmen aus „Ideen für diese Slide“: gestrichelte Rechtecke mit Beschriftung.
 * Sie gehören nicht zur Slide (kein Teil des Datenmodells, nicht im Export, nicht im Präsentieren)
 * und gelten nur für die Slide, für die sie erzeugt wurden.
 */
export interface Guide {
  /** Slide-Einheiten (1920 × 1080) */
  x: number
  y: number
  width: number
  height: number
  label: string
}

export interface SlideGuides {
  slideId: string
  /** Name des gewählten Vorschlags */
  name: string
  guides: Guide[]
}
