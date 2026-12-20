/**
 * Datenmodell – siehe docs/datenmodell.md.
 * Alle Koordinaten sind logische Slide-Einheiten (1920 × 1080), unabhängig von Bildschirm und Zoom.
 */

export const SLIDE_WIDTH = 1920
export const SLIDE_HEIGHT = 1080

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

export function newId(): string {
  return crypto.randomUUID()
}
