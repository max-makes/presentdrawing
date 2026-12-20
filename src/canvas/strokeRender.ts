import { getStroke, type StrokeOptions } from 'perfect-freehand'
import type { Shape, Stroke, StrokePoint, StrokeTool } from '../model/types'
import { shapePath } from './shapeGeometry'

/**
 * Darstellung der Striche. Gespeichert werden immer die Rohpunkte; alles hier ist reine Darstellung.
 * Parameter sind in docs/datenmodell.md dokumentiert.
 */

const BASE_OPTIONS: StrokeOptions = {
  simulatePressure: false,
  start: { cap: true },
  end: { cap: true },
}

/** Stift: deckend, Breite stark druckabhängig, runde Spitze. */
const PEN_OPTIONS: StrokeOptions = { ...BASE_OPTIONS, thinning: 0.65, smoothing: 0.6, streamline: 0.45 }

/** Marker: breit, wenig Druckeinfluss. */
const MARKER_OPTIONS: StrokeOptions = { ...BASE_OPTIONS, thinning: 0.12, smoothing: 0.7, streamline: 0.5 }

/** Druckkurve: leichter Druck bleibt sichtbar dünn, starker Druck deutlich breiter. */
function curve(p: number) {
  return 0.1 + 0.9 * Math.min(1, Math.max(0, p)) ** 1.2
}

/** Gewicht des neuen Werts im gleitenden Mittel (kleiner = ruhiger). */
const SMOOTHING = 0.2
/** Glättungsdurchläufe für die Position (1-2-1-Filter). */
const POSITION_PASSES = 2

/** Aufbereiteter Punkt: x, y, geglätteter Druck (nach Kurve), geglättete Neigung 0…1 (0 = senkrecht). */
export interface PreparedPoint {
  x: number
  y: number
  p: number
  /** Rohdruck geglättet, ohne Kurve (für den Bleistift) */
  raw: number
  tilt: number
}

/** Neigung gegenüber der Senkrechten aus tiltX/tiltY, normiert auf 0…1 (1 = flach). */
function tiltOf(pt: StrokePoint) {
  const tx = Math.tan((pt.tx * Math.PI) / 180)
  const ty = Math.tan((pt.ty * Math.PI) / 180)
  const deg = (Math.atan(Math.hypot(tx, ty)) * 180) / Math.PI
  return Math.min(1, deg / 90)
}

/**
 * Bereitet die Rohdaten für die Darstellung auf.
 *
 * Der Pencil liefert bis zu 240 Punkte pro Sekunde, Positionen auf ganze Bildschirmpixel gerundet
 * und leicht schwankenden Druck. Bei langsamer Bewegung entstehen so viele fast gleiche Punkte,
 * aus denen perfect-freehand einen ausgefransten, sich selbst kreuzenden Umriss erzeugt.
 *  1. Druck und Neigung mit gleitendem Mittel beruhigen
 *  2. Punkte, die näher als ein Mindestabstand am vorigen liegen, zusammenfassen
 *  3. Positionen mit einem kleinen Filter glätten (Endpunkte bleiben fest)
 */
export function preparePoints(points: StrokePoint[], width: number): PreparedPoint[] {
  if (points.length === 0) return []
  const minDist = Math.max(0.75, width * 0.15)
  let p = curve(points[0].p)
  let raw = points[0].p
  let tilt = tiltOf(points[0])
  const out: PreparedPoint[] = [{ x: points[0].x, y: points[0].y, p, raw, tilt }]

  for (let i = 1; i < points.length; i++) {
    const pt = points[i]
    p += (curve(pt.p) - p) * SMOOTHING
    raw += (pt.p - raw) * SMOOTHING
    tilt += (tiltOf(pt) - tilt) * SMOOTHING
    const prev = out[out.length - 1]
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < minDist) {
      // zu nah: nur Druck und Neigung des letzten Punkts nachführen
      if (out.length > 1) Object.assign(prev, { p, raw, tilt })
      continue
    }
    out.push({ x: pt.x, y: pt.y, p, raw, tilt })
  }

  for (let pass = 0; pass < POSITION_PASSES && out.length > 2; pass++) {
    const src = out.map((q) => [q.x, q.y])
    for (let i = 1; i < out.length - 1; i++) {
      out[i].x = (src[i - 1][0] + 2 * src[i][0] + src[i + 1][0]) / 4
      out[i].y = (src[i - 1][1] + 2 * src[i][1] + src[i + 1][1]) / 4
    }
  }
  return out
}

