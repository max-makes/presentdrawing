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

/** Index, der vom Ende aus `length` Einheiten entlang des Pfads zurückliegt (mindestens 0) */
function indexBack(pts: Pt[], from: number, length: number) {
  let i = from
  let acc = 0
  while (i > 0 && acc + dist(pts[i], pts[i - 1]) <= length) {
    acc += dist(pts[i], pts[i - 1])
    i--
  }
  return i
}

/**
 * Abhebe-Häkchen am Strichende entfernen: Der Pencil zuckt beim Abheben oft ein paar Einheiten
 * zurück. Im letzten Stück (≤ 16 Einheiten, ≤ 25 % des Wegs) wird ab dem Punkt abgeschnitten,
 * der in Zeichenrichtung am weitesten vorne liegt.
 */
function trimHookEnd(pts: Pt[]): Pt[] {
  const n = pts.length
  if (n < 4) return pts
  const maxHook = Math.min(16, pathLength(pts) * 0.25)
  const w = indexBack(pts, n - 1, maxHook)
  const ref = indexBack(pts, w, maxHook * 2)
  if (ref >= w) return pts
  const len = dist(pts[ref], pts[w]) || 1
  const ux = (pts[w].x - pts[ref].x) / len
  const uy = (pts[w].y - pts[ref].y) / len
  const proj = (p: Pt) => (p.x - pts[ref].x) * ux + (p.y - pts[ref].y) * uy
  let j = w
  for (let i = w; i < n; i++) if (proj(pts[i]) > proj(pts[j])) j = i
  if (j >= n - 1 || proj(pts[j]) - proj(pts[n - 1]) < 2) return pts
  return pts.slice(0, j + 1)
}

/** Abhebe- und Aufsetzhäkchen an beiden Enden entfernen */
export function trimHooks(pts: Pt[]): Pt[] {
  return [...trimHookEnd([...trimHookEnd(pts)].reverse())].reverse()
}

