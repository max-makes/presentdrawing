import { defaultActiveLayer, newPresentation, newSlide } from '../model/factory'
import { newId, type Presentation, type Slide, type TextBox } from '../model/types'
import { callTool, type AiUsage } from './client'
import system from './prompts/gliederung.md?raw'
import type { JsonSchema } from './schema'

/** Gliederung erzeugen: Thema → Liste von Slide-Titeln */
export interface OutlineRequest {
  topic: string
  keywords: string
  audience: string
  count: number
}

export interface Outline {
  titel: string
  slides: { titel: string }[]
}

export const OUTLINE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    titel: { type: 'string', description: 'Titel der Präsentation', maxLength: 200 },
    slides: {
      type: 'array',
      minItems: 1,
      maxItems: 40,
      items: {
        type: 'object',
        properties: { titel: { type: 'string', description: 'Titel der Slide', maxLength: 200 } },
        required: ['titel'],
        additionalProperties: false,
      },
    },
  },
  required: ['titel', 'slides'],
  additionalProperties: false,
}

export async function generateOutline(req: OutlineRequest, signal: AbortSignal): Promise<{ data: Outline; usage: AiUsage }> {
  const lines = [
    `Thema: ${req.topic}`,
    req.keywords.trim() ? `Stichworte: ${req.keywords}` : 'Stichworte: keine',
    req.audience.trim() ? `Zielgruppe: ${req.audience}` : 'Zielgruppe: nicht angegeben',
    `Gewünschte Anzahl Slides: ${req.count}`,
  ]
  const r = await callTool<Outline>({
    system,
    content: [{ type: 'text', text: lines.join('\n') }],
    tool: { name: 'gliederung', description: 'Gibt die Gliederung der Präsentation zurück.', schema: OUTLINE_SCHEMA },
    signal,
  })
  const slides = r.data.slides.map((s) => ({ titel: s.titel.trim() })).filter((s) => s.titel)
  return { data: { titel: r.data.titel.trim(), slides }, usage: r.usage }
}

/** Titel-Textbox oben auf einer Slide */
export const TITLE_BOX = { x: 120, y: 80, width: 1680, fontSize: 72 }

/** Neue Slides mit je einer Titel-Textbox oben (auf der Ebene „Zeichnung“), Rest leer */
export function outlineSlides(titles: string[], background: Slide['background'] = 'white'): Slide[] {
  return titles.map((title) => {
    const slide = { ...newSlide(), background }
    const layer = defaultActiveLayer(slide)
    const box: TextBox = {
      id: newId(),
      type: 'text',
      x: TITLE_BOX.x,
      y: TITLE_BOX.y,
      width: TITLE_BOX.width,
      rotation: 0,
      text: title,
      fontSize: TITLE_BOX.fontSize,
      color: '#1d1d1f',
      bold: true,
      italic: false,
      align: 'left',
    }
    return { ...slide, layers: slide.layers.map((l) => (l.id === layer.id ? { ...l, elements: [box] } : l)) }
  })
}

/** Neue Präsentation aus einer Gliederung */
export function createOutlinePresentation(title: string, titles: string[]): Presentation {
  return { ...newPresentation(title), slides: outlineSlides(titles) }
}
