import { useEffect, useLayoutEffect, useRef } from 'react'
import { SLIDE_HEIGHT, SLIDE_WIDTH, newId, type Slide, type SlideElement, type Stroke, type StrokePoint } from '../model/types'
import { drawElement, drawSlide } from '../render/slideRender'
import type { ActiveTool } from '../editor/tools'
import { MARKER_OPACITY } from '../editor/tools'
import { erasePartial, eraseWholeStrokes } from './erase'
import { drawLiveStroke } from './strokeRender'

/** Abbildung Slide-Einheiten → CSS-Pixel: screen = slide * scale + offset */
interface View {
  scale: number
  x: number
  y: number
}

interface Props {
  slide: Slide
  /** Ebene, auf der gezeichnet und radiert wird */
  activeLayerId: string
  tool: ActiveTool
  onStrokeEnd(stroke: Stroke): void
  /** Neue Elementliste der aktiven Ebene nach dem Radieren (ein Rückgängig-Schritt) */
  onLayerReplace(elements: SlideElement[]): void
  onUndo(): void
  onRedo(): void
  /** Wird erhöht, um die Slide neu einzupassen. */
  fitRequest: number
}

interface TouchInfo {
  x: number
  y: number
  startX: number
  startY: number
  /** Berührung, die während des Zeichnens entstand (Handballen) – wird ignoriert. */
  ignored: boolean
}

interface Pinch {
  startDist: number
  /** Slide-Punkt unter dem Mittelpunkt der Finger bei Gestenbeginn */
  anchorX: number
  anchorY: number
  startScale: number
}

interface Tap {
  startTime: number
  maxFingers: number
  moved: boolean
}

const MIN_SCALE = 0.1
const MAX_SCALE = 8
const TAP_MAX_MS = 350
const TAP_MAX_MOVE = 12
const FIT_MARGIN = 24

function opacityOf(tool: ActiveTool) {
  return tool.id === 'marker' ? MARKER_OPACITY : 1
}

/** Was zuletzt auf die Basis-Ebene gezeichnet wurde – für schnelles Nachzeichnen. */
interface Rendered {
  slide: Slide
  view: View
  w: number
  h: number
}

