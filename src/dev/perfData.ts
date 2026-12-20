import { newPresentation, newSlide } from '../model/factory'
import { newId, type Stroke, type StrokeTool } from '../model/types'
import { canvasToBlob, renderThumbnail } from '../render/slideRender'
import { savePresentation } from '../storage/db'

/**
 * Testpräsentation für den Leistungstest (Abnahme ab Meilenstein 4):
 * 20 Slides mit je 200 Strichen (gemischt Stift, Marker, Bleistift), je 100 Punkte.
 */
export async function createPerformanceTestPresentation(slides = 20, strokesPerSlide = 200) {
  const p = newPresentation(`Leistungstest ${slides} × ${strokesPerSlide}`)
  const tools: StrokeTool[] = ['pen', 'pen', 'pen', 'marker', 'pencil']
  const colors = ['#1d1d1f', '#2f5bea', '#e5484d']
  let seed = 1
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  p.slides = []
  for (let k = 0; k < slides; k++) {
    const slide = newSlide()
    const elements: Stroke[] = []
    for (let j = 0; j < strokesPerSlide; j++) {
      const tool = tools[j % tools.length]
      const x0 = rnd() * 1700
      const y0 = rnd() * 1000
      const points = []
      for (let i = 0; i < 100; i++) {
        points.push({
          x: x0 + i * 2,
          y: y0 + Math.sin(i / 8 + j) * 20,
          p: 0.3 + 0.5 * rnd(),
          tx: tool === 'pencil' ? 40 : 0,
          ty: 0,
          t: i * 8,
        })
      }
      elements.push({
        id: newId(),
        type: 'stroke',
        tool,
        color: colors[j % colors.length],
        width: tool === 'marker' ? 28 : tool === 'pencil' ? 6 : 8,
        opacity: tool === 'marker' ? 0.4 : 1,
        points,
      })
    }
    slide.layers[1] = { ...slide.layers[1], elements }
    p.slides.push(slide)
  }
  await savePresentation(p, await canvasToBlob(renderThumbnail(p.slides[0], 384)))
  return p
}
