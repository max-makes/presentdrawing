import { boxPoint, boxSize, elementBounds } from '../canvas/shapeGeometry'
import { SLIDE_HEIGHT, SLIDE_WIDTH, type ImageElement, type Slide, type SlideElement, type TextBox } from '../model/types'
import { drawBackground, drawElement } from '../render/slideRender'
import { db } from '../storage/db'
import { ensureSlideImages } from '../storage/images'

/**
 * Gemeinsame Teile von PDF- und PowerPoint-Export.
 * Die Elemente jeder sichtbaren Ebene werden in Zeichenreihenfolge zu Gruppen zusammengefasst:
 * aufeinanderfolgende Zeichnungen werden ein transparentes Bild, Bilder bleiben Bilder,
 * Textboxen werden echte Texte (PowerPoint) bzw. zusätzlich unsichtbar hinterlegt (PDF).
 */

export interface ExportOptions {
  /** Hintergrundmuster mit ausgeben */
  background: boolean
}

export type ExportProgress = (done: number, total: number) => void

export type Item =
  | { kind: 'raster'; elements: SlideElement[] }
  | { kind: 'image'; el: ImageElement }
  | { kind: 'text'; el: TextBox }

/** Gruppen einer Slide über alle sichtbaren Ebenen, von unten nach oben */
export function slideItems(slide: Slide, native: (el: SlideElement) => boolean): Item[] {
  const items: Item[] = []
  for (const layer of slide.layers) {
    if (!layer.visible) continue
    let run: SlideElement[] = []
    const flush = () => {
      if (run.length) items.push({ kind: 'raster', elements: run })
      run = []
    }
    for (const el of layer.elements) {
      if (!native(el)) run.push(el)
      else {
        flush()
        if (el.type === 'image') items.push({ kind: 'image', el })
        else if (el.type === 'text') items.push({ kind: 'text', el })
      }
    }
    // Jede Ebene ergibt eigene Bilder (Anforderung: Zeichnungen pro Ebene)
    flush()
  }
  return items
}

export interface Raster {
  png: Uint8Array
  /** Lage auf der Slide in Slide-Einheiten */
  x: number
  y: number
  w: number
  h: number
}

/** Höchstens so viele Pixel pro Bild (iPad-Safari begrenzt Canvas-Flächen auf ca. 16,7 Mio.) */
const MAX_PIXELS = 14_000_000
/** Höchstens 3 Pixel pro Slide-Einheit: bei 200 % Zoom auch auf großen Bildschirmen scharf */
const MAX_SCALE = 3

function canvasPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    c.toBlob(async (b) => {
      if (!b) return reject(new Error('Bild konnte nicht erzeugt werden (zu wenig Speicher?)'))
      resolve(new Uint8Array(await b.arrayBuffer()))
    }, 'image/png'),
  )
}

/** Elemente als transparentes PNG, auf ihren Umriss zugeschnitten. null, wenn nichts auf der Slide liegt. */
export async function rasterize(elements: SlideElement[]): Promise<Raster | null> {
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
  // Etwas Rand (Kantenglättung), auf die Slide begrenzt, ganze Einheiten
  const x = Math.max(0, Math.floor(minX - 4))
  const y = Math.max(0, Math.floor(minY - 4))
  const w = Math.min(SLIDE_WIDTH, Math.ceil(maxX + 4)) - x
  const h = Math.min(SLIDE_HEIGHT, Math.ceil(maxY + 4)) - y
  if (!(w > 0 && h > 0)) return null
  const scale = Math.min(MAX_SCALE, Math.sqrt(MAX_PIXELS / (w * h)))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * scale))
  c.height = Math.max(1, Math.round(h * scale))
  const ctx = c.getContext('2d')!
  ctx.setTransform(c.width / w, 0, 0, c.height / h, -x * (c.width / w), -y * (c.height / h))
  for (const el of elements) drawElement(ctx, el)
  const png = await canvasPng(c)
  // Speicher sofort freigeben (iPad)
  c.width = 0
  c.height = 0
  return { png, x, y, w, h }
}

const patternCache = new Map<string, Uint8Array>()

/** Hintergrundmuster als PNG über die ganze Slide (für PowerPoint) */
export async function patternPng(slide: Slide): Promise<Uint8Array | null> {
  if (slide.background === 'white') return null
  const hit = patternCache.get(slide.background)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = SLIDE_WIDTH * 2
  c.height = SLIDE_HEIGHT * 2
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.setTransform(2, 0, 0, 2, 0, 0)
  drawBackground(ctx, slide.background)
  const png = await canvasPng(c)
  c.width = 0
  patternCache.set(slide.background, png)
  return png
}

/** Gespeichertes Originalbild (verkleinert auf 2560 px) */
export async function imageData(imageId: string): Promise<{ data: Uint8Array; type: string } | null> {
  const rec = await db.images.get(imageId)
  if (!rec) return null
  return { data: new Uint8Array(await rec.blob.arrayBuffer()), type: rec.type }
}

/** Alle Bilder der Präsentation laden (für Bilder, die in Zeichnungsgruppen gerastert werden) */
export async function prepareSlides(slides: Slide[]) {
  for (const s of slides) await ensureSlideImages(s)
}

/** Rechteck einer Textbox oder eines Bilds ohne Drehung, mit Mittelpunkt (PowerPoint dreht um die Mitte) */
export function centeredBox(el: TextBox | ImageElement) {
  const { w, h } = boxSize(el)
  const c = boxPoint(el, w / 2, h / 2)
  return { x: c.x - w / 2, y: c.y - h / 2, w, h, deg: (el.rotation * 180) / Math.PI }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

/** Dem Browser kurz Zeit geben (Fortschrittsanzeige zeichnen) */
export const nextFrame = () => new Promise((r) => setTimeout(r, 0))