export default function SlideCanvas({
  slide,
  activeLayerId,
  tool,
  onStrokeEnd,
  onLayerReplace,
  onUndo,
  onRedo,
  fitRequest,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<HTMLCanvasElement>(null)

  // Veränderlicher Zustand außerhalb von React, damit Zeichnen keine Re-Renders auslöst.
  const s = useRef({
    view: { scale: 1, x: 0, y: 0 } as View,
    fitted: true,
    size: { w: 0, h: 0, dpr: 1 },
    slide,
    activeLayerId,
    tool,
    callbacks: { onStrokeEnd, onLayerReplace, onUndo, onRedo },
    rendered: null as Rendered | null,
    /** Zwischenbild während Zoom/Verschieben: Basis-Ebene wird nur skaliert, nicht neu gezeichnet */
    snapshot: null as { canvas: HTMLCanvasElement; view: View } | null,
    gesture: false,
    wheelTimer: 0,
    /** Werkzeug des laufenden Strichs (bleibt bis zum Absetzen gleich) */
    strokeTool: tool,
    /** Arbeitskopie während des Radierens */
    working: null as SlideElement[] | null,
    eraserPos: null as { x: number; y: number } | null,
    // aktiver Strich
    penId: -1,
    penStart: 0,
    points: [] as StrokePoint[],
    hover: null as { x: number; y: number } | null,
    // Finger
    touches: new Map<number, TouchInfo>(),
    pinch: null as Pinch | null,
    tap: null as Tap | null,
    // Zeichnen planen
    baseDirty: true,
    liveDirty: true,
    frame: 0,
  }).current

  s.slide = slide
  s.activeLayerId = activeLayerId
  s.tool = tool
  s.callbacks = { onStrokeEnd, onLayerReplace, onUndo, onRedo }

  const activeElements = () => s.slide.layers.find((l) => l.id === s.activeLayerId)?.elements ?? []

  // ---------- Darstellung ----------

  const schedule = () => {
    if (s.frame) return
    s.frame = requestAnimationFrame(() => {
      s.frame = 0
      if (s.baseDirty) renderBase()
      if (s.liveDirty) renderLive()
    })
  }

  const applyView = (ctx: CanvasRenderingContext2D) => {
    const { dpr } = s.size
    const { scale, x, y } = s.view
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * x, dpr * y)
  }

  const sameView = (a: View, b: View) => a.scale === b.scale && a.x === b.x && a.y === b.y

  /**
   * Nur neu hinzugekommene Elemente obendrauf zeichnen? Möglich, wenn dieselbe Slide in derselben
   * Ansicht schon gezeichnet ist, nur die aktive Ebene am Ende gewachsen ist und darüber nichts liegt.
   */
  const appendedElements = (prev: Slide, cur: Slide): SlideElement[] | null => {
    if (prev.id !== cur.id || prev.layers.length !== cur.layers.length || prev.background !== cur.background) return null
    let added: SlideElement[] | null = null
    let aboveHasContent = false
    for (let i = cur.layers.length - 1; i >= 0; i--) {
      const a = prev.layers[i]
      const b = cur.layers[i]
      if (a === b) {
        if (added === null && b.visible && b.elements.length) aboveHasContent = true
        continue
      }
      if (added !== null || a.id !== b.id || a.visible !== b.visible || !b.visible) return null
      const n = a.elements.length
      if (b.elements.length <= n || (n > 0 && b.elements[n - 1] !== a.elements[n - 1]) || b.elements[0] !== a.elements[0] && n > 0) return null
      if (aboveHasContent) return null
      added = b.elements.slice(n)
    }
    return added
  }

  const renderBase = () => {
    s.baseDirty = false
    const canvas = baseRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { dpr } = s.size

    // Während Zoom/Verschieben: Zwischenbild skalieren statt alle Striche neu zu zeichnen
    if (s.gesture && s.snapshot) {
      const v0 = s.snapshot.view
      const k = s.view.scale / v0.scale
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = '#e8e8ed'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(k, 0, 0, k, dpr * (s.view.x - v0.x * k), dpr * (s.view.y - v0.y * k))
      ctx.drawImage(s.snapshot.canvas, 0, 0)
      s.rendered = null
      return
    }

    const override = s.working ? { layerId: s.activeLayerId, elements: s.working } : undefined
    const r = s.rendered
    if (!override && r && r.w === canvas.width && r.h === canvas.height && sameView(r.view, s.view)) {
      if (r.slide === s.slide) return
      const added = appendedElements(r.slide, s.slide)
      if (added) {
        applyView(ctx)
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
        ctx.clip()
        for (const el of added) drawElement(ctx, el)
        ctx.restore()
        s.rendered = { ...r, slide: s.slide }
        return
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#e8e8ed'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    applyView(ctx)
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.18)'
    ctx.shadowBlur = 12 * dpr
    ctx.shadowOffsetY = 2 * dpr
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
    ctx.restore()

    drawSlide(ctx, s.slide, override)
    s.rendered = override ? null : { slide: s.slide, view: { ...s.view }, w: canvas.width, h: canvas.height }
  }

  /** Zwischenbild der Basis-Ebene für eine Zoom-/Verschiebe-Geste anlegen */
  const beginGesture = () => {
    if (s.gesture) return
    const canvas = baseRef.current
    if (!canvas) return
    if (s.baseDirty) renderBase()
    let snap = s.snapshot?.canvas
    if (!snap || snap.width !== canvas.width || snap.height !== canvas.height) {
      snap = document.createElement('canvas')
      snap.width = canvas.width
      snap.height = canvas.height
    }
    snap.getContext('2d')!.drawImage(canvas, 0, 0)
    s.snapshot = { canvas: snap, view: { ...s.view } }
    s.gesture = true
  }

  const endGesture = () => {
    if (!s.gesture) return
    s.gesture = false
    invalidate(true, false)
  }

  const renderLive = () => {
    s.liveDirty = false
    const canvas = liveRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    applyView(ctx)

    const t = s.strokeTool
    // Der Bleistift zeichnet mit „darken“ (siehe strokeRender). Auf der durchsichtigen Vorschau-Ebene
    // gibt es nichts zum Abdunkeln – daher mischt der Browser die Ebene selbst per „darken“ auf die Slide.
    const blend = t.id === 'pencil' && s.points.length > 0 ? 'darken' : 'normal'
    if (canvas.style.mixBlendMode !== blend) canvas.style.mixBlendMode = blend
    if (s.points.length > 0 && t.id !== 'eraser') {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
      ctx.clip()
      drawLiveStroke(ctx, { tool: t.id, color: t.color, width: t.width, opacity: opacityOf(t) }, s.points)
      ctx.restore()
    }
    // Kreis in Strichbreite: beim Radieren und wenn der Pencil schwebt
    const ring = s.eraserPos ?? (s.points.length === 0 ? s.hover : null)
    if (ring) {
      const w = s.penId !== -1 ? t.width : s.tool.width
      ctx.beginPath()
      ctx.arc(ring.x, ring.y, Math.max(w / 2, 2 / s.view.scale), 0, Math.PI * 2)
      ctx.lineWidth = 1.5 / s.view.scale
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'
      ctx.stroke()
      if (s.eraserPos) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)'
        ctx.fill()
      }
    }
  }

  const invalidate = (base = true, live = true) => {
    if (base) s.baseDirty = true
    if (live) s.liveDirty = true
    schedule()
  }

  const fit = () => {
    const { w, h } = s.size
    if (!w || !h) return
    const scale = Math.max(
      MIN_SCALE,
      Math.min((w - FIT_MARGIN * 2) / SLIDE_WIDTH, (h - FIT_MARGIN * 2) / SLIDE_HEIGHT),
    )
    s.view = { scale, x: (w - SLIDE_WIDTH * scale) / 2, y: (h - SLIDE_HEIGHT * scale) / 2 }
    s.fitted = true
    invalidate()
  }

  // Neu zeichnen, wenn sich die Slide ändert (neuer Strich, Rückgängig, Slide-Wechsel)
  useLayoutEffect(() => {
    invalidate(true, false)
  }, [slide])

  useEffect(() => {
    if (fitRequest > 0) fit()
  }, [fitRequest])

  // Größe der Zeichenflächen an den Container anpassen
  useEffect(() => {
    const container = containerRef.current!
    const ro = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      s.size = { w: rect.width, h: rect.height, dpr }
      const base = baseRef.current
      const live = liveRef.current
      // Kann nach dem Verlassen des Editors noch einmal feuern
      if (!base || !live) return
      for (const c of [base, live]) {
        c.width = Math.round(rect.width * dpr)
        c.height = Math.round(rect.height * dpr)
      }
      if (s.fitted) fit()
      else invalidate()
    })
    ro.observe(container)
    return () => ro.disconnect()
  }, [])

  // ---------- Eingabe ----------

  useEffect(() => {
    const el = containerRef.current!

    const toSlide = (clientX: number, clientY: number) => {
      const r = el.getBoundingClientRect()
      return {
        x: (clientX - r.left - s.view.x) / s.view.scale,
        y: (clientY - r.top - s.view.y) / s.view.scale,
      }
    }

    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }

    const makePoint = (e: PointerEvent): StrokePoint => {
      const { x, y } = toSlide(e.clientX, e.clientY)
      // Maus meldet beim Drücken 0,5; ohne Druck (0) einen Mittelwert annehmen
      const p = e.pointerType === 'pen' ? e.pressure : 0.5
      let tx = e.tiltX || 0
      let ty = e.tiltY || 0
      // Safari meldet beim Pencil teils nur altitudeAngle/azimuthAngle → in tiltX/tiltY umrechnen
      const alt = (e as PointerEvent & { altitudeAngle?: number }).altitudeAngle
      const az = (e as PointerEvent & { azimuthAngle?: number }).azimuthAngle
      if (!tx && !ty && alt !== undefined && az !== undefined && alt < Math.PI / 2 - 0.001) {
        const tanAlt = Math.tan(alt)
        tx = (Math.atan(Math.cos(az) / tanAlt) * 180) / Math.PI
        ty = (Math.atan(Math.sin(az) / tanAlt) * 180) / Math.PI
      }
      return {
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        p: Math.round(p * 1000) / 1000,
        tx: Math.round(tx * 10) / 10,
        ty: Math.round(ty * 10) / 10,
        t: Math.round(e.timeStamp - s.penStart),
      }
    }

    const capture = (e: PointerEvent) => {
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        // Zeiger schon beendet – kein Problem
      }
    }

    const isDrawingPointer = (e: PointerEvent) => e.pointerType === 'pen' || e.pointerType === 'mouse'

    const activeTouches = () => [...s.touches.values()].filter((t) => !t.ignored)

    const startPinch = () => {
      const [a, b] = activeTouches()
      if (!a || !b) {
        s.pinch = null
        return
      }
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      beginGesture()
      s.pinch = {
        startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        anchorX: (midX - s.view.x) / s.view.scale,
        anchorY: (midY - s.view.y) / s.view.scale,
        startScale: s.view.scale,
      }
    }

    const updatePinch = () => {
      const [a, b] = activeTouches()
      if (!s.pinch || !a || !b) return
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, (s.pinch.startScale * dist) / s.pinch.startDist))
      s.view = { scale, x: midX - s.pinch.anchorX * scale, y: midY - s.pinch.anchorY * scale }
      s.fitted = false
      invalidate()
    }

    const onPointerDown = (e: PointerEvent) => {
      if (isDrawingPointer(e)) {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        if (s.penId !== -1) return
        e.preventDefault()
        capture(e)
        s.penId = e.pointerId
        s.penStart = e.timeStamp
        s.strokeTool = s.tool
        s.points = [makePoint(e)]
        s.hover = null
        if (s.tool.id === 'eraser') {
          s.working = activeElements()
          eraseStep(s.points[0], s.points[0])
        }
        // Handballen, der schon aufliegt, wird ab jetzt ignoriert
        s.touches.forEach((t) => (t.ignored = true))
        s.pinch = null
        s.tap = null
        endGesture()
        invalidate(false, true)
        return
      }
      if (e.pointerType !== 'touch') return
      e.preventDefault()
      capture(e)
      const pos = local(e)
      s.touches.set(e.pointerId, { ...pos, startX: pos.x, startY: pos.y, ignored: s.penId !== -1 })
      if (s.penId !== -1) return

      const count = activeTouches().length
      if (count === 1 || !s.tap) s.tap = { startTime: e.timeStamp, maxFingers: count, moved: false }
      else s.tap.maxFingers = Math.max(s.tap.maxFingers, count)
      if (count >= 2) startPinch()
    }

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId === s.penId) {
        const events = e.getCoalescedEvents?.() ?? []
        for (const ce of events.length ? events : [e]) {
          const pt = makePoint(ce)
          if (s.strokeTool.id === 'eraser') eraseStep(s.points[s.points.length - 1], pt)
          s.points.push(pt)
        }
        invalidate(false, true)
        return
      }
      if (e.pointerType === 'pen' && s.penId === -1) {
        // Schweben (Hover) des Pencil
        s.hover = toSlide(e.clientX, e.clientY)
        invalidate(false, true)
        return
      }
      const t = s.touches.get(e.pointerId)
      if (!t) return
      const pos = local(e)
      t.x = pos.x
      t.y = pos.y
      if (t.ignored) return
      if (s.tap && Math.hypot(t.x - t.startX, t.y - t.startY) > TAP_MAX_MOVE) s.tap.moved = true
      if (activeTouches().length >= 2) updatePinch()
    }

    /** Radierer von a nach b bewegen und die Arbeitskopie anpassen */
    const eraseStep = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      if (!s.working) return
      const radius = s.strokeTool.width / 2
      const erase = s.strokeTool.eraserMode === 'partial' ? erasePartial : eraseWholeStrokes
      const next = erase(s.working, a, b, radius)
      if (next !== s.working) {
        s.working = next
        invalidate(true, false)
      }
      s.eraserPos = b
    }

    const finishStroke = (cancelled: boolean) => {
      // Den pointerup-Punkt nicht übernehmen: Er meldet Druck 0 und liegt auf dem letzten Punkt.
      const points = s.points
      const t = s.strokeTool
      s.penId = -1
      s.points = []
      if (t.id === 'eraser') {
        const working = s.working
        s.working = null
        s.eraserPos = null
        if (!cancelled && working && working !== activeElements()) s.callbacks.onLayerReplace(working)
        invalidate(true, true)
        return
      }
      if (!cancelled && points.length > 0) {
        s.callbacks.onStrokeEnd({
          id: newId(),
          type: 'stroke',
          tool: t.id,
          color: t.color,
          width: t.width,
          opacity: opacityOf(t),
          points,
        })
      }
      invalidate(false, true)
    }

    const onPointerUp = (e: PointerEvent, cancelled = false) => {
      if (e.pointerId === s.penId) {
        finishStroke(cancelled)
        return
      }
      const t = s.touches.get(e.pointerId)
      if (!t) return
      s.touches.delete(e.pointerId)

      if (s.touches.size === 0) {
        const tap = s.tap
        s.tap = null
        s.pinch = null
        endGesture()
        if (!cancelled && tap && !tap.moved && e.timeStamp - tap.startTime < TAP_MAX_MS) {
          if (tap.maxFingers === 2) s.callbacks.onUndo()
          else if (tap.maxFingers === 3) s.callbacks.onRedo()
        }
        return
      }
      if (activeTouches().length >= 2) startPinch()
      else {
        s.pinch = null
        endGesture()
      }
    }

    const onPointerLeave = (e: PointerEvent) => {
      if (e.pointerType === 'pen' && s.penId === -1 && s.hover) {
        s.hover = null
        invalidate(false, true)
      }
    }

    // Trackpad / Mausrad am Computer: Strg + Rad = Zoom, sonst verschieben
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      beginGesture()
      clearTimeout(s.wheelTimer)
      s.wheelTimer = window.setTimeout(endGesture, 150)
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) {
        const px = e.clientX - r.left
        const py = e.clientY - r.top
        const ax = (px - s.view.x) / s.view.scale
        const ay = (py - s.view.y) / s.view.scale
        const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s.view.scale * Math.exp(-e.deltaY * 0.01)))
        s.view = { scale, x: px - ax * scale, y: py - ay * scale }
      } else {
        s.view = { ...s.view, x: s.view.x - e.deltaX, y: s.view.y - e.deltaY }
      }
      s.fitted = false
      invalidate()
    }

    // iOS: Lupe, Textauswahl und Seitenzoom unterdrücken
    const prevent = (e: Event) => e.preventDefault()
    const up = (e: PointerEvent) => onPointerUp(e)
    const cancel = (e: PointerEvent) => onPointerUp(e, true)

    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', cancel)
    el.addEventListener('pointerleave', onPointerLeave)
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', prevent, { passive: false })
    el.addEventListener('touchmove', prevent, { passive: false })
    el.addEventListener('contextmenu', prevent)
    el.addEventListener('dblclick', prevent)
    return () => {
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', cancel)
      el.removeEventListener('pointerleave', onPointerLeave)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', prevent)
      el.removeEventListener('touchmove', prevent)
      el.removeEventListener('contextmenu', prevent)
      el.removeEventListener('dblclick', prevent)
    }
  }, [])

  return (
    <div ref={containerRef} className="slide-canvas">
      <canvas ref={baseRef} />
      <canvas ref={liveRef} />
    </div>
  )
}