// ---------- Stift und Marker: gefüllter Umriss ----------

export function strokeOutline(tool: StrokeTool, width: number, points: StrokePoint[], last: boolean) {
  const options = tool === 'marker' ? MARKER_OPTIONS : PEN_OPTIONS
  const input = preparePoints(points, width).map((q) => [q.x, q.y, q.p])
  return getStroke(input, { ...options, size: width, last })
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

// ---------- Bleistift: Segmente mit Körnung ----------

/**
 * Der Bleistift wird als Folge kurzer Liniensegmente gezeichnet. Druck steuert die Deckkraft,
 * Neigung die Breite (flacher = breiter und heller). Damit es schnell bleibt, werden Segmente mit
 * ähnlicher Deckkraft und Breite zu einem Pfad zusammengefasst (Stufen).
 *
 * Deckkraft wird NICHT über Transparenz erzeugt, sondern über eine deckende, zum Papier hin
 * aufgehellte Farbe, die mit der Mischart „darken“ (Minimum je Farbkanal) gezeichnet wird – wie
 * Graphit, das nur abdunkelt. Überlappende Segmente (runde Enden an Stufenwechseln) addieren sich
 * dadurch nicht auf; es entstehen keine dunklen Punkte und keine Kanten zwischen den Stufen.
 */
interface PencilBucket {
  /** Deckkraftstufe 1…ALPHA_STEPS */
  level: number
  width: number
  path: Path2D
}

const ALPHA_STEPS = 16
const WIDTH_STEPS = 16

function pencilBuckets(width: number, points: StrokePoint[]): PencilBucket[] {
  const pts = preparePoints(points, width * 0.5)
  if (pts.length === 0) return []
  const buckets = new Map<string, PencilBucket>()
  let lastKey = ''

  const segLevel = (q: PreparedPoint) => {
    const a = (0.12 + 0.88 * Math.min(1, q.raw) ** 0.9) * (1 - 0.45 * q.tilt)
    return Math.max(1, Math.round(a * ALPHA_STEPS))
  }
  const segWidth = (q: PreparedPoint) => {
    const shade = Math.max(0, (q.tilt - 0.35) / 0.65) // ab ca. 30° Neigung breiter
    const w = width * (0.75 + 0.25 * Math.min(1, q.raw)) * (1 + 3 * shade ** 1.5)
    const step = (width * 4) / WIDTH_STEPS
    return Math.max(step / 2, Math.round(w / step) * step)
  }

  if (pts.length === 1) {
    const q = pts[0]
    const path = new Path2D()
    path.moveTo(q.x, q.y)
    path.lineTo(q.x + 0.01, q.y)
    return [{ level: segLevel(q), width: segWidth(q), path }]
  }

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const level = segLevel(b)
    const w = segWidth(b)
    const key = `${level}|${w}`
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { level, width: w, path: new Path2D() }
      buckets.set(key, bucket)
    }
    if (key !== lastKey) bucket.path.moveTo(a.x, a.y)
    bucket.path.lineTo(b.x, b.y)
    lastKey = key
  }
  return [...buckets.values()]
}

/**
 * Körnung: deckendes Rauschmuster, Farbe zum Weiß hin aufgehellt je Deckkraftstufe.
 * Zwischengespeichert je Farbe und Stufe.
 */
const grainCache = new Map<string, CanvasPattern | string>()
const GRAIN_SIZE = 96

/** Feste Körnung (gleich für alle Farben), 1 = volle Farbe, kleiner = helles Korn */
const grain = (() => {
  const g = new Float32Array(GRAIN_SIZE * GRAIN_SIZE)
  let seed = 12345
  for (let i = 0; i < g.length; i++) {
    seed = (seed * 16807) % 2147483647
    const n = seed / 2147483647
    g[i] = n < 0.3 ? n * 2.2 : 1
  }
  return g
})()

