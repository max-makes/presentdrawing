import { isDrawn, newId, type DrawnElement, type SlideElement, type TextBox } from '../model/types'
import { TEXT_LINE_HEIGHT, layoutText } from '../render/textLayout'
import { AiError, callTool, type AiUsage } from './client'
import { boundsOfElements, imageBlock, selectionImage } from './imaging'
import system from './prompts/handschrift.md?raw'
import type { JsonSchema } from './schema'

/** Text aus Handschrift: Ausschnitt als Bild → Textbox an gleicher Stelle */
export const HANDWRITING_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'Erkannter Text; jede geschriebene Zeile eine eigene Zeile (\\n)', maxLength: 5000 },
  },
  required: ['text'],
  additionalProperties: false,
}

export interface HandwritingResult {
  text: string
  /** Fertige Textbox an der Stelle der Striche */
  box: TextBox
  /** Ersetzte Elemente (alle gezeichneten der Auswahl) */
  replaces: string[]
}

export async function recognizeHandwriting(
  elements: SlideElement[],
  signal: AbortSignal,
): Promise<{ data: HandwritingResult; usage: AiUsage }> {
  const drawn = elements.filter(isDrawn)
  if (drawn.length === 0) throw new AiError('Die Auswahl enthält keine Striche.')
  const img = selectionImage(drawn)
  const r = await callTool<{ text: string }>({
    system,
    content: [imageBlock(img), { type: 'text', text: 'Bitte lies die Handschrift auf diesem Bild.' }],
    tool: { name: 'handschrift', description: 'Gibt den erkannten Text zurück.', schema: HANDWRITING_SCHEMA },
    signal,
  })
  const text = r.data.text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim()
  if (!text) throw new AiError('Claude hat in der Auswahl keine Schrift erkannt. An der Slide wurde nichts verändert.')
  return { data: { text, box: textBoxFor(text, drawn), replaces: drawn.map((e) => e.id) }, usage: r.usage }
}

/** Häufigste Farbe der Striche */
function mainColor(drawn: DrawnElement[]) {
  const count = new Map<string, number>()
  for (const el of drawn) {
    const n = el.type === 'stroke' ? el.points.length : 10
    count.set(el.color, (count.get(el.color) ?? 0) + n)
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '#1d1d1f'
}

/**
 * Textbox über den Strichen: Schriftgröße aus der Schreibhöhe (Höhe der Schrift ÷ Zeilen),
 * Breite so, dass die erkannten Zeilen nicht zusätzlich umbrechen.
 */
export function textBoxFor(text: string, drawn: DrawnElement[]): TextBox {
  const b = boundsOfElements(drawn)
  const lines = text.split('\n').length
  const height = b.maxY - b.minY
  // n Zeilen Schrift: n × Schriftgröße plus (n − 1) Zeilenabstände (Zeilenhöhe 1,25)
  const fontSize = Math.round(Math.max(16, Math.min(240, height / (lines * TEXT_LINE_HEIGHT - (TEXT_LINE_HEIGHT - 1)))))
  const box: TextBox = {
    id: newId(),
    type: 'text',
    x: Math.round(b.minX),
    y: Math.round(b.minY),
    width: Math.max(80, Math.round(b.maxX - b.minX)),
    rotation: 0,
    text,
    fontSize,
    color: mainColor(drawn),
    bold: false,
    italic: false,
    align: 'left',
  }
  // Breiteste Zeile messen (ohne Umbruch) und die Box notfalls verbreitern
  const widest = Math.max(...layoutText({ ...box, width: 100000 }).widths)
  box.width = Math.max(box.width, Math.ceil(widest + fontSize * 0.2))
  // Auf der Slide halten
  box.width = Math.min(box.width, 1920 - Math.max(0, box.x))
  return box
}
