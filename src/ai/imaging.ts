import { elementBounds } from '../canvas/shapeGeometry'
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide, type SlideElement } from '../model/types'
import { drawElement, renderThumbnail } from '../render/slideRender'
import { ensureSlideImages } from '../storage/images'

/** Bild für Claude: base64-PNG ohne „data:“-Präfix */
export interface AiImage {
  base64: string
  /** Ausschnitt in Slide-Einheiten */
  x: number
  y: number
  w: number
  h: number
  /** Pixel je Slide-Einheit */
  scale: number
}

function toBase64Png(c: HTMLCanvasElement) {
  const url = c.toDataURL('image/png')
  c.width = 0
  c.height = 0
  return url.slice(url.indexOf(',') + 1)
}

/** Umgebendes Rechteck mehrerer Elemente in Slide-Einheiten */
export function boundsOfElements(elements: SlideElement[]) {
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
  return { minX, minY, maxX, maxY }
}

/**
 * Ausgewählte Elemente auf weißem Grund, mit etwas Rand. Die lange Kante hat höchstens maxEdge Pixel
 * (Claude verkleinert größere Bilder ohnehin), kleine Auswahlen werden bis zu 2× vergrößert.
 */
export function selectionImage(elements: SlideElement[], maxEdge = 1200, pad = 24): AiImage {
  const b = boundsOfElements(elements)
  const x = Math.floor(b.minX - pad)
  const y = Math.floor(b.minY - pad)
  const w = Math.ceil(b.maxX + pad) - x
  const h = Math.ceil(b.maxY + pad) - y
  const scale = Math.min(2, maxEdge / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * scale))
  c.height = Math.max(1, Math.round(h * scale))
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.setTransform(scale, 0, 0, scale, -x * scale, -y * scale)
  for (const el of elements) drawElement(ctx, el)
  return { base64: toBase64Png(c), x, y, w, h, scale }
}

/** Ganze Slide als Bild (für Gestaltungsideen), 1280 px breit */
export async function slideImage(slide: Slide, width = 1280): Promise<AiImage> {
  await ensureSlideImages(slide)
  const c = renderThumbnail(slide, width)
  return { base64: toBase64Png(c), x: 0, y: 0, w: SLIDE_WIDTH, h: SLIDE_HEIGHT, scale: width / SLIDE_WIDTH }
}

export function imageBlock(img: AiImage) {
  return { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data: img.base64 } }
}
