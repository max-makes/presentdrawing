import type { ImageElement, Pt, Shape, ShapeGeometry, SlideElement, TextBox } from '../model/types'
import { textHeight } from '../render/textLayout'

/** Größe der Pfeilspitze abhängig von Linienbreite und Länge */
export function arrowHead(a: Pt, b: Pt, width: number): [Pt, Pt] {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const size = Math.min(len * 0.45, Math.max(24, width * 4))
  const ux = (b.x - a.x) / len
  const uy = (b.y - a.y) / len
  const spread = Math.PI / 7
  const rot = (ang: number): Pt => ({
    x: b.x - size * (ux * Math.cos(ang) - uy * Math.sin(ang)),
    y: b.y - size * (ux * Math.sin(ang) + uy * Math.cos(ang)),
  })
  return [rot(spread), rot(-spread)]
}

type CurveGeometry = Extract<ShapeGeometry, { kind: 'curvedArrow' }>

/** Punkt der kubischen Bézier-Kurve bei t (0…1) */
export function bezierPoint(g: { a: Pt; c1: Pt; c2: Pt; b: Pt }, t: number): Pt {
  const u = 1 - t
  const w0 = u * u * u
  const w1 = 3 * u * u * t
  const w2 = 3 * u * t * t
  const w3 = t * t * t
  return {
    x: w0 * g.a.x + w1 * g.c1.x + w2 * g.c2.x + w3 * g.b.x,
    y: w0 * g.a.y + w1 * g.c1.y + w2 * g.c2.y + w3 * g.b.y,
  }
}

/** Pfeilspitze am Ende der Kurve, ausgerichtet an deren letztem Stück */
export function curveArrowHead(g: CurveGeometry, width: number): [Pt, Pt] {
  const q = bezierPoint(g, 0.92)
  const dx = g.b.x - q.x
  const dy = g.b.y - q.y
  const dl = Math.hypot(dx, dy) || 1
  // Länge der Kurve grob über 16 Stücke
  let len = 0
  let prev = g.a
  for (let i = 1; i <= 16; i++) {
    const p = bezierPoint(g, i / 16)
    len += Math.hypot(p.x - prev.x, p.y - prev.y)
    prev = p
  }
  return arrowHead({ x: g.b.x - (dx / dl) * len, y: g.b.y - (dy / dl) * len }, g.b, width)
}

export function shapePath(shape: Shape): Path2D {
  const g = shape.geometry
  const path = new Path2D()
  switch (g.kind) {
    case 'line':
    case 'arrow': {
      path.moveTo(g.a.x, g.a.y)
      path.lineTo(g.b.x, g.b.y)
      if (g.kind === 'arrow') {
        const [l, r] = arrowHead(g.a, g.b, shape.width)
        path.moveTo(l.x, l.y)
        path.lineTo(g.b.x, g.b.y)
        path.lineTo(r.x, r.y)
      }
      break
    }
    case 'curvedArrow': {
      path.moveTo(g.a.x, g.a.y)
      path.bezierCurveTo(g.c1.x, g.c1.y, g.c2.x, g.c2.y, g.b.x, g.b.y)
      const [l, r] = curveArrowHead(g, shape.width)
      path.moveTo(l.x, l.y)
      path.lineTo(g.b.x, g.b.y)
      path.lineTo(r.x, r.y)
      break
    }
    case 'rect':
    case 'triangle':
      g.points.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)))
      path.closePath()
      break
    case 'ellipse':
      path.ellipse(g.cx, g.cy, Math.max(0.5, g.rx), Math.max(0.5, g.ry), g.rotation, 0, Math.PI * 2)
      break
  }
  return path
}

/** Punkte entlang des Umrisses (für Radierer, Lasso, Auswahl). */
export function shapeOutline(g: ShapeGeometry, width = 0): Pt[] {
  const sampleSeg = (a: Pt, b: Pt, out: Pt[]) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 12))
    for (let i = 0; i < n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n })
  }
  const out: Pt[] = []
  switch (g.kind) {
    case 'line':
    case 'arrow':
      sampleSeg(g.a, g.b, out)
      out.push(g.b)
      if (g.kind === 'arrow') {
        const [l, r] = arrowHead(g.a, g.b, width)
        sampleSeg(l, g.b, out)
        sampleSeg(g.b, r, out)
        out.push(r)
      }
      break
    case 'curvedArrow': {
      const n = 48
      for (let i = 0; i < n; i++) sampleSeg(bezierPoint(g, i / n), bezierPoint(g, (i + 1) / n), out)
      out.push(g.b)
      const [l, r] = curveArrowHead(g, width)
      sampleSeg(l, g.b, out)
      sampleSeg(g.b, r, out)
      out.push(r)
      break
    }
    case 'rect':
    case 'triangle':
      g.points.forEach((p, i) => sampleSeg(p, g.points[(i + 1) % g.points.length], out))
      out.push(g.points[0])
      break
    case 'ellipse': {
      const n = 64
      const c = Math.cos(g.rotation)
      const s = Math.sin(g.rotation)
      for (let i = 0; i <= n; i++) {
        const t = (i / n) * Math.PI * 2
        const ex = g.rx * Math.cos(t)
        const ey = g.ry * Math.sin(t)
        out.push({ x: g.cx + ex * c - ey * s, y: g.cy + ex * s + ey * c })
      }
      break
    }
  }
  return out
}

/** Punkte eines beliebigen Elements (Striche: Stiftpunkte, Formen: Umriss) */
/** Textbox oder Bild: Breite und Höhe des (ungedrehten) Rechtecks */
export function boxSize(el: TextBox | ImageElement) {
  return el.type === 'text' ? { w: el.width, h: textHeight(el) } : { w: el.width, h: el.height }
}

