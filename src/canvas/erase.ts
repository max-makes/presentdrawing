import { isDrawn, newId, type Pt, type SlideElement, type StrokePoint } from '../model/types'
import { elementPoints } from './shapeGeometry'

/**
 * Radierer. Formen werden in beiden Modi als Ganzes gelöscht (sie lassen sich nicht teilen).
 * Beide Modi arbeiten auf einer Arbeitskopie der Strichliste, die während der Geste
 * fortlaufend aktualisiert wird. Am Ende wird sie als ein einziger Rückgängig-Schritt übernommen.
 */

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const boxes = new WeakMap<SlideElement, Box>()
const outlines = new WeakMap<SlideElement, Pt[]>()

function pointsOf(el: SlideElement): Pt[] {
  if (el.type === 'stroke') return el.points
  let pts = outlines.get(el)
  if (!pts) {
    pts = elementPoints(el)
    outlines.set(el, pts)
  }
  return pts
}

function boxOf(stroke: SlideElement): Box {
  let b = boxes.get(stroke)
  if (!b) {
    b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (const p of pointsOf(stroke)) {
      if (p.x < b.minX) b.minX = p.x
      if (p.y < b.minY) b.minY = p.y
      if (p.x > b.maxX) b.maxX = p.x
      if (p.y > b.maxY) b.maxY = p.y
    }
    boxes.set(stroke, b)
  }
  return b
}

/** Abstand Punkt p zur Strecke a–b */
function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Kürzester Abstand zweier Strecken (für schnelle Bewegungen mit weit auseinanderliegenden Punkten) */
function segmentDistance(
  a: Pt, b: Pt,
  c: { x: number; y: number }, d: { x: number; y: number },
) {
  return Math.min(
    distToSegment(a.x, a.y, c.x, c.y, d.x, d.y),
    distToSegment(b.x, b.y, c.x, c.y, d.x, d.y),
    distToSegment(c.x, c.y, a.x, a.y, b.x, b.y),
    distToSegment(d.x, d.y, a.x, a.y, b.x, b.y),
  ) * (segmentsIntersect(a, b, c, d) ? 0 : 1)
}

function segmentsIntersect(
  a: { x: number; y: number }, b: { x: number; y: number },
  c: { x: number; y: number }, d: { x: number; y: number },
) {
  const cross = (o: { x: number; y: number }, p: { x: number; y: number }, q: { x: number; y: number }) =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  return d1 * d2 < 0 && d3 * d4 < 0
}

function nearBox(stroke: SlideElement, from: { x: number; y: number }, to: { x: number; y: number }, reach: number) {
  const b = boxOf(stroke)
  return !(
    Math.max(from.x, to.x) < b.minX - reach ||
    Math.min(from.x, to.x) > b.maxX + reach ||
    Math.max(from.y, to.y) < b.minY - reach ||
    Math.min(from.y, to.y) > b.maxY + reach
  )
}

/**
 * Wird der Strich von der Radiererbewegung from→to mit Radius r getroffen?
 * Textboxen und Bilder radiert der Radierer nicht (sie werden über die Auswahl gelöscht).
 */
export function hits(stroke: SlideElement, from: Pt, to: Pt, r: number) {
  if (!isDrawn(stroke)) return false
  const reach = r + stroke.width / 2
  if (!nearBox(stroke, from, to, reach)) return false
  const pts = pointsOf(stroke)
  if (pts.length === 1) return distToSegment(pts[0].x, pts[0].y, from.x, from.y, to.x, to.y) <= reach
  for (let i = 1; i < pts.length; i++) {
    if (segmentDistance(pts[i - 1], pts[i], from, to) <= reach) return true
  }
  return false
}

/** Modus „ganzen Strich löschen“ */
export function eraseWholeStrokes(
  strokes: SlideElement[], from: { x: number; y: number }, to: { x: number; y: number }, radius: number,
): SlideElement[] {
  const next = strokes.filter((s) => !hits(s, from, to, radius))
  return next.length === strokes.length ? strokes : next
}

/** Punkte so verdichten, dass kein Abstand größer als maxGap ist (Werte linear interpoliert). */
function densify(points: StrokePoint[], maxGap: number): StrokePoint[] {
  const out: StrokePoint[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const n = Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / maxGap)
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1)
      out.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        p: a.p + (b.p - a.p) * t,
        tx: a.tx + (b.tx - a.tx) * t,
        ty: a.ty + (b.ty - a.ty) * t,
        t: a.t + (b.t - a.t) * t,
      })
    }
    out.push(b)
  }
  return out
}

/** Modus „Teile wegradieren“: Getroffene Punkte entfernen, der Strich wird dabei geteilt. */
export function erasePartial(
  strokes: SlideElement[], from: { x: number; y: number }, to: { x: number; y: number }, radius: number,
): SlideElement[] {
  let changed = false
  const next: SlideElement[] = []
  for (const stroke of strokes) {
    if (!hits(stroke, from, to, radius)) {
      next.push(stroke)
      continue
    }
    changed = true
    if (stroke.type !== 'stroke') continue // Form: ganz löschen
    // Sichtbarer Rand zählt mit, aber nicht die volle halbe Breite (sonst wirkt der Radierer zu groß)
    const reach = radius + stroke.width * 0.3
    const pts = densify(stroke.points, Math.max(0.5, radius / 3))
    let piece: StrokePoint[] = []
    const flush = () => {
      if (piece.length >= 2) next.push({ ...stroke, id: newId(), points: piece })
      piece = []
    }
    for (const p of pts) {
      if (distToSegment(p.x, p.y, from.x, from.y, to.x, to.y) <= reach) flush()
      else piece.push(p)
    }
    flush()
  }
  return changed ? next : strokes
}
