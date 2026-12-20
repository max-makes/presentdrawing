import type { Pt, Shape, SlideElement } from '../model/types'
import { hits } from './erase'
import { applyAffine, bezierPoint, boundsOf, boxContains, boxPoint, boxSize, elementBounds, elementPoints, type Affine } from './shapeGeometry'

/**
 * Auswahl (Lasso und Griffe). Der Auswahlrahmen ist ein evtl. gedrehtes Rechteck in Slide-Einheiten.
 */
export interface Frame {
  cx: number
  cy: number
  w: number
  h: number
  /** Drehung in Radiant */
  angle: number
}

/** Rahmen um alle Elemente: achsenparallel – bei einer einzelnen Textbox bzw. einem Bild mitgedreht */
export function frameOf(elements: SlideElement[]): Frame {
  const one = elements.length === 1 ? elements[0] : null
  if (one && (one.type === 'text' || one.type === 'image')) {
    const { w, h } = boxSize(one)
    const c = boxPoint(one, w / 2, h / 2)
    return { cx: c.x, cy: c.y, w, h, angle: one.rotation }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const el of elements) {
    const b = elementBounds(el)
    minX = Math.min(minX, b.minX)
    minY = Math.min(minY, b.minY)
    maxX = Math.max(maxX, b.maxX)
    maxY = Math.max(maxY, b.maxY)
  }
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY, angle: 0 }
}

/** Punkt im Rahmen-Koordinatensystem (Ursprung = Mitte) → Slide */
export function frameToSlide(f: Frame, u: number, v: number): Pt {
  const c = Math.cos(f.angle)
  const s = Math.sin(f.angle)
  return { x: f.cx + u * c - v * s, y: f.cy + u * s + v * c }
}

export function slideToFrame(f: Frame, p: Pt): Pt {
  const c = Math.cos(f.angle)
  const s = Math.sin(f.angle)
  const dx = p.x - f.cx
  const dy = p.y - f.cy
  return { x: dx * c + dy * s, y: -dx * s + dy * c }
}

/** Ecken: oben links, oben rechts, unten rechts, unten links */
export function frameCorners(f: Frame): Pt[] {
  const w = f.w / 2
  const h = f.h / 2
  return [frameToSlide(f, -w, -h), frameToSlide(f, w, -h), frameToSlide(f, w, h), frameToSlide(f, -w, h)]
}

export function transformFrame(f: Frame, m: Affine): Frame {
  const c = applyAffine(m, { x: f.cx, y: f.cy })
  const s = Math.hypot(m.a, m.b)
  return { cx: c.x, cy: c.y, w: f.w * s, h: f.h * s, angle: f.angle + Math.atan2(m.b, m.a) }
}

export function pointInPolygon(p: Pt, poly: Pt[]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Elemente, die zu mindestens der Hälfte innerhalb der Lasso-Linie liegen */
export function lassoSelect(elements: SlideElement[], poly: Pt[]): string[] {
  if (poly.length < 3) return []
  const box = boundsOf(poly)
  const ids: string[] = []
  for (const el of elements) {
    const b = elementBounds(el)
    if (b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY) continue
    const pts = elementPoints(el)
    const step = Math.max(1, Math.floor(pts.length / 60))
    let inside = 0
    let total = 0
    for (let i = 0; i < pts.length; i += step) {
      total++
      if (pointInPolygon(pts[i], poly)) inside++
    }
    if (total && inside / total >= 0.5) ids.push(el.id)
  }
  return ids
}

/** Oberstes Element unter dem Punkt (Antippen mit dem Lasso) */
export function hitElement(elements: SlideElement[], p: Pt, radius: number): SlideElement | null {
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i]
    if (el.type === 'text' || el.type === 'image' ? boxContains(el, p, radius) : hits(el, p, p, radius)) return el
  }
  return null
}

// ---------- Griffe einer einzelnen Form ----------

export function shapeHandles(shape: Shape): Pt[] {
  const g = shape.geometry
  switch (g.kind) {
    case 'line':
    case 'arrow':
      return [g.a, g.b]
    case 'curvedArrow':
      // Enden und zwei Griffe auf der Kurve (bei 1/3 und 2/3), mit denen man die Biegung zieht
      return [g.a, bezierPoint(g, 1 / 3), bezierPoint(g, 2 / 3), g.b]
    case 'rect':
    case 'triangle':
      return g.points
    case 'ellipse': {
      const f: Frame = { cx: g.cx, cy: g.cy, w: 0, h: 0, angle: g.rotation }
      return [frameToSlide(f, g.rx, 0), frameToSlide(f, 0, g.ry), frameToSlide(f, -g.rx, 0), frameToSlide(f, 0, -g.ry)]
    }
  }
}

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y })
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y
const unit = (a: Pt): Pt => {
  const l = Math.hypot(a.x, a.y) || 1
  return { x: a.x / l, y: a.y / l }
}

