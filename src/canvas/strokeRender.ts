import { getStroke, type StrokeOptions } from 'perfect-freehand'
import type { Stroke, StrokePoint } from '../model/types'

/** Stift: deckend, Breite stark druckabhängig, runde Spitze. */
const PEN_OPTIONS: StrokeOptions = {
  thinning: 0.75,
  smoothing: 0.5,
  streamline: 0.3,
  simulatePressure: false,
  start: { cap: true },
  end: { cap: true },
}

/** Druckkurve: Pencil liefert bei leichtem Aufsetzen schon ~0,2–0,3; etwas spreizen. */
function curve(p: number) {
  return Math.min(1, Math.max(0.02, p)) ** 1.3
}

export function strokeOutline(stroke: Pick<Stroke, 'width'>, points: StrokePoint[], last: boolean) {
  return getStroke(
    points.map((pt) => [pt.x, pt.y, curve(pt.p)]),
    { ...PEN_OPTIONS, size: stroke.width, last },
  )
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
