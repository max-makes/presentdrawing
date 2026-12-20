/**
 * Datenmodell – siehe docs/datenmodell.md.
 * Alle Koordinaten sind logische Slide-Einheiten (1920 × 1080), unabhängig von Bildschirm und Zoom.
 */

export const SLIDE_WIDTH = 1920
export const SLIDE_HEIGHT = 1080

/** Wird bei inkompatiblen Änderungen am Modell erhöht (Migration beim Laden). */
export const SCHEMA_VERSION = 1

/** Ein Stiftpunkt mit Rohdaten des Apple Pencil. */
export interface StrokePoint {
  /** x in Slide-Einheiten */
  x: number
  /** y in Slide-Einheiten */
  y: number
  /** Druck 0…1 (PointerEvent.pressure) */
  p: number
  /** Neigung in Grad −90…90 (PointerEvent.tiltX) */
  tx: number
  /** Neigung in Grad −90…90 (PointerEvent.tiltY) */
  ty: number
  /** Zeit in ms seit Beginn des Strichs */
  t: number
}

export type StrokeTool = 'pen' | 'marker' | 'pencil'

export interface Stroke {
  id: string
  type: 'stroke'
  tool: StrokeTool
  /** Farbe als #rrggbb */
  color: string
  /** Grundbreite in Slide-Einheiten */
  width: number
  /** Deckkraft 0…1 */
  opacity: number
  points: StrokePoint[]
}

/** Punkt in Slide-Einheiten */
export interface Pt {
  x: number
  y: number
}

export type ShapeKind = 'line' | 'arrow' | 'curvedArrow' | 'rect' | 'ellipse' | 'triangle'

/**
 * Geometrie einer Form in Slide-Einheiten.
 * - line/arrow: Anfangs- und Endpunkt (Pfeilspitze bei b)
 * - curvedArrow: kubische Bézier-Kurve a → b mit Kontrollpunkten c1, c2 (Pfeilspitze bei b);
 *   ein Bogen oder eine S-Kurve
 * - rect: 4 Ecken in Umlaufreihenfolge (darf gedreht sein)
 * - triangle: 3 Ecken
 * - ellipse: Mittelpunkt, Halbachsen, Drehung in Radiant
 */
export type ShapeGeometry =
  | { kind: 'line' | 'arrow'; a: Pt; b: Pt }
  | { kind: 'curvedArrow'; a: Pt; c1: Pt; c2: Pt; b: Pt }
  | { kind: 'rect' | 'triangle'; points: Pt[] }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rotation: number }

export interface Shape {
  id: string
  type: 'shape'
  /** Werkzeug, mit dem die Form gezeichnet wurde – bestimmt die Darstellung (Stift, Marker, Bleistift) */
  tool: StrokeTool
  color: string
  /** Linienbreite in Slide-Einheiten */
  width: number
  opacity: number
  geometry: ShapeGeometry
}

/** Alle Elementarten einer Ebene. Textboxen und Bilder folgen in M6. */
export type SlideElement = Stroke | Shape

export interface Layer {
  id: string
  name: string
  visible: boolean
  locked: boolean
  /** Zeichenreihenfolge: erstes Element liegt unten */
  elements: SlideElement[]
}

export type Background = 'white' | 'grid' | 'dots' | 'lines'

export interface Slide {
  id: string
  background: Background
  /** Erste Ebene liegt unten */
  layers: Layer[]
}

export interface Presentation {
  id: string
  title: string
  /** Zeitpunkte in ms seit 1970 (Date.now()) */
  createdAt: number
  updatedAt: number
  schemaVersion: number
  /** Reihenfolge der Slides = Reihenfolge im Array */
  slides: Slide[]
}

export function newId(): string {
  return crypto.randomUUID()
}
