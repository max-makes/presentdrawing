import type { Pt, ShapeGeometry } from '../model/types'

/**
 * Formen-Erkennung ohne KI. Erkannt werden Linie, Pfeil, Rechteck, Ellipse/Kreis und Dreieck.
 * Eingabe: Stiftpunkte in Slide-Einheiten. Ergebnis: Geometrie oder null (nicht erkannt).
 * Schwellwerte sind in docs/datenmodell.md dokumentiert.
 */

const RESAMPLE_N = 96
/** Mindestlänge eines Strichs in Slide-Einheiten */
const MIN_LENGTH = 30

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

function pathLength(pts: Pt[]) {
  let l = 0
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i])
  return l
}

/** Gleichmäßig verteilte Punkte entlang des Pfads */
function resample(pts: Pt[], n: number): Pt[] {
  const total = pathLength(pts)
  if (total === 0) return [pts[0]]
  const step = total / (n - 1)
  const out: Pt[] = [{ ...pts[0] }]
  let acc = 0
  let prev = pts[0]
  for (let i = 1; i < pts.length; i++) {
    let cur = pts[i]
    let d = dist(prev, cur)
    while (acc + d >= step && d > 0) {
      const t = (step - acc) / d
      const q = { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t }
      out.push(q)
      prev = q
      d = dist(prev, cur)
      acc = 0
    }
    acc += d
    prev = cur
    cur = pts[i]
  }
  while (out.length < n) out.push({ ...pts[pts.length - 1] })
  return out.slice(0, n)
}

function distToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Ramer-Douglas-Peucker: Eckpunkte eines Polygonzugs */
function rdp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts
  let maxD = 0
  let idx = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToSegment(pts[i], pts[0], pts[pts.length - 1])
    if (d > maxD) {
      maxD = d
      idx = i
    }
  }
  if (maxD <= eps) return [pts[0], pts[pts.length - 1]]
  const left = rdp(pts.slice(0, idx + 1), eps)
  const right = rdp(pts.slice(idx), eps)
  return [...left.slice(0, -1), ...right]
}

function straightness(pts: Pt[]) {
  const a = pts[0]
  const b = pts[pts.length - 1]
  const chord = dist(a, b)
  let maxDev = 0
  for (const p of pts) maxDev = Math.max(maxDev, distToSegment(p, a, b))
  return { chord, ratio: chord / (pathLength(pts) || 1), maxDev }
}

/** Winkel nahe 0°/90°/180°/270° einrasten */
function snapAngle(angle: number, tolerance: number) {
  const quarter = Math.PI / 2
  const snapped = Math.round(angle / quarter) * quarter
  return Math.abs(angle - snapped) < tolerance ? snapped : angle
}

const DEG = Math.PI / 180

function recognizeLine(pts: Pt[]): ShapeGeometry | null {
  const { chord, ratio, maxDev } = straightness(pts)
  if (ratio < 0.92 || maxDev > Math.max(6, chord * 0.07)) return null
  const a = pts[0]
  const b = pts[pts.length - 1]
  const angle = snapAngle(Math.atan2(b.y - a.y, b.x - a.x), 4 * DEG)
  return { kind: 'line', a, b: { x: a.x + Math.cos(angle) * chord, y: a.y + Math.sin(angle) * chord } }
}

/** Pfeil in einem Zug: gerader Schaft, am Ende eine kurze Spitze, die zurückläuft. */
function recognizeArrow(pts: Pt[]): ShapeGeometry | null {
  const n = pts.length
  for (let k = n - 4; k >= Math.floor(n * 0.45); k--) {
    const shaft = pts.slice(0, k + 1)
    const s = straightness(shaft)
    if (s.ratio < 0.94 || s.maxDev > Math.max(6, s.chord * 0.06)) continue
    const tip = pts[k]
    const tail = pts.slice(k)
    const tailLen = pathLength(tail)
    if (tailLen < s.chord * 0.12 || tailLen > s.chord * 1.3) continue
    const ux = (tip.x - pts[0].x) / s.chord
    const uy = (tip.y - pts[0].y) / s.chord
    let maxR = 0
    let back = 0
    for (const p of tail) {
      maxR = Math.max(maxR, dist(p, tip))
      back += (p.x - tip.x) * ux + (p.y - tip.y) * uy
    }
    // Spitze bleibt nahe am Schaftende und läuft im Mittel zurück
    if (maxR > s.chord * 0.45 || back / tail.length > -s.chord * 0.02) continue
    return { kind: 'arrow', a: pts[0], b: tip }
  }
  return null
}

function quantile(values: number[], q: number) {
  const sorted = [...values].sort((x, y) => x - y)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]
}

