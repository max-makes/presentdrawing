import { getStroke, type StrokeOptions } from 'perfect-freehand'
import type { Stroke, StrokePoint } from '../model/types'

/** Stift: deckend, Breite stark druckabhängig, runde Spitze. */
const PEN_OPTIONS: StrokeOptions = {
  thinning: 0.65,
  smoothing: 0.6,
  streamline: 0.45,
  simulatePressure: false,
  start: { cap: true },
  end: { cap: true },
}

/** Druckkurve: leichter Druck bleibt sichtbar dünn, starker Druck deutlich breiter. */
function curve(p: number) {
  return 0.1 + 0.9 * Math.min(1, Math.max(0, p)) ** 1.2
}

/** Gewicht des neuen Druckwerts im gleitenden Mittel (kleiner = ruhiger). */
const PRESSURE_SMOOTHING = 0.2
/** Glättungsdurchläufe für die Position (1-2-1-Filter). */
const POSITION_PASSES = 2

/**
 * Bereitet die Rohdaten für perfect-freehand auf. Die gespeicherten Punkte bleiben unverändert.
 *
 * Der Pencil liefert bis zu 240 Punkte pro Sekunde, Positionen auf ganze Bildschirmpixel gerundet
 * und leicht schwankenden Druck. Bei langsamer Bewegung entstehen so viele fast gleiche Punkte,
 * aus denen perfect-freehand einen ausgefransten, sich selbst kreuzenden Umriss erzeugt.
 *  1. Druck mit gleitendem Mittel beruhigen
 *  2. Punkte, die näher als ein Mindestabstand am vorigen liegen, zusammenfassen
 *  3. Positionen mit einem kleinen Filter glätten (Endpunkte bleiben fest)
 */
export function prepareInput(points: StrokePoint[], width: number): number[][] {
  if (points.length === 0) return []
  const minDist = Math.max(0.75, width * 0.15)
  let pressure = curve(points[0].p)
  const out: number[][] = [[points[0].x, points[0].y, pressure]]

  for (let i = 1; i < points.length; i++) {
    const pt = points[i]
    pressure += (curve(pt.p) - pressure) * PRESSURE_SMOOTHING
    const prev = out[out.length - 1]
    if (Math.hypot(pt.x - prev[0], pt.y - prev[1]) < minDist) {
      // zu nah: nur den Druck des letzten Punkts nachführen
      if (out.length > 1) prev[2] = pressure
      continue
    }
    out.push([pt.x, pt.y, pressure])
  }

  for (let pass = 0; pass < POSITION_PASSES && out.length > 2; pass++) {
    const src = out.map((p) => [p[0], p[1]])
    for (let i = 1; i < out.length - 1; i++) {
      out[i][0] = (src[i - 1][0] + 2 * src[i][0] + src[i + 1][0]) / 4
      out[i][1] = (src[i - 1][1] + 2 * src[i][1] + src[i + 1][1]) / 4
    }
  }
  return out
}

export function strokeOutline(stroke: Pick<Stroke, 'width'>, points: StrokePoint[], last: boolean) {
  return getStroke(prepareInput(points, stroke.width), { ...PEN_OPTIONS, size: stroke.width, last })
}

/** Umriss als geglätteter Pfad (quadratische Kurven durch die Mittelpunkte). */
export function outlineToPath(outline: number[][]): Path2D {
  const path = new Path2D()
  const n = outline.length
  if (n < 3) return path
  const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const start = mid(outline[0], outline[1])
  path.moveTo(start[0], start[1])
  for (let i = 1; i < n; i++) {
    const cur = outline[i]
    const next = outline[(i + 1) % n]
    const m = mid(cur, next)
    path.quadraticCurveTo(cur[0], cur[1], m[0], m[1])
  }
  path.closePath()
  return path
}

const cache = new WeakMap<Stroke, Path2D>()

/** Fertiger Strich → zwischengespeicherter Pfad (Striche sind unveränderlich). */
export function strokePath(stroke: Stroke): Path2D {
  let path = cache.get(stroke)
  if (!path) {
    path = outlineToPath(strokeOutline(stroke, stroke.points, true))
    cache.set(stroke, path)
  }
  return path
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  ctx.globalAlpha = stroke.opacity
  ctx.fillStyle = stroke.color
  ctx.fill(strokePath(stroke))
  ctx.globalAlpha = 1
}
