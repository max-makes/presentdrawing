import { drawShape, drawStroke } from '../canvas/strokeRender'
import {
  SLIDE_HEIGHT, SLIDE_WIDTH, type Background, type ImageElement, type Slide, type SlideElement,
} from '../model/types'
import { getBitmap } from '../storage/images'
import { drawText } from './textLayout'

/** Rasterabstand der Hintergrundmuster in Slide-Einheiten */
export const GRID_SPACING = 40
const PATTERN_COLOR = '#d5d9e0'

export interface DrawOptions {
  /** Ersatz-Elementliste für eine Ebene (z. B. Arbeitskopie beim Radieren) */
  override?: { layerId: string; elements: SlideElement[] }
  /** Dieses Element nicht zeichnen (Textbox, die gerade bearbeitet wird) */
  hideId?: string | null
  /** Hintergrundmuster zeichnen (Standard: ja; im Export abschaltbar) */
  background?: boolean
}

/**
 * Zeichnet den Inhalt einer Slide in Slide-Einheiten (Transformation setzt der Aufrufer).
 * Wird von Zeichenfläche, Miniaturen und später vom Export verwendet.
 */
export function drawSlide(ctx: CanvasRenderingContext2D, slide: Slide, opts: DrawOptions = {}) {
  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
  ctx.beginPath()
  ctx.rect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
  ctx.clip()
  if (opts.background !== false) drawBackground(ctx, slide.background)
  for (const layer of slide.layers) {
    if (!layer.visible) continue
    const elements = opts.override?.layerId === layer.id ? opts.override.elements : layer.elements
    for (const el of elements) if (el.id !== opts.hideId) drawElement(ctx, el)
  }
  ctx.restore()
}

/** Muster unter allen Ebenen: kariert, Punkte oder Linien im festen Abstand */
export function drawBackground(ctx: CanvasRenderingContext2D, bg: Background) {
  if (bg === 'white') return
  ctx.save()
  const g = GRID_SPACING
  if (bg === 'dots') {
    ctx.fillStyle = '#c3c8d1'
    ctx.beginPath()
    for (let y = g; y < SLIDE_HEIGHT; y += g) {
      for (let x = g; x < SLIDE_WIDTH; x += g) {
        ctx.moveTo(x + 2.5, y)
        ctx.arc(x, y, 2.5, 0, Math.PI * 2)
      }
    }
    ctx.fill()
  } else {
    ctx.strokeStyle = PATTERN_COLOR
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (let y = g; y < SLIDE_HEIGHT; y += g) {
      ctx.moveTo(0, y)
      ctx.lineTo(SLIDE_WIDTH, y)
    }
    if (bg === 'grid') {
      for (let x = g; x < SLIDE_WIDTH; x += g) {
        ctx.moveTo(x, 0)
        ctx.lineTo(x, SLIDE_HEIGHT)
      }
    }
    ctx.stroke()
  }
  ctx.restore()
}

export function drawElement(ctx: CanvasRenderingContext2D, el: SlideElement) {
  if (el.type === 'stroke') drawStroke(ctx, el)
  else if (el.type === 'shape') drawShape(ctx, el)
  else if (el.type === 'text') drawText(ctx, el)
  else drawImage(ctx, el)
}

function drawImage(ctx: CanvasRenderingContext2D, el: ImageElement) {
  ctx.save()
  ctx.translate(el.x, el.y)
  if (el.rotation) ctx.rotate(el.rotation)
  const bmp = getBitmap(el.imageId)
  if (bmp) {
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, el.width, el.height)
  } else {
    // Bild lädt noch (oder fehlt): Platzhalter
    ctx.fillStyle = '#eceef2'
    ctx.fillRect(0, 0, el.width, el.height)
    ctx.strokeStyle = '#c3c8d1'
    ctx.lineWidth = 2
    ctx.strokeRect(0, 0, el.width, el.height)
  }
  ctx.restore()
}

/** Vorschaubild einer Slide in gegebener Breite. Bilder müssen geladen sein (ensureSlideImages). */
export function renderThumbnail(slide: Slide, width: number, dpr = 1): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.round(width * dpr)
  c.height = Math.round(((width * SLIDE_HEIGHT) / SLIDE_WIDTH) * dpr)
  const ctx = c.getContext('2d')!
  const scale = c.width / SLIDE_WIDTH
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  drawSlide(ctx, slide)
  return c
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/jpeg', quality = 0.85): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Bild konnte nicht erzeugt werden'))), type, quality),
  )
}
