import PptxGenJS from 'pptxgenjs'
import { SLIDE_WIDTH, type Presentation, type TextBox } from '../model/types'
import { TEXT_LINE_HEIGHT, textHeight } from '../render/textLayout'
import {
  bytesToBase64, centeredBox, imageData, nextFrame, patternPng, prepareSlides, rasterize, slideItems,
  type ExportOptions, type ExportProgress,
} from './exportCommon'

/** Breitbild-Folie 13,333 × 7,5 Zoll (16:9) */
const SLIDE_W_IN = 13.333
const SLIDE_H_IN = 7.5
/** Slide-Einheiten → Zoll */
const IN = SLIDE_W_IN / SLIDE_WIDTH
/** Slide-Einheiten → Punkt (1 Einheit = 0,5 pt) */
const PT = (SLIDE_W_IN * 72) / SLIDE_WIDTH
/** Schrift für Textfelder (iPad/Mac: vorhanden; PowerPoint unter Windows ersetzt sie durch eine ähnliche) */
const FONT = 'Helvetica Neue'

/**
 * PowerPoint: eine Folie pro Slide. Textboxen werden bearbeitbare Textfelder, Bilder bleiben Bilder,
 * Striche und Formen kommen pro Ebene (und Stapelfolge) als transparentes Bild in hoher Auflösung.
 */
export async function exportPptx(p: Presentation, opts: ExportOptions, progress: ExportProgress): Promise<Blob> {
  await prepareSlides(p.slides)
  const pptx = new PptxGenJS()
  pptx.defineLayout({ name: 'PRESENTDRAWING', width: SLIDE_W_IN, height: SLIDE_H_IN })
  pptx.layout = 'PRESENTDRAWING'
  pptx.title = p.title
  pptx.company = 'Presentdrawing'

  for (let i = 0; i < p.slides.length; i++) {
    progress(i, p.slides.length)
    await nextFrame()
    const slide = p.slides[i]
    const ps = pptx.addSlide()
    const pattern = opts.background ? await patternPng(slide) : null
    ps.background = pattern ? { data: `image/png;base64,${bytesToBase64(pattern)}` } : { color: 'FFFFFF' }

    for (const item of slideItems(slide, (el) => el.type === 'image' || el.type === 'text')) {
      if (item.kind === 'raster') {
        const r = await rasterize(item.elements)
        if (r) ps.addImage({ data: `image/png;base64,${bytesToBase64(r.png)}`, x: r.x * IN, y: r.y * IN, w: r.w * IN, h: r.h * IN })
      } else if (item.kind === 'image') {
        const img = await imageData(item.el.imageId)
        if (!img) continue
        const b = centeredBox(item.el)
        ps.addImage({
          data: `${img.type};base64,${bytesToBase64(img.data)}`,
          x: b.x * IN, y: b.y * IN, w: b.w * IN, h: b.h * IN,
          rotate: b.deg || undefined,
        })
      } else {
        addText(ps, item.el)
      }
    }
  }
  progress(p.slides.length, p.slides.length)
  return (await pptx.write({ outputType: 'blob', compression: true })) as Blob
}

function addText(ps: PptxGenJS.Slide, tb: TextBox) {
  if (!tb.text.trim()) return
  const b = centeredBox(tb)
  // Etwas Reserve in der Höhe: die Ersatzschrift kann breiter laufen als die Systemschrift
  const h = Math.max(b.h, textHeight(tb)) + tb.fontSize * 0.25
  ps.addText(tb.text, {
    x: b.x * IN,
    y: b.y * IN,
    w: b.w * IN,
    h: h * IN,
    rotate: b.deg || undefined,
    fontFace: FONT,
    fontSize: Math.round(tb.fontSize * PT * 10) / 10,
    color: tb.color.replace('#', '').toUpperCase(),
    bold: tb.bold,
    italic: tb.italic,
    align: tb.align,
    valign: 'top',
    margin: 0,
    lineSpacing: Math.round(tb.fontSize * TEXT_LINE_HEIGHT * PT * 10) / 10,
    fit: 'none',
    wrap: true,
  })
}