function grainPattern(ctx: CanvasRenderingContext2D, color: string, level: number): CanvasPattern | string {
  const key = `${color}|${level}`
  let pattern = grainCache.get(key)
  if (pattern === undefined) {
    const r = parseInt(color.slice(1, 3), 16)
    const gr = parseInt(color.slice(3, 5), 16)
    const b = parseInt(color.slice(5, 7), 16)
    const a = level / ALPHA_STEPS
    const c = document.createElement('canvas')
    c.width = c.height = GRAIN_SIZE
    const g = c.getContext('2d')!
    const img = g.createImageData(GRAIN_SIZE, GRAIN_SIZE)
    for (let i = 0; i < grain.length; i++) {
      const k = a * grain[i] // Anteil Farbe, Rest Papierweiß
      img.data[i * 4] = Math.round(255 + (r - 255) * k)
      img.data[i * 4 + 1] = Math.round(255 + (gr - 255) * k)
      img.data[i * 4 + 2] = Math.round(255 + (b - 255) * k)
      img.data[i * 4 + 3] = 255
    }
    g.putImageData(img, 0, 0)
    const pat = ctx.createPattern(c, 'repeat')
    // Körnung fein halten: 1 Musterpixel = 0,5 Slide-Einheiten
    pat?.setTransform(new DOMMatrix().scale(0.5))
    pattern = pat ?? color
    grainCache.set(key, pattern)
  }
  return pattern
}

function drawPencil(ctx: CanvasRenderingContext2D, color: string, buckets: PencilBucket[]) {
  ctx.save()
  ctx.globalCompositeOperation = 'darken'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const bucket of buckets) {
    ctx.strokeStyle = grainPattern(ctx, color, bucket.level)
    ctx.lineWidth = bucket.width
    ctx.stroke(bucket.path)
  }
  ctx.restore()
}

// ---------- Zwischenspeicher und Zeichnen ----------

type Rendered = { kind: 'fill'; path: Path2D } | { kind: 'pencil'; buckets: PencilBucket[] }

const cache = new WeakMap<Stroke, Rendered>()

function render(tool: StrokeTool, width: number, points: StrokePoint[], last: boolean): Rendered {
  if (tool === 'pencil') return { kind: 'pencil', buckets: pencilBuckets(width, points) }
  return { kind: 'fill', path: outlineToPath(strokeOutline(tool, width, points, last)) }
}

function paint(ctx: CanvasRenderingContext2D, r: Rendered, color: string, opacity: number) {
  if (r.kind === 'pencil') {
    drawPencil(ctx, color, r.buckets)
    return
  }
  // Ein einziger Füllvorgang: Der Marker überlagert sich innerhalb eines Strichs nicht selbst.
  ctx.globalAlpha = opacity
  ctx.fillStyle = color
  ctx.fill(r.path)
  ctx.globalAlpha = 1
}

/** Fertiger Strich (unveränderlich) → zwischengespeicherte Darstellung. */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  let r = cache.get(stroke)
  if (!r) {
    r = render(stroke.tool, stroke.width, stroke.points, true)
    cache.set(stroke, r)
  }
  paint(ctx, r, stroke.color, stroke.opacity)
}

/** Strich, der gerade gezeichnet wird (ohne Zwischenspeicher). */
export function drawLiveStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Pick<Stroke, 'tool' | 'color' | 'width' | 'opacity'>,
  points: StrokePoint[],
) {
  paint(ctx, render(stroke.tool, stroke.width, points, false), stroke.color, stroke.opacity)
}

// ---------- Formen ----------

const shapeCache = new WeakMap<Shape, Path2D>()

/** Form zeichnen – im Stil des Werkzeugs, mit dem sie entstanden ist. */
export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, cache = true) {
  let path = cache ? shapeCache.get(shape) : undefined
  if (!path) {
    path = shapePath(shape)
    if (cache) shapeCache.set(shape, path)
  }
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = shape.width
  if (shape.tool === 'pencil') {
    ctx.globalCompositeOperation = 'darken'
    ctx.strokeStyle = grainPattern(ctx, shape.color, Math.round(ALPHA_STEPS * 0.75))
  } else {
    ctx.globalAlpha = shape.opacity
    ctx.strokeStyle = shape.color
  }
  ctx.stroke(path)
  ctx.restore()
}