/** Ähnlichkeitsabbildung, die a0 → a1 und b0 → b1 abbildet (Verschieben, Drehen, Skalieren) */
function twoPointSimilarity(a0: Pt, b0: Pt, a1: Pt, b1: Pt) {
  const d0 = sub(b0, a0)
  const d1 = sub(b1, a1)
  const l2 = dot(d0, d0) || 1
  // komplexe Division d1 / d0
  const kr = (d1.x * d0.x + d1.y * d0.y) / l2
  const ki = (d1.y * d0.x - d1.x * d0.y) / l2
  return (q: Pt): Pt => {
    const v = sub(q, a0)
    return { x: a1.x + kr * v.x - ki * v.y, y: a1.y + ki * v.x + kr * v.y }
  }
}

/** Griff index der Form an die Stelle p ziehen. Rechtecke bleiben rechtwinklig, Ellipsen symmetrisch. */
export function dragShapeHandle(shape: Shape, index: number, p: Pt): Shape {
  const g = shape.geometry
  switch (g.kind) {
    case 'line':
    case 'arrow':
      return { ...shape, geometry: index === 0 ? { ...g, a: p } : { ...g, b: p } }
    case 'curvedArrow': {
      if (index === 0 || index === 3) {
        // Ende verschieben: Kurve dreht und streckt sich mit, das andere Ende bleibt fest
        const a = index === 0 ? p : g.a
        const b = index === 3 ? p : g.b
        const map = twoPointSimilarity(g.a, g.b, a, b)
        return { ...shape, geometry: { ...g, a, b, c1: map(g.c1), c2: map(g.c2) } }
      }
      // Griff auf der Kurve: Kontrollpunkte so wählen, dass die Kurve durch beide Griffe läuft
      const q1 = index === 1 ? p : bezierPoint(g, 1 / 3)
      const q2 = index === 2 ? p : bezierPoint(g, 2 / 3)
      const r1 = { x: 27 * q1.x - 8 * g.a.x - g.b.x, y: 27 * q1.y - 8 * g.a.y - g.b.y }
      const r2 = { x: 27 * q2.x - g.a.x - 8 * g.b.x, y: 27 * q2.y - g.a.y - 8 * g.b.y }
      const c1 = { x: (2 * r1.x - r2.x) / 18, y: (2 * r1.y - r2.y) / 18 }
      const c2 = { x: (2 * r2.x - r1.x) / 18, y: (2 * r2.y - r1.y) / 18 }
      return { ...shape, geometry: { ...g, c1, c2 } }
    }
    case 'triangle':
      return { ...shape, geometry: { ...g, points: g.points.map((q, i) => (i === index ? p : q)) } }
    case 'rect': {
      const pts = g.points
      const j = (index + 2) % 4
      const anchor = pts[j]
      const u = unit(sub(pts[1], pts[0]))
      const v = unit(sub(pts[3], pts[0]))
      const d = sub(p, anchor)
      const du = dot(d, u)
      const dv = dot(d, v)
      const alongU = { x: anchor.x + du * u.x, y: anchor.y + du * u.y }
      const alongV = { x: anchor.x + dv * v.x, y: anchor.y + dv * v.y }
      const next = [...pts]
      next[index] = { x: anchor.x + du * u.x + dv * v.x, y: anchor.y + du * u.y + dv * v.y }
      // Welche Nachbarecke liegt entlang u, welche entlang v?
      const n1 = (j + 1) % 4
      const n3 = (j + 3) % 4
      const w = sub(pts[n1], anchor)
      if (Math.abs(dot(w, u)) >= Math.abs(dot(w, v))) {
        next[n1] = alongU
        next[n3] = alongV
      } else {
        next[n1] = alongV
        next[n3] = alongU
      }
      return { ...shape, geometry: { ...g, points: next } }
    }
    case 'ellipse': {
      const local = slideToFrame({ cx: g.cx, cy: g.cy, w: 0, h: 0, angle: g.rotation }, p)
      const r = Math.max(4, Math.abs(index % 2 === 0 ? local.x : local.y))
      return { ...shape, geometry: index % 2 === 0 ? { ...g, rx: r } : { ...g, ry: r } }
    }
  }
}
