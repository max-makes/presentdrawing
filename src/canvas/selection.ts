import type { Pt, Shape, SlideElement } from '../model/types'
import { hits } from './erase'
import { applyAffine, boundsOf, elementBounds, elementPoints, type Affine } from './shapeGeometry'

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

/** Achsenparalleler Rahmen um alle Elemente */
export function frameOf(elements: SlideElement[]): Frame {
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
    if (hits(elements[i], p, p, radius)) return elements[i]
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

/** Griff index der Form an die Stelle p ziehen. Rechtecke bleiben rechtwinklig, Ellipsen symmetrisch. */
export function dragShapeHandle(shape: Shape, index: number, p: Pt): Shape {
  const g = shape.geometry
  switch (g.kind) {
    case 'line':
    case 'arrow':
      return { ...shape, geometry: index === 0 ? { ...g, a: p } : { ...g, b: p } }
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
