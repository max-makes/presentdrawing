import { drawShape, drawStroke } from '../canvas/strokeRender'
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide, type SlideElement } from '../model/types'

/**
 * Zeichnet den Inhalt einer Slide in Slide-Einheiten (Transformation setzt der Aufrufer).
 * Wird von Zeichenfläche, Miniaturen und später vom Export verwendet.
 */
export function drawSlide(
  ctx: CanvasRenderingContext2D,
  slide: Slide,
  /** Ersatz-Elementliste für eine Ebene (z. B. Arbeitskopie beim Radieren) */
  override?: { layerId: string; elements: SlideElement[] },
) {
  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
  ctx.beginPath()
  ctx.rect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
  ctx.clip()
  for (const layer of slide.layers) {
    if (!layer.visible) continue
    const elements = override?.layerId === layer.id ? override.elements : layer.elements
    for (const el of elements) drawElement(ctx, el)
  }
  ctx.restore()
}

export function drawElement(ctx: CanvasRenderingContext2D, el: SlideElement) {
  if (el.type === 'stroke') drawStroke(ctx, el)
  else if (el.type === 'shape') drawShape(ctx, el)
}

/** Vorschaubild einer Slide in gegebener Breite. */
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
