import type { TextBox } from '../model/types'

/** Systemschrift des Geräts (iPad: San Francisco) – gleich für Zeichenfläche und Eingabefeld */
export const TEXT_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
/** Zeilenhöhe relativ zur Schriftgröße */
export const TEXT_LINE_HEIGHT = 1.25

export function textFont(tb: Pick<TextBox, 'fontSize' | 'bold' | 'italic'>, size = tb.fontSize) {
  return `${tb.italic ? 'italic ' : ''}${tb.bold ? '700' : '400'} ${size}px ${TEXT_FONT_FAMILY}`
}

export interface TextLayout {
  lines: string[]
  /** Breite jeder Zeile */
  widths: number[]
  lineHeight: number
  height: number
}

let measureCtx: CanvasRenderingContext2D | null = null
function measurer() {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!
  return measureCtx
}

const cache = new WeakMap<TextBox, TextLayout>()

/** Zeilenumbruch wie im Eingabefeld: an Leerzeichen, zu lange Wörter zeichenweise. */
export function layoutText(tb: TextBox): TextLayout {
  const hit = cache.get(tb)
  if (hit) return hit
  const ctx = measurer()
  ctx.font = textFont(tb)
  const maxW = Math.max(1, tb.width)
  const lines: string[] = []
  const widths: number[] = []
  const push = (line: string) => {
    lines.push(line)
    widths.push(ctx.measureText(line).width)
  }
  const fits = (t: string) => ctx.measureText(t).width <= maxW
  for (const para of tb.text.split('\n')) {
    let line = ''
    for (const token of para.split(/(\s+)/)) {
      if (!token) continue
      // Leerzeichen dürfen über den Rand hängen (wie im Eingabefeld)
      if (/^\s+$/.test(token) || fits(line + token)) {
        line += token
        continue
      }
      if (line.trim()) push(line.replace(/\s+$/, ''))
      line = ''
      if (fits(token)) {
        line = token
        continue
      }
      // Ein Wort allein ist zu breit: zeichenweise umbrechen
      for (const ch of token) {
        if (line && !fits(line + ch)) {
          push(line)
          line = ch
        } else line += ch
      }
    }
    push(line)
  }
  const lineHeight = tb.fontSize * TEXT_LINE_HEIGHT
  const layout = { lines, widths, lineHeight, height: Math.max(1, lines.length) * lineHeight }
  cache.set(tb, layout)
  return layout
}

/** Höhe der Textbox in Slide-Einheiten */
export function textHeight(tb: TextBox) {
  return layoutText(tb).height
}

export function drawText(ctx: CanvasRenderingContext2D, tb: TextBox) {
  const { lines, lineHeight } = layoutText(tb)
  ctx.save()
  ctx.translate(tb.x, tb.y)
  if (tb.rotation) ctx.rotate(tb.rotation)
  ctx.font = textFont(tb)
  ctx.fillStyle = tb.color
  ctx.textBaseline = 'middle'
  ctx.textAlign = tb.align
  const x = tb.align === 'left' ? 0 : tb.align === 'center' ? tb.width / 2 : tb.width
  lines.forEach((line, i) => ctx.fillText(line.trimEnd(), x, (i + 0.5) * lineHeight))
  ctx.restore()
}