/** Punkt im Rechteck (u, v ab linker oberer Ecke) → Slide */
export function boxPoint(el: TextBox | ImageElement, u: number, v: number): Pt {
  const c = Math.cos(el.rotation)
  const s = Math.sin(el.rotation)
  return { x: el.x + u * c - v * s, y: el.y + u * s + v * c }
}

/** Ecken: oben links, oben rechts, unten rechts, unten links */
export function boxCorners(el: TextBox | ImageElement): Pt[] {
  const { w, h } = boxSize(el)
  return [boxPoint(el, 0, 0), boxPoint(el, w, 0), boxPoint(el, w, h), boxPoint(el, 0, h)]
}

/** Liegt p im (gedrehten) Rechteck, mit Rand pad? */
export function boxContains(el: TextBox | ImageElement, p: Pt, pad = 0) {
  const { w, h } = boxSize(el)
  const c = Math.cos(el.rotation)
  const s = Math.sin(el.rotation)
  const dx = p.x - el.x
  const dy = p.y - el.y
  const u = dx * c + dy * s
  const v = -dx * s + dy * c
  return u >= -pad && u <= w + pad && v >= -pad && v <= h + pad
}

const gridCache = new WeakMap<SlideElement, Pt[]>()

/** Punkte des Elements: Strichpunkte, Formumriss bzw. ein Punktraster über Textbox und Bild (für das Lasso) */
export function elementPoints(el: SlideElement): Pt[] {
  if (el.type === 'stroke') return el.points
  if (el.type === 'shape') return shapeOutline(el.geometry, el.width)
  let pts = gridCache.get(el)
  if (!pts) {
    const { w, h } = boxSize(el)
    pts = []
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) pts.push(boxPoint(el, (w * i) / 6, (h * j) / 6))
    gridCache.set(el, pts)
  }
  return pts
}

export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function boundsOf(points: Pt[], pad = 0): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of points) {
    if (p.x < b.minX) b.minX = p.x
    if (p.y < b.minY) b.minY = p.y
    if (p.x > b.maxX) b.maxX = p.x
    if (p.y > b.maxY) b.maxY = p.y
  }
  b.minX -= pad
  b.minY -= pad
  b.maxX += pad
  b.maxY += pad
  return b
}

export function elementBounds(el: SlideElement): Bounds {
  if (el.type === 'text' || el.type === 'image') return boundsOf(boxCorners(el))
  return boundsOf(elementPoints(el), el.width / 2)
}

// ---------- Affine Abbildungen ----------

/** x' = a·x + c·y + e,  y' = b·x + d·y + f  (wie DOMMatrix) */
export interface Affine {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

export const IDENTITY: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

export function applyAffine(m: Affine, p: Pt): Pt {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }
}

/** Verschieben um (dx, dy), dann proportional skalieren mit s und drehen um θ, jeweils um Zentrum (cx, cy). */
export function similarity(cx: number, cy: number, s: number, theta: number, dx: number, dy: number): Affine {
  const cos = Math.cos(theta) * s
  const sin = Math.sin(theta) * s
  // p' = R·S·(p − c) + c + d
  return { a: cos, b: sin, c: -sin, d: cos, e: cx + dx - cos * cx + sin * cy, f: cy + dy - sin * cx - cos * cy }
}

export function affineScale(m: Affine) {
  return Math.hypot(m.a, m.b)
}

export function affineRotation(m: Affine) {
  return Math.atan2(m.b, m.a)
}

/** Element mit einer Ähnlichkeitsabbildung (verschieben, proportional skalieren, drehen) verändern. */
export function transformElement(el: SlideElement, m: Affine): SlideElement {
  const s = affineScale(m)
  if (el.type === 'stroke') {
    return {
      ...el,
      width: el.width * s,
      points: el.points.map((p) => {
        const q = applyAffine(m, p)
        return { ...p, x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 }
      }),
    }
  }
  if (el.type === 'shape') return { ...el, width: el.width * s, geometry: transformGeometry(el.geometry, m) }
  // Textbox und Bild: Ecke abbilden, Größe skalieren, Drehung addieren
  const q = applyAffine(m, el)
  const rotation = normAngle(el.rotation + affineRotation(m))
  // Runden: reines Drehen oder Verschieben lässt die Schriftgröße genau gleich
  const r2 = (v: number) => Math.round(v * 100) / 100
  if (el.type === 'text') return { ...el, x: r2(q.x), y: r2(q.y), rotation, width: r2(el.width * s), fontSize: r2(el.fontSize * s) }
  return { ...el, x: r2(q.x), y: r2(q.y), rotation, width: r2(el.width * s), height: r2(el.height * s) }
}

/** Winkel auf −π…π bringen; fast gerade Winkel auf 0 runden */
function normAngle(a: number) {
  let r = Math.atan2(Math.sin(a), Math.cos(a))
  if (Math.abs(r) < 1e-9) r = 0
  return r
}

export function transformGeometry(g: ShapeGeometry, m: Affine): ShapeGeometry {
  const s = affineScale(m)
  switch (g.kind) {
    case 'line':
    case 'arrow':
      return { ...g, a: applyAffine(m, g.a), b: applyAffine(m, g.b) }
    case 'curvedArrow':
      return { ...g, a: applyAffine(m, g.a), c1: applyAffine(m, g.c1), c2: applyAffine(m, g.c2), b: applyAffine(m, g.b) }
    case 'rect':
    case 'triangle':
      return { ...g, points: g.points.map((p) => applyAffine(m, p)) }
    case 'ellipse': {
      const c = applyAffine(m, { x: g.cx, y: g.cy })
      return { ...g, cx: c.x, cy: c.y, rx: g.rx * s, ry: g.ry * s, rotation: g.rotation + affineRotation(m) }
    }
  }
}