function fitEllipse(pts: Pt[]) {
  const n = pts.length
  const cx = pts.reduce((s, p) => s + p.x, 0) / n
  const cy = pts.reduce((s, p) => s + p.y, 0) / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of pts) {
    sxx += (p.x - cx) ** 2
    syy += (p.y - cy) ** 2
    sxy += (p.x - cx) * (p.y - cy)
  }
  sxx /= n
  syy /= n
  sxy /= n
  const rotation = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  const us = pts.map((p) => (p.x - cx) * cos + (p.y - cy) * sin)
  const vs = pts.map((p) => -(p.x - cx) * sin + (p.y - cy) * cos)
  let rx = (quantile(us, 0.97) - quantile(us, 0.03)) / 2
  let ry = (quantile(vs, 0.97) - quantile(vs, 0.03)) / 2
  if (!rx || !ry) return null
  // Abweichung: normierter Radius jedes Punkts
  const rs = us.map((u, i) => Math.hypot(u / rx, vs[i] / ry))
  const med = quantile(rs, 0.5)
  rx *= med
  ry *= med
  const error = rs.reduce((s, r) => s + Math.abs(r / med - 1), 0) / n
  return { cx, cy, rx, ry, rotation, error }
}

/** Mittlerer Abstand der Punkte zum Polygon, relativ zur Diagonale */
function polygonError(pts: Pt[], poly: Pt[], diag: number) {
  let sum = 0
  for (const p of pts) {
    let best = Infinity
    for (let i = 0; i < poly.length; i++) best = Math.min(best, distToSegment(p, poly[i], poly[(i + 1) % poly.length]))
    sum += best
  }
  return sum / pts.length / diag
}

/** Ecken eines geschlossenen Zugs; gerade durchlaufene Punkte (auch der Startpunkt) entfallen. */
function corners(pts: Pt[], eps: number): Pt[] {
  let poly = rdp(pts, eps)
  if (poly.length > 1 && dist(poly[0], poly[poly.length - 1]) < eps * 2) poly = poly.slice(0, -1)
  let changed = true
  while (changed && poly.length > 3) {
    changed = false
    for (let i = 0; i < poly.length; i++) {
      const a = poly[(i - 1 + poly.length) % poly.length]
      const b = poly[i]
      const c = poly[(i + 1) % poly.length]
      const t1 = Math.atan2(b.y - a.y, b.x - a.x)
      const t2 = Math.atan2(c.y - b.y, c.x - b.x)
      let turn = Math.abs(t2 - t1)
      if (turn > Math.PI) turn = 2 * Math.PI - turn
      // fast gerade oder sehr kurze Kante → kein Eckpunkt
      if (turn < 28 * DEG || dist(a, b) < eps * 0.8) {
        poly.splice(i, 1)
        changed = true
        break
      }
    }
  }
  return poly
}

function rectFrom(pts: Pt[], poly: Pt[]): ShapeGeometry {
  // Ausrichtung nach der längsten Kante, nahe der Achsen einrasten
  let longest = 0
  let angle = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const l = dist(a, b)
    if (l > longest) {
      longest = l
      angle = Math.atan2(b.y - a.y, b.x - a.x)
    }
  }
  angle = snapAngle(angle, 8 * DEG)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const us = pts.map((p) => p.x * cos + p.y * sin)
  const vs = pts.map((p) => -p.x * sin + p.y * cos)
  const u0 = quantile(us, 0.04)
  const u1 = quantile(us, 0.96)
  const v0 = quantile(vs, 0.04)
  const v1 = quantile(vs, 0.96)
  const back = (u: number, v: number): Pt => ({ x: u * cos - v * sin, y: u * sin + v * cos })
  return { kind: 'rect', points: [back(u0, v0), back(u1, v0), back(u1, v1), back(u0, v1)] }
}

export function recognizeShape(raw: Pt[]): ShapeGeometry | null {
  if (raw.length < 3) return null
  const length = pathLength(raw)
  if (length < MIN_LENGTH) return null
  const pts = resample(raw, RESAMPLE_N)

  const line = recognizeLine(pts)
  if (line) return line

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  const size = Math.max(maxX - minX, maxY - minY)
  const diag = Math.hypot(maxX - minX, maxY - minY)
  const closed = dist(pts[0], pts[pts.length - 1]) < size * 0.3

  if (!closed) return recognizeArrow(pts)

  const poly = corners(pts, diag * 0.06)
  const polyErr = poly.length >= 3 ? polygonError(pts, poly, diag) : Infinity
  if (poly.length === 3 && polyErr < 0.05) return { kind: 'triangle', points: poly }
  if (poly.length === 4 && polyErr < 0.05) return rectFrom(pts, poly)

  const e = fitEllipse(pts)
  if (e && e.error < 0.14) {
    let { rx, ry, rotation } = e
    if (Math.min(rx, ry) / Math.max(rx, ry) > 0.85) {
      rx = ry = (rx + ry) / 2 // Kreis
      rotation = 0
    } else {
      rotation = snapAngle(rotation, 10 * DEG)
    }
    return { kind: 'ellipse', cx: e.cx, cy: e.cy, rx, ry, rotation }
  }
  return null
}
