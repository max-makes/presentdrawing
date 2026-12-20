import { useEffect, useRef } from 'react'
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide } from '../model/types'
import { renderThumbnail } from '../render/slideRender'
import { ensureSlideImages, slideImagesReady } from '../storage/images'

const THUMB_W = 160
const cache = new WeakMap<Slide, HTMLCanvasElement>()

/** Miniaturen nacheinander erzeugen (eine pro Bild), damit die Oberfläche flüssig bleibt. */
const queue: (() => void)[] = []
let scheduled = false
function enqueue(job: () => void) {
  queue.push(job)
  if (scheduled) return
  scheduled = true
  const run = () => {
    const next = queue.shift()
    next?.()
    if (queue.length) requestAnimationFrame(run)
    else scheduled = false
  }
  requestAnimationFrame(run)
}

export default function SlideThumb({ slide }: { slide: Slide }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    const paint = (src: HTMLCanvasElement) => {
      const c = ref.current
      if (!c || cancelled) return
      c.width = src.width
      c.height = src.height
      c.getContext('2d')!.drawImage(src, 0, 0)
    }
    const cached = cache.get(slide)
    if (cached) paint(cached)
    else {
      const job = () =>
        enqueue(() => {
          if (cancelled) return
          const src = renderThumbnail(slide, THUMB_W, Math.min(2, window.devicePixelRatio || 1))
          cache.set(slide, src)
          paint(src)
        })
      // Erst zeichnen, wenn die Bilder der Slide geladen sind
      if (slideImagesReady(slide)) job()
      else void ensureSlideImages(slide).then(job)
    }
    return () => {
      cancelled = true
    }
  }, [slide])

  return <canvas ref={ref} className="thumb-canvas" width={THUMB_W} height={(THUMB_W * SLIDE_HEIGHT) / SLIDE_WIDTH} />
}
