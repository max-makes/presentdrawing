import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide } from '../model/types'
import { drawSlide } from '../render/slideRender'
import { ensureSlideImages } from '../storage/images'

/** Mindeststrecke einer Wischbewegung in CSS-Pixeln */
const SWIPE = 60
/** Bewegung, die noch als Antippen gilt */
const TAP_MOVE = 12
const BADGE_MS = 1500

/**
 * Vollbild-Präsentation: die Slide füllt den Bildschirm, Rand schwarz.
 * Weiter/zurück per Wischen oder Tippen auf die rechte/linke Hälfte, Beenden per X oder Wischen nach unten.
 * Gezeichnet wird nur der Inhalt (keine ausgeblendeten Ebenen, keine Auswahl, keine Werkzeuge).
 */
export default function Presenter({ slides, start, onExit }: { slides: Slide[]; start: number; onExit(): void }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [index, setIndex] = useState(() => Math.max(0, Math.min(start, slides.length - 1)))
  const [size, setSize] = useState({ w: 0, h: 0, dpr: 1 })
  const [badge, setBadge] = useState(true)
  const down = useRef<{ id: number; x: number; y: number } | null>(null)
  const pointers = useRef(new Set<number>())
  const exitRef = useRef(onExit)
  exitRef.current = onExit

  const go = (delta: number) => setIndex((i) => Math.max(0, Math.min(slides.length - 1, i + delta)))

  // Anzeige „Slide 3 / 12“ kurz einblenden
  useEffect(() => {
    setBadge(true)
    const t = setTimeout(() => setBadge(false), BADGE_MS)
    return () => clearTimeout(t)
  }, [index])

  // Größe verfolgen (Drehen des iPad, Vollbild)
  useLayoutEffect(() => {
    const el = rootRef.current!
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      setSize({ w: r.width, h: r.height, dpr: window.devicePixelRatio || 1 })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Zeichnen, sobald die Bilder der Slide geladen sind; Nachbarn vorladen
  useEffect(() => {
    const slide = slides[index]
    const canvas = canvasRef.current
    if (!slide || !canvas || !size.w) return
    let cancelled = false
    void ensureSlideImages(slide).then(() => {
      if (cancelled) return
      canvas.width = Math.round(size.w * size.dpr)
      canvas.height = Math.round(size.h * size.dpr)
      const ctx = canvas.getContext('2d')!
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const scale = Math.min(canvas.width / SLIDE_WIDTH, canvas.height / SLIDE_HEIGHT)
      const x = (canvas.width - SLIDE_WIDTH * scale) / 2
      const y = (canvas.height - SLIDE_HEIGHT * scale) / 2
      ctx.setTransform(scale, 0, 0, scale, x, y)
      drawSlide(ctx, slide)
      for (const n of [slides[index + 1], slides[index - 1]]) if (n) void ensureSlideImages(n)
    })
    return () => {
      cancelled = true
    }
  }, [index, size, slides])

  // Vollbild (wo der Browser es erlaubt; als Home-Bildschirm-App ist die Seite ohnehin bildschirmfüllend)
  useEffect(() => {
    const el = rootRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null
    let entered = false
    try {
      const p = el?.requestFullscreen?.() ?? el?.webkitRequestFullscreen?.()
      if (p instanceof Promise) p.then(() => (entered = true)).catch(() => {})
    } catch {
      // nicht unterstützt
    }
    const onChange = () => {
      // Vollbild mit Esc o. Ä. verlassen → Präsentation beenden
      if (entered && !document.fullscreenElement) exitRef.current()
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [])

  // Tastatur (Computer, Tastatur am iPad, Präsentations-Fernbedienung)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) go(1)
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) go(-1)
      else if (e.key === 'Home') setIndex(0)
      else if (e.key === 'End') setIndex(slides.length - 1)
      else if (e.key === 'Escape') exitRef.current()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [slides.length])

  // iOS: Seitenzoom und Scrollen unterdrücken
  useEffect(() => {
    const el = rootRef.current!
    const prevent = (e: Event) => e.preventDefault()
    el.addEventListener('touchmove', prevent, { passive: false })
    el.addEventListener('touchstart', prevent, { passive: false })
    return () => {
      el.removeEventListener('touchmove', prevent)
      el.removeEventListener('touchstart', prevent)
    }
  }, [])

  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.add(e.pointerId)
    // Mehrere Finger: keine Navigation
    down.current = pointers.current.size === 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null
  }
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    const d = down.current
    if (!d || d.id !== e.pointerId) return
    down.current = null
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (dy > SWIPE && dy > Math.abs(dx)) onExit()
    else if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1)
    else if (Math.hypot(dx, dy) <= TAP_MOVE) {
      const r = rootRef.current!.getBoundingClientRect()
      go(e.clientX - r.left > r.width / 2 ? 1 : -1)
    }
  }
  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    down.current = null
  }

  return (
    <div
      ref={rootRef}
      className="presenter"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvasRef} />
      <div className={`presenter-badge ${badge ? 'visible' : ''}`} aria-live="polite">
        Slide {index + 1} / {slides.length}
      </div>
      <button
        className="presenter-close"
        aria-label="Präsentation beenden"
        // Abheben statt Klick: touchstart wird unterdrückt, daher meldet iOS keinen Klick
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => {
          e.stopPropagation()
          onExit()
        }}
      >
        ×
      </button>
    </div>
  )
}
