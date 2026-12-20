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

/**
 * Zitterpunkte entfernen (v. a. beim Halten am Strichende): Punkte, die näher als
 * 1 % der Größe (mindestens 2 Einheiten) am zuletzt behaltenen Punkt liegen, entfallen.
 */
function denoise(pts: Pt[]): Pt[] {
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
  const step = Math.max(2, Math.max(maxX - minX, maxY - minY) * 0.01)
  const out: Pt[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    if (dist(pts[i], out[out.length - 1]) >= step) out.push(pts[i])
  }
  const last = pts[pts.length - 1]
  if (out.length === 1 || dist(last, out[out.length - 1]) > 0) out.push(last)
  return out
}

/** Gleichmäßig verteilte Punkte entlang des Pfads (vorher entrauscht) */
function resample(raw: Pt[], n: number): Pt[] {
  const pts = denoise(raw)
  const total = pathLength(pts)
  if (total === 0) return [{ x: pts[0].x, y: pts[0].y }]
  const step = total / (n - 1)
  const out: Pt[] = [{ x: pts[0].x, y: pts[0].y }]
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
  while (out.length < n) out.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y })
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

/** Richtungsänderung bei Punkt i über ein Fenster von k Punkten (0 = geradeaus, π = Umkehr) */
function turnAt(pts: Pt[], i: number, k: number) {
  const a = pts[i - k]
  const b = pts[i]
  const c = pts[i + k]
  const t1 = Math.atan2(b.y - a.y, b.x - a.x)
  const t2 = Math.atan2(c.y - b.y, c.x - b.x)
  let turn = Math.abs(t2 - t1)
  if (turn > Math.PI) turn = 2 * Math.PI - turn
  return turn
}

/**
 * Pfeil in einem Zug: gerader Schaft bis zur Spitze (der ersten scharfen Umkehr),
 * danach die Spitze mit Strichen, die schräg zurücklaufen – auf beiden Seiten des Schafts
 * oder als einzelner gerader Widerhaken (der zweite folgt dann oft als eigener Strich).
 * Funktioniert für „Schaft, dann Spitze“ und (umgedreht geprüft) für „Spitze, dann Schaft“.
 */
function arrowFrom(pts: Pt[]): ShapeGeometry | null {
  const n = pts.length
  const start = pts[0]
  const k = 4
  let turnIdx = -1
  for (let i = Math.max(k, Math.floor(n * 0.25)); i < n - k; i++) {
    if (turnAt(pts, i, k) > 100 * DEG) {
      turnIdx = i
      break
    }
  }
  if (turnIdx < 0) return null
  // Genaue Spitze: in der Umgebung der Umkehr der vom Anfang am weitesten entfernte Punkt
  let tipIdx = turnIdx
  for (let i = turnIdx - k; i <= Math.min(n - 1, turnIdx + k); i++) {
    if (dist(pts[i], start) > dist(pts[tipIdx], start)) tipIdx = i
  }
  if (tipIdx > n - 4) return null
  const shaft = pts.slice(0, tipIdx + 1)
  const s = straightness(shaft)
  if (s.ratio < 0.9 || s.maxDev > Math.max(8, s.chord * 0.08)) return null
  const tip = pts[tipIdx]
  const tail = pts.slice(tipIdx)
  const tailLen = pathLength(tail)
  if (tailLen < s.chord * 0.08) return null
  const len = dist(tip, start)
  const ux = (tip.x - start.x) / len
  const uy = (tip.y - start.y) / len
  const side = Math.max(4, s.chord * 0.03)
  let minLat = 0
  let maxLat = 0
  let back = 0
  for (const p of tail) {
    const dx = p.x - tip.x
    const dy = p.y - tip.y
    if (Math.hypot(dx, dy) > s.chord * 0.6) return null
    const lat = -dx * uy + dy * ux
    minLat = Math.min(minLat, lat)
    maxLat = Math.max(maxLat, lat)
    back += dx * ux + dy * uy
  }
  // Spitze links und rechts vom Schaft, im Mittel zurücklaufend
  if (back / tail.length > -s.chord * 0.01) return null
  if (minLat <= -side && maxLat >= side) return { kind: 'arrow', a: start, b: tip }
  // Nur ein Widerhaken (der zweite folgt oft als eigener Strich): gerade und schräg zurück
  const end = tail[tail.length - 1]
  const t = straightness(tail)
  if (t.ratio < 0.85 || t.chord < s.chord * 0.08 || t.chord > s.chord * 0.5) return null
  const cos = (-(end.x - tip.x) * ux - (end.y - tip.y) * uy) / (t.chord || 1)
  const angle = Math.acos(Math.max(-1, Math.min(1, cos)))
  if (angle < 10 * DEG || angle > 65 * DEG) return null
  return { kind: 'arrow', a: start, b: tip }
}

/**
 * Einzelner Widerhaken: kurzer, gerader Strich. Ob er an ein Linienende passt,
 * prüft der Aufrufer. Ergebnis: die beiden Endpunkte.
 */
