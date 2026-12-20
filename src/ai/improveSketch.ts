import { shapeOutline } from '../canvas/shapeGeometry'
import { isDrawn, newId, type DrawnElement, type Pt, type Shape, type ShapeGeometry, type SlideElement, type Stroke } from '../model/types'
import { AiError, callTool, type AiUsage } from './client'
import { imageBlock, selectionImage } from './imaging'
import system from './prompts/skizze.md?raw'
import type { JsonSchema } from './schema'

/** Skizze verbessern: Bild + vereinfachte Strichdaten → saubere Striche und Formen */
export type SketchKind = 'strich' | 'linie' | 'pfeil' | 'bogenpfeil' | 'rechteck' | 'dreieck' | 'ellipse'

export interface SketchElement {
  art: SketchKind
  quelle: number
  punkte: { x: number; y: number }[]
}

export const SKETCH_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    elemente: {
      type: 'array',
      minItems: 1,
      maxItems: 200,
      items: {
        type: 'object',
        properties: {
          art: { type: 'string', enum: ['strich', 'linie', 'pfeil', 'bogenpfeil', 'rechteck', 'dreieck', 'ellipse'] },
          quelle: { type: 'integer', description: 'Nummer des Original-Elements (Farbe und Stärke)' },
          punkte: {
            type: 'array',
            minItems: 2,
            maxItems: 400,
            items: {
              type: 'object',
              properties: { x: { type: 'number' }, y: { type: 'number' } },
              required: ['x', 'y'],
              additionalProperties: false,
            },
          },
        },
        required: ['art', 'quelle', 'punkte'],
        additionalProperties: false,
      },
    },
  },
  required: ['elemente'],
  additionalProperties: false,
}

/** Erwartete Punktzahl je Art (strich: beliebig ≥ 2) */
const POINT_COUNT: Partial<Record<SketchKind, number>> = { linie: 2, pfeil: 2, bogenpfeil: 4, rechteck: 4, dreieck: 3, ellipse: 3 }

const SHAPE_NAMES: Record<ShapeGeometry['kind'], string> = {
  line: 'linie',
  arrow: 'pfeil',
  curvedArrow: 'bogenpfeil',
  rect: 'rechteck',
  triangle: 'dreieck',
  ellipse: 'ellipse',
}

export interface SketchResult {
  elements: DrawnElement[]
  replaces: string[]
}

export async function improveSketch(elements: SlideElement[], signal: AbortSignal): Promise<{ data: SketchResult; usage: AiUsage }> {
  const drawn = elements.filter(isDrawn)
  if (drawn.length === 0) throw new AiError('Die Auswahl enthält keine Striche.')
  const img = selectionImage(drawn)
  const r = await callTool<{ elemente: SketchElement[] }>({
    system,
    content: [
      imageBlock(img),
      {
        type: 'text',
        text: `Ausschnitt der Slide: x ${img.x} bis ${img.x + img.w}, y ${img.y} bis ${img.y + img.h} (Slide-Einheiten).\n\nStrichdaten:\n${describe(drawn)}`,
      },
    ],
    tool: { name: 'skizze', description: 'Gibt die verbesserten Elemente zurück.', schema: SKETCH_SCHEMA },
    signal,
  })
  const out = r.data.elemente.map((e) => toElement(e, drawn))
  return { data: { elements: out, replaces: drawn.map((e) => e.id) }, usage: r.usage }
}

/** Vereinfachte Strichdaten als Text: Nummer, Art, Farbe, Stärke, Punkte (gerundet, ausgedünnt) */
export function describe(drawn: DrawnElement[]): string {
  return drawn
    .map((el, i) => {
      const pts = el.type === 'stroke' ? el.points : shapeOutline(el.geometry)
      const simple = simplify(pts, Math.max(1.5, el.width * 0.3)).slice(0, 120)
      const kind = el.type === 'stroke' ? 'strich' : `form ${SHAPE_NAMES[el.geometry.kind]}`
      const coords = simple.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')
      return `${i + 1}: ${kind}, Farbe ${el.color}, Stärke ${Math.round(el.width * 10) / 10}, Punkte: ${coords}`
    })
    .join('\n')
}

/** Ramer-Douglas-Peucker: Punkte ausdünnen, Abweichung höchstens eps */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length <= 2) return pts.slice()
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const pa = pts[a]
    const pb = pts[b]
    const dx = pb.x - pa.x
    const dy = pb.y - pa.y
    const len = Math.hypot(dx, dy) || 1
    let max = 0
    let idx = -1
    for (let i = a + 1; i < b; i++) {
      const d =
        len > 1e-6 ? Math.abs((pts[i].x - pa.x) * dy - (pts[i].y - pa.y) * dx) / len : Math.hypot(pts[i].x - pa.x, pts[i].y - pa.y)
      if (d > max) {
        max = d
        idx = i
      }
    }
    if (idx >= 0 && max > eps) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

const INVALID = 'Claude hat keine gültige Antwort geliefert. An der Slide wurde nichts verändert.'

function toElement(e: SketchElement, drawn: DrawnElement[]): DrawnElement {
  const src = drawn[e.quelle - 1] ?? drawn[0]
  const pts = e.punkte.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }))
  const need = POINT_COUNT[e.art]
  if (need !== undefined && pts.length !== need) throw new AiError(`${INVALID} (${e.art} mit ${pts.length} Punkten)`)
  const style = { tool: src.tool, color: src.color, width: src.width, opacity: src.opacity }
  if (e.art === 'strich') {
    const stroke: Stroke = { id: newId(), type: 'stroke', ...style, points: densify(pts) }
    return stroke
  }
  let geometry: ShapeGeometry
  switch (e.art) {
    case 'linie':
    case 'pfeil':
      geometry = { kind: e.art === 'linie' ? 'line' : 'arrow', a: pts[0], b: pts[1] }
      break
    case 'bogenpfeil':
      geometry = { kind: 'curvedArrow', a: pts[0], c1: pts[1], c2: pts[2], b: pts[3] }
      break
    case 'rechteck':
      geometry = { kind: 'rect', points: pts }
      break
    case 'dreieck':
      geometry = { kind: 'triangle', points: pts }
      break
    case 'ellipse': {
      const [c, p1, p2] = pts
      const rx = Math.hypot(p1.x - c.x, p1.y - c.y)
      const ry = Math.hypot(p2.x - c.x, p2.y - c.y)
      geometry = { kind: 'ellipse', cx: c.x, cy: c.y, rx, ry, rotation: Math.atan2(p1.y - c.y, p1.x - c.x) }
      break
    }
  }
  const shape: Shape = { id: newId(), type: 'shape', ...style, geometry }
  return shape
}

/**
 * Wenige Stützpunkte zu einem glatten Strich (Catmull-Rom), Abstand etwa 4 Einheiten,
 * mit gleichmäßigem Druck – so zeichnet die Strich-Darstellung eine ruhige Linie.
 */
export function densify(pts: Pt[]) {
  const out: Pt[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    const n = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 4))
    for (let k = 0; k < n; k++) {
      const t = k / n
      const t2 = t * t
      const t3 = t2 * t
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      })
    }
  }
  out.push(pts[pts.length - 1])
  return out.map((p, i) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, p: 0.5, tx: 0, ty: 0, t: i * 8 }))
}
