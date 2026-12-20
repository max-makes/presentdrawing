import { jsPDF } from 'jspdf'
import { boxPoint } from '../canvas/shapeGeometry'
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Presentation, type Slide, type TextBox } from '../model/types'
import { GRID_SPACING } from '../render/slideRender'
import { layoutText } from '../render/textLayout'
import {
  imageData, nextFrame, prepareSlides, rasterize, slideItems, type ExportOptions, type ExportProgress,
} from './exportCommon'

/** 1 Slide-Einheit = 0,5 pt → Seite 960 × 540 pt (16:9) */
const K = 0.5

/**
 * PDF: eine Seite pro Slide. Zeichnungen und Text als hochaufgelöste Bilder (Darstellung wie in der App),
 * Bilder unverändert eingebettet, Hintergrundmuster als Vektorlinien.
 * Der Text jeder Textbox liegt zusätzlich unsichtbar darüber – so ist er auswähl- und durchsuchbar.
 */
export async function exportPdf(p: Presentation, opts: ExportOptions, progress: ExportProgress): Promise<Blob> {
  await prepareSlides(p.slides)
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [SLIDE_WIDTH * K, SLIDE_HEIGHT * K], compress: true })
  pdf.setProperties({ title: p.title, creator: 'Presentdrawing' })
  for (let i = 0; i < p.slides.length; i++) {
    progress(i, p.slides.length)
    await nextFrame()
    if (i > 0) pdf.addPage([SLIDE_WIDTH * K, SLIDE_HEIGHT * K], 'landscape')
    await drawPage(pdf, p.slides[i], opts)
  }
  progress(p.slides.length, p.slides.length)
  return pdf.output('blob')
}

async function drawPage(pdf: jsPDF, slide: Slide, opts: ExportOptions) {
  if (opts.background) drawPattern(pdf, slide)
  // Bilder nativ einbetten, solange sie nicht gedreht sind; sonst mit der Zeichnung rastern
  const items = slideItems(slide, (el) => el.type === 'image' && !el.rotation)
  const texts: TextBox[] = []
  for (const item of items) {
    if (item.kind === 'raster') {
      for (const el of item.elements) if (el.type === 'text') texts.push(el)
      const r = await rasterize(item.elements)
      if (r) pdf.addImage(r.png, 'PNG', r.x * K, r.y * K, r.w * K, r.h * K, undefined, 'FAST')
    } else if (item.kind === 'image') {
      const img = await imageData(item.el.imageId)
      if (!img) continue
      const el = item.el
      // Alias = Bild-id: dasselbe Bild wird nur einmal in die Datei geschrieben
      pdf.addImage(img.data, img.type === 'image/png' ? 'PNG' : 'JPEG', el.x * K, el.y * K, el.width * K, el.height * K, el.imageId, 'FAST')
    }
  }
  for (const tb of texts) invisibleText(pdf, tb)
}

function drawPattern(pdf: jsPDF, slide: Slide) {
  const bg = slide.background
  if (bg === 'white') return
  const g = GRID_SPACING
  if (bg === 'dots') {
    pdf.setFillColor(195, 200, 209)
    for (let y = g; y < SLIDE_HEIGHT; y += g) for (let x = g; x < SLIDE_WIDTH; x += g) pdf.circle(x * K, y * K, 2.5 * K, 'F')
    return
  }
  pdf.setDrawColor(213, 217, 224)
  pdf.setLineWidth(1.5 * K)
  for (let y = g; y < SLIDE_HEIGHT; y += g) pdf.line(0, y * K, SLIDE_WIDTH * K, y * K)
  if (bg === 'grid') for (let x = g; x < SLIDE_WIDTH; x += g) pdf.line(x * K, 0, x * K, SLIDE_HEIGHT * K)
}

/** Unsichtbarer Text über dem Bild der Textbox, Zeile für Zeile auf dieselbe Breite gestreckt */
function invisibleText(pdf: jsPDF, tb: TextBox) {
  const { lines, widths, lineHeight } = layoutText(tb)
  pdf.setFont('helvetica', tb.bold && tb.italic ? 'bolditalic' : tb.bold ? 'bold' : tb.italic ? 'italic' : 'normal')
  pdf.setFontSize(tb.fontSize * K)
  const angle = (-tb.rotation * 180) / Math.PI
  lines.forEach((raw, i) => {
    const line = raw.trimEnd()
    if (!line) return
    const lineW = widths[i]
    const lx = tb.align === 'left' ? 0 : tb.align === 'center' ? (tb.width - lineW) / 2 : tb.width - lineW
    const p = boxPoint(tb, lx, (i + 0.5) * lineHeight)
    const pdfW = pdf.getTextWidth(line)
    pdf.text(line, p.x * K, p.y * K, {
      renderingMode: 'invisible',
      baseline: 'middle',
      angle: angle || undefined,
      horizontalScale: pdfW > 0 ? (lineW * K) / pdfW : 1,
    })
  })
}