export function recognizeBarb(raw: Pt[]): { p0: Pt; p1: Pt; length: number } | null {
  if (raw.length < 2 || pathLength(raw) < MIN_LENGTH * 0.5) return null
  const pts = resample(raw, RESAMPLE_N)
  const s = straightness(pts)
  if (s.ratio < 0.85 || s.maxDev > Math.max(6, s.chord * 0.12)) return null
  return { p0: pts[0], p1: pts[pts.length - 1], length: s.chord }
}

function recognizeArrow(pts: Pt[]): ShapeGeometry | null {
  return arrowFrom(pts) ?? arrowFrom([...pts].reverse())
}

/**
 * Einzelne Pfeilspitze („V“), die nachträglich an eine Linie gezeichnet wird.
 * Ergebnis: Scheitelpunkt und Richtung, in die die Spitze zeigt.
 */
export function recognizeArrowHead(raw: Pt[]): { tip: Pt; dir: Pt; size: number } | null {
  if (raw.length < 3 || pathLength(raw) < MIN_LENGTH * 0.6) return null
  const pts = resample(raw, RESAMPLE_N)
  // Scheitel = Punkt mit dem größten Abstand zur Verbindung von Anfang und Ende
  const a = pts[0]
  const c = pts[pts.length - 1]
  let vi = 0
  let best = 0
  pts.forEach((p, i) => {
    const d = distToSegment(p, a, c)
    if (d > best) {
      best = d
      vi = i
    }
  })
  if (vi < 3 || vi > pts.length - 4) return null
  const v = pts[vi]
  const leg1 = straightness(pts.slice(0, vi + 1))
  const leg2 = straightness(pts.slice(vi))
  if (leg1.ratio < 0.85 || leg2.ratio < 0.85) return null
  const ratio = leg1.chord / (leg2.chord || 1)
  if (ratio < 0.33 || ratio > 3) return null
  const u1 = { x: (a.x - v.x) / leg1.chord, y: (a.y - v.y) / leg1.chord }
  const u2 = { x: (c.x - v.x) / leg2.chord, y: (c.y - v.y) / leg2.chord }
  const angle = Math.acos(Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y)))
  if (angle < 15 * DEG || angle > 130 * DEG) return null
  // Die Spitze zeigt entgegen der Winkelhalbierenden
  const bx = -(u1.x + u2.x)
  const by = -(u1.y + u2.y)
  const bl = Math.hypot(bx, by) || 1
  return { tip: v, dir: { x: bx / bl, y: by / bl }, size: Math.max(leg1.chord, leg2.chord) }
}

export type LinearGeometry = { kind: 'line' | 'arrow'; a: Pt; b: Pt }

/**
 * Pfeilspitze an eine vorhandene Linie ansetzen: ein „V“ oder ein einzelner Widerhaken
 * am Linienende. Bei einem Pfeil zählt nur seine Spitze (der Strich wird dort aufgenommen).
 * Ergebnis: Index der passenden Linie und die neue Pfeil-Geometrie.
 */
export function matchArrowHead(raw: Pt[], lines: LinearGeometry[]): { index: number; geometry: LinearGeometry } | null {
  const head = recognizeArrowHead(raw)
  const barb = head ? null : recognizeBarb(raw)
  if (!head && !barb) return null
  let best: { index: number; geometry: LinearGeometry; d: number } | null = null
  for (let index = 0; index < lines.length; index++) {
    const g = lines[index]
    const ends: [Pt, Pt][] = g.kind === 'arrow' ? [[g.b, g.a]] : [[g.b, g.a], [g.a, g.b]]
    for (const [end, other] of ends) {
      const len = dist(end, other) || 1
      let d = Infinity
      if (head) {
        // Spitze nahe am Linienende und in Verlängerung der Linie ausgerichtet
        const along = ((end.x - other.x) * head.dir.x + (end.y - other.y) * head.dir.y) / len
        const dd = dist(end, head.tip)
        if (dd <= Math.max(40, head.size * 0.9) && along >= 0.6) d = dd
      } else if (barb && barb.length <= len * 0.7) {
        // Ein Ende des Widerhakens am Linienende, das andere schräg zurück (10°–75°)
        for (const [near, far] of [[barb.p0, barb.p1], [barb.p1, barb.p0]]) {
          const dd = dist(near, end)
          if (dd > Math.max(30, barb.length * 0.5)) continue
          const wl = dist(far, end) || 1
          const cos = ((far.x - end.x) * (other.x - end.x) + (far.y - end.y) * (other.y - end.y)) / (wl * len)
          const angle = Math.acos(Math.max(-1, Math.min(1, cos)))
          if (angle >= 10 * DEG && angle <= 75 * DEG) d = Math.min(d, dd)
        }
      }
      if (d === Infinity || (best && best.d <= d)) continue
      best = { index, geometry: { kind: 'arrow', a: other, b: end }, d }
    }
  }
  return best && { index: best.index, geometry: best.geometry }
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
