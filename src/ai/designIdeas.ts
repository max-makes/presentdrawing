import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide } from '../model/types'
import { callTool, type AiUsage } from './client'
import type { Guide } from './guides'
import { imageBlock, slideImage } from './imaging'
import system from './prompts/gestaltungsideen.md?raw'
import type { JsonSchema } from './schema'

/** Ideen für diese Slide: 3 Vorschläge mit Name, Layout, Zeichenideen und Hilfsrahmen */
export interface DesignIdea {
  name: string
  layout: string
  zeichenideen: string[]
  rahmen: { beschriftung: string; x: number; y: number; breite: number; hoehe: number }[]
}

export const DESIGN_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    vorschlaege: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 80 },
          layout: { type: 'string', maxLength: 600 },
          zeichenideen: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string', maxLength: 200 } },
          rahmen: {
            type: 'array',
            minItems: 1,
            maxItems: 8,
            items: {
              type: 'object',
              properties: {
                beschriftung: { type: 'string', maxLength: 80 },
                x: { type: 'number' },
                y: { type: 'number' },
                breite: { type: 'number' },
                hoehe: { type: 'number' },
              },
              required: ['beschriftung', 'x', 'y', 'breite', 'hoehe'],
              additionalProperties: false,
            },
          },
        },
        required: ['name', 'layout', 'zeichenideen', 'rahmen'],
        additionalProperties: false,
      },
    },
  },
  required: ['vorschlaege'],
  additionalProperties: false,
}

export async function generateDesignIdeas(
  slide: Slide,
  presentationTitle: string,
  slideNumber: number,
  signal: AbortSignal,
): Promise<{ data: DesignIdea[]; usage: AiUsage }> {
  const texts = slide.layers
    .filter((l) => l.visible)
    .flatMap((l) => l.elements)
    .filter((e) => e.type === 'text')
    .map((e) => e.text.trim())
    .filter(Boolean)
  const img = await slideImage(slide)
  const info = [
    `Thema der Präsentation: ${presentationTitle}`,
    `Slide Nr. ${slideNumber}`,
    texts.length ? `Texte auf der Slide:\n${texts.map((t) => `- ${t.replace(/\n/g, ' / ')}`).join('\n')}` : 'Texte auf der Slide: keine',
    'Das Bild zeigt die Slide im aktuellen Zustand (1920 × 1080 Einheiten, verkleinert).',
  ]
  const r = await callTool<{ vorschlaege: DesignIdea[] }>({
    system,
    content: [imageBlock(img), { type: 'text', text: info.join('\n\n') }],
    tool: { name: 'gestaltungsideen', description: 'Gibt genau 3 Gestaltungsvorschläge für die Slide zurück.', schema: DESIGN_SCHEMA },
    signal,
  })
  return { data: r.data.vorschlaege, usage: r.usage }
}

/** Rahmen eines Vorschlags als Hilfsrahmen, auf die Slide begrenzt */
export function ideaGuides(idea: DesignIdea): Guide[] {
  const out: Guide[] = []
  for (const r of idea.rahmen) {
    const x = Math.max(0, Math.min(SLIDE_WIDTH - 20, r.x))
    const y = Math.max(0, Math.min(SLIDE_HEIGHT - 20, r.y))
    const width = Math.max(20, Math.min(SLIDE_WIDTH - x, r.breite))
    const height = Math.max(20, Math.min(SLIDE_HEIGHT - y, r.hoehe))
    out.push({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), label: r.beschriftung })
  }
  return out
}