/** Gleichmäßig verteilte Punkte entlang des Pfads (vorher entrauscht, Häkchen an den Enden entfernt) */
function resample(raw: Pt[], n: number): Pt[] {
  const pts = trimHooks(denoise(raw))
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

export type CubicFit = { a: Pt; c1: Pt; c2: Pt; b: Pt; maxErr: number; meanErr: number }

/**
 * Kubische Bézier-Kurve an Punkte anpassen (Enden fest, Kontrollpunkte nach kleinsten Quadraten,
 * Parameter nach Bogenlänge und danach viermal per Newton-Schritt nachgeführt).
 */
export function fitCubic(pts: Pt[]): CubicFit | null {
  const n = pts.length
  if (n < 4) return null
  const a = pts[0]
  const b = pts[n - 1]
  const total = pathLength(pts) || 1
  let acc = 0
  const ts = pts.map((p, i) => {
    if (i) acc += dist(p, pts[i - 1])
    return acc / total
  })
  let c1 = a
  let c2 = b
  const solve = () => {
    let s11 = 0
    let s12 = 0
    let s22 = 0
    let rx1 = 0
    let ry1 = 0
    let rx2 = 0
    let ry2 = 0
    for (let i = 0; i < n; i++) {
      const t = ts[i]
      const u = 1 - t
      const b1 = 3 * u * u * t
      const b2 = 3 * u * t * t
      const rx = pts[i].x - (u * u * u * a.x + t * t * t * b.x)
      const ry = pts[i].y - (u * u * u * a.y + t * t * t * b.y)
      s11 += b1 * b1
      s12 += b1 * b2
      s22 += b2 * b2
      rx1 += b1 * rx
      ry1 += b1 * ry
      rx2 += b2 * rx
      ry2 += b2 * ry
    }
    const det = s11 * s22 - s12 * s12
    if (Math.abs(det) < 1e-9) return false
    c1 = { x: (rx1 * s22 - rx2 * s12) / det, y: (ry1 * s22 - ry2 * s12) / det }
    c2 = { x: (rx2 * s11 - rx1 * s12) / det, y: (ry2 * s11 - ry1 * s12) / det }
    return true
  }
  const at = (t: number) => {
    const u = 1 - t
    return {
      x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
    }
  }
  for (let iter = 0; iter < 5; iter++) {
    if (!solve()) return null
    if (iter === 4) break
    for (let i = 1; i < n - 1; i++) {
      const t = ts[i]
      const u = 1 - t
      const q = at(t)
      const d1 = {
        x: 3 * u * u * (c1.x - a.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (b.x - c2.x),
        y: 3 * u * u * (c1.y - a.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (b.y - c2.y),
      }
      const d2 = {
        x: 6 * u * (c2.x - 2 * c1.x + a.x) + 6 * t * (b.x - 2 * c2.x + c1.x),
        y: 6 * u * (c2.y - 2 * c1.y + a.y) + 6 * t * (b.y - 2 * c2.y + c1.y),
      }
      const ex = q.x - pts[i].x
      const ey = q.y - pts[i].y
      const den = d1.x * d1.x + d1.y * d1.y + ex * d2.x + ey * d2.y
      if (den) ts[i] = Math.max(0, Math.min(1, t - (ex * d1.x + ey * d1.y) / den))
    }
  }
  let maxErr = 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const q = at(ts[i])
    const e = dist(q, pts[i])
    maxErr = Math.max(maxErr, e)
    sum += e
  }
  return { a, c1, c2, b, maxErr, meanErr: sum / n }
}

/**
 * Schaft eines Pfeils: gerade (→ Pfeil) oder ein sauberer Bogen bzw. eine S-Kurve
 * (→ gebogener Pfeil). Ergebnis mit Richtung am Ende (zur Spitze hin) und Bezugslänge.
 */
export function shaftOf(shaft: Pt[]): { geometry: ShapeGeometry; dir: Pt; ref: number } | null {
  const s = straightness(shaft)
  const a = shaft[0]
  const b = shaft[shaft.length - 1]
  const l = s.chord || 1
  const straight = { geometry: { kind: 'arrow' as const, a, b }, dir: { x: (b.x - a.x) / l, y: (b.y - a.y) / l }, ref: s.chord }
  const nearlyStraight = s.ratio >= 0.9 && s.maxDev <= Math.max(8, s.chord * 0.08)
  const len = pathLength(shaft)
  // Höchstens etwa ein Halbkreis bzw. eine S-Kurve, keine Spirale
  if (s.chord < len * 0.3) return null
  // Ein Bogen hat keine Ecken: Richtungsänderung über ±4 Punkte überall höchstens 45°
  let smooth = true
  for (let i = 4; i < shaft.length - 8 && smooth; i++) if (turnAt(shaft, i, 4) > 45 * DEG) smooth = false
  const f = smooth ? fitCubic(shaft) : null
  const fits = !!f && f.meanErr <= Math.max(2.5, len * 0.015) && f.maxErr <= Math.max(7, len * 0.05)
  if (!fits) return nearlyStraight ? straight : null
  // Richtung am Ende: vom Kurvenpunkt bei 95 % zur Spitze (≈ Tangente)
  const t = 0.95
  const u = 1 - t
  const q = {
    x: u * u * u * a.x + 3 * u * u * t * f!.c1.x + 3 * u * t * t * f!.c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * f!.c1.y + 3 * u * t * t * f!.c2.y + t * t * t * b.y,
  }
  const dl = dist(q, b) || 1
  const dir = { x: (b.x - q.x) / dl, y: (b.y - q.y) / dl }
  // Fast gerade bleibt gerade – außer das Ende läuft deutlich (> 12°) schräg zur Sehne (leichtes S)
  if (nearlyStraight && (s.maxDev < Math.max(4, s.chord * 0.03) || dir.x * straight.dir.x + dir.y * straight.dir.y > Math.cos(12 * DEG))) {
    return straight
  }
  return { geometry: { kind: 'curvedArrow', a, c1: f!.c1, c2: f!.c2, b }, dir, ref: len }
}

/**
 * Pfeil in einem Zug: Schaft (gerade, gebogen oder geschwungen) bis zur Spitze (der ersten
 * scharfen Umkehr), danach die Spitze mit Strichen, die schräg zurücklaufen – auf beiden Seiten
 * des Schafts oder als einzelner gerader Widerhaken (der zweite folgt dann oft als eigener Strich).
 * Funktioniert für „Schaft, dann Spitze“ und (umgedreht geprüft) für „Spitze, dann Schaft“.
 */
function arrowFrom(pts: Pt[]): ShapeGeometry | null {
  const n = pts.length
  const k = 4
  let turnIdx = -1
  for (let i = Math.max(k, Math.floor(n * 0.25)); i < n - k; i++) {
    if (turnAt(pts, i, k) > 100 * DEG) {
      turnIdx = i
      break
    }
  }
  if (turnIdx < 0) return null
  // Genaue Spitze: der Punkt, der in Richtung des Schaftendes am weitesten vorne liegt
  const pre = pts[Math.max(0, turnIdx - 2 * k)]
  const pl = dist(pts[turnIdx], pre) || 1
  const px = (pts[turnIdx].x - pre.x) / pl
  const py = (pts[turnIdx].y - pre.y) / pl
  let tipIdx = turnIdx
  for (let i = turnIdx - k; i <= Math.min(n - 1, turnIdx + k); i++) {
    const p = pts[i]
    const q = pts[tipIdx]
    if ((p.x - q.x) * px + (p.y - q.y) * py > 0) tipIdx = i
  }
  if (tipIdx > n - 4) return null
  const shaft = shaftOf(pts.slice(0, tipIdx + 1))
  if (!shaft) return null
  const ref = shaft.ref
  const tip = pts[tipIdx]
  const tail = pts.slice(tipIdx)
  if (pathLength(tail) < ref * 0.05) return null
  const { x: ux, y: uy } = shaft.dir
  // Seitlicher Mindestabstand der Widerhaken: 3 % des Schafts, höchstens 20 % der Spitzengröße
  let headSize = 0
  for (const p of tail) headSize = Math.max(headSize, dist(p, tip))
  const side = Math.max(4, Math.min(ref * 0.03, headSize * 0.2))
  let minLat = 0
  let maxLat = 0
  let back = 0
  for (const p of tail) {
    const dx = p.x - tip.x
    const dy = p.y - tip.y
    if (Math.hypot(dx, dy) > ref * 0.6) return null
    const lat = -dx * uy + dy * ux
    minLat = Math.min(minLat, lat)
    maxLat = Math.max(maxLat, lat)
    back += dx * ux + dy * uy
  }
  // Spitze links und rechts vom Schaft, im Mittel zurücklaufend
  if (back / tail.length > -ref * 0.01) return null
  if (minLat <= -side && maxLat >= side) return shaft.geometry
  // Nur ein Widerhaken (der zweite folgt oft als eigener Strich): gerade und schräg zurück
  const end = tail[tail.length - 1]
  const t = straightness(tail)
  if (t.ratio < 0.85 || t.chord < ref * 0.05 || t.chord > ref * 0.5) return null
  const cos = (-(end.x - tip.x) * ux - (end.y - tip.y) * uy) / (t.chord || 1)
  const angle = Math.acos(Math.max(-1, Math.min(1, cos)))
  if (angle < 5 * DEG || angle > 70 * DEG) return null
  return shaft.geometry
}

function recognizeArrow(pts: Pt[]): ShapeGeometry | null {
  return arrowFrom(pts) ?? arrowFrom([...pts].reverse())
}

/**
 * Pfeilspitze als eigener Strich: zerlegt an scharfen Knicken (> 60°) in gerade Teilstücke.
 * Ein Teilstück = einzelner Widerhaken, zwei = „V“, drei oder vier = z. B. von der Spitze aus
 * „Haken, zurück, Haken“. Ob die Stücke an ein Linienende passen, prüft matchArrowHead.
 */
export function headPieces(raw: Pt[]): { p0: Pt; p1: Pt; length: number }[] | null {
  if (raw.length < 2 || pathLength(raw) < MIN_LENGTH * 0.5) return null
  const pts = resample(raw, RESAMPLE_N)
  const k = 3
  // Kürzere Stücke (unter ca. 10 % des Strichs) sind Zittern, kein eigener Haken
  const MIN_PIECE = 10
  const cuts = [0]
  for (let i = k; i < pts.length - k; i++) {
    if (turnAt(pts, i, k) <= 60 * DEG) continue
    // Bereich der Umkehr: der Punkt mit der stärksten Richtungsänderung
    let j = i
    while (j + 1 < pts.length - k && turnAt(pts, j + 1, k) > 60 * DEG) j++
    let best = i
    for (let m = i; m <= j; m++) if (turnAt(pts, m, k) > turnAt(pts, best, k)) best = m
    if (best - cuts[cuts.length - 1] >= MIN_PIECE) cuts.push(best)
    i = j
  }
  if (cuts.length > 1 && pts.length - 1 - cuts[cuts.length - 1] < MIN_PIECE) cuts.pop()
  cuts.push(pts.length - 1)
  if (cuts.length - 1 > 4) return null
  const pieces: { p0: Pt; p1: Pt; length: number }[] = []
  const isStraight = (seg: Pt[]) => {
    const st = straightness(seg)
    return st.ratio >= 0.85 && st.maxDev <= Math.max(6, st.chord * 0.15)
  }
  const add = (seg: Pt[]) => pieces.push({ p0: seg[0], p1: seg[seg.length - 1], length: dist(seg[0], seg[seg.length - 1]) })
  for (let i = 0; i < cuts.length - 1; i++) {
    const seg = pts.slice(cuts[i], cuts[i + 1] + 1)
    if (isStraight(seg)) {
      add(seg)
      continue
    }
    // Stark gerundeter Knick (z. B. ein weiches „V“): am Punkt mit dem größten Abstand zur Sehne teilen
    let vi = 0
    let far = 0
    seg.forEach((p, m) => {
      const d = distToSegment(p, seg[0], seg[seg.length - 1])
      if (d > far) {
        far = d
        vi = m
      }
    })
    const left = seg.slice(0, vi + 1)
    const right = seg.slice(vi)
    const roughlyStraight = (q: Pt[]) => {
      const st = straightness(q)
      return st.ratio >= 0.8 && st.maxDev <= Math.max(6, st.chord * 0.2)
    }
    if (left.length <= MIN_PIECE || right.length <= MIN_PIECE || !roughlyStraight(left) || !roughlyStraight(right)) return null
    add(left)
    add(right)
  }
  return pieces.length <= 4 ? pieces : null
}

export type LinearGeometry = { kind: 'line' | 'arrow'; a: Pt; b: Pt }

/**
 * Ende eines Schafts, an das eine Pfeilspitze angesetzt werden kann.
 * back: Richtung vom Ende zurück entlang des Schafts (Einheitsvektor), len: Schaftlänge,
 * geometry: der Pfeil, der entsteht (Spitze an diesem Ende).
 */
export type HeadTarget = { end: Pt; back: Pt; len: number; geometry: ShapeGeometry }

/** Enden einer Linie oder Form, an die eine Spitze passt (bei Pfeilen nur die vorhandene Spitze) */
export function shapeTargets(g: ShapeGeometry): HeadTarget[] {
  const unitTo = (from: Pt, to: Pt) => {
    const l = dist(from, to) || 1
    return { x: (to.x - from.x) / l, y: (to.y - from.y) / l }
  }
  switch (g.kind) {
    case 'line':
      return [
        { end: g.b, back: unitTo(g.b, g.a), len: dist(g.a, g.b), geometry: { kind: 'arrow', a: g.a, b: g.b } },
        { end: g.a, back: unitTo(g.a, g.b), len: dist(g.a, g.b), geometry: { kind: 'arrow', a: g.b, b: g.a } },
      ]
    case 'arrow':
      return [{ end: g.b, back: unitTo(g.b, g.a), len: dist(g.a, g.b), geometry: g }]
    case 'curvedArrow': {
      const t = 0.95
      const u = 1 - t
      const q = {
        x: u * u * u * g.a.x + 3 * u * u * t * g.c1.x + 3 * u * t * t * g.c2.x + t * t * t * g.b.x,
        y: u * u * u * g.a.y + 3 * u * u * t * g.c1.y + 3 * u * t * t * g.c2.y + t * t * t * g.b.y,
      }
      return [{ end: g.b, back: unitTo(g.b, q), len: dist(g.a, g.b), geometry: g }]
    }
    default:
      return []
  }
}

/**
 * Enden eines freien Strichs, an die eine Spitze passt: nur wenn der Strich gerade oder ein
 * sauberer Bogen bzw. eine S-Kurve ist. Mit Spitze wird daraus ein (gebogener) Pfeil.
 */
export function strokeTargets(raw: Pt[]): HeadTarget[] {
  if (raw.length < 3 || pathLength(raw) < MIN_LENGTH) return []
  const pts = resample(raw, RESAMPLE_N)
  const out: HeadTarget[] = []
  for (const seq of [pts, [...pts].reverse()]) {
    const shaft = shaftOf(seq)
    if (!shaft) continue
    out.push({ end: seq[seq.length - 1], back: { x: -shaft.dir.x, y: -shaft.dir.y }, len: shaft.ref, geometry: shaft.geometry })
  }
  return out
}

/**
 * Pfeilspitze an ein vorhandenes Schaftende ansetzen: Jedes Teilstück des Strichs (siehe headPieces)
 * muss ein Widerhaken an demselben Ende sein – ein Ende nahe am Schaftende, das andere 10°–75°
 * schräg zurück, höchstens 70 % der Schaftlänge. Ergebnis: Index des passenden Ziels.
 */
export function matchArrowHead(raw: Pt[], targets: HeadTarget[]): number | null {
  const pieces = headPieces(raw)
  if (!pieces) return null
  let best: { index: number; d: number } | null = null
  targets.forEach(({ end, back, len }, index) => {
    let worst = 0
    for (const piece of pieces) {
      const [near, far] = dist(piece.p0, end) <= dist(piece.p1, end) ? [piece.p0, piece.p1] : [piece.p1, piece.p0]
      const dd = dist(near, end)
      const wl = dist(far, end) || 1
      const cos = ((far.x - end.x) * back.x + (far.y - end.y) * back.y) / wl
      const angle = Math.acos(Math.max(-1, Math.min(1, cos)))
      const ok = piece.length <= len * 0.7 && dd <= Math.max(30, piece.length * 0.5) && angle >= 5 * DEG && angle <= 80 * DEG
      if (!ok) return
      worst = Math.max(worst, dd)
    }
    if (!best || worst < best.d) best = { index, d: worst }
  })
  return best ? (best as { index: number }).index : null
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
