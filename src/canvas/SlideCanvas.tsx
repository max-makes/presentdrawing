import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  SLIDE_HEIGHT, SLIDE_WIDTH, isDrawn, newId,
  type DrawnElement, type Pt, type Shape, type ShapeGeometry, type Slide, type SlideElement, type StrokePoint, type StrokeTool, type TextBox,
} from '../model/types'
import { drawElement, drawSlide } from '../render/slideRender'
import { TEXT_FONT_FAMILY, TEXT_LINE_HEIGHT } from '../render/textLayout'
import { ensureSlideImages, slideImagesReady } from '../storage/images'
import type { ActiveTool, TextToolSettings } from '../editor/tools'
import { MARKER_OPACITY } from '../editor/tools'
import { DuplicateIcon, SparkleIcon, TextFromInkIcon, TrashIcon } from '../editor/icons'
import type { Guide } from '../ai/guides'
import { erasePartial, eraseWholeStrokes } from './erase'
import {
  dragShapeHandle, frameCorners, frameOf, frameToSlide, hitElement, lassoSelect, shapeHandles, slideToFrame,
  transformFrame, type Frame,
} from './selection'
import { IDENTITY, boundsOf, boxContains, similarity, transformElement, type Affine } from './shapeGeometry'
import { matchArrowHead, recognizeShape, shapeTargets, strokeTargets, type HeadTarget } from './shapeRecognize'
import { drawLiveStroke } from './strokeRender'
import { getFingerDraw } from '../storage/prefs'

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
  /** Grund, warum auf der aktiven Ebene nicht gearbeitet werden kann (gesperrt, ausgeblendet) */
  layerBlocked: string | null
  tool: ActiveTool
  /** Farben für „Umfärben“ im Auswahlmenü */
  colors: string[]
  onElementAdd(element: SlideElement): void
  /** Neue Elementliste der aktiven Ebene (Radieren, Auswahl verändern; ein Rückgängig-Schritt) */
  onLayerReplace(elements: SlideElement[]): void
  /** Elementliste einer bestimmten Ebene ändern (Textbox übernehmen, auch nach Slide-Wechsel) */
  onLayerUpdate(slideId: string, layerId: string, fn: (elements: SlideElement[]) => SlideElement[]): void
  /** Bearbeitung einer vorhandenen Textbox beginnt: Werkzeugleiste zeigt deren Format */
  onTextStyle(style: Partial<TextToolSettings>): void
  /** Diese Elemente der aktiven Ebene auswählen (z. B. neu eingefügtes Bild); token löst die Auswahl aus */
  selectRequest: { ids: string[]; token: number } | null
  onHint(message: string): void
  onUndo(): void
  onRedo(): void
  /** Wird erhöht, um die Slide neu einzupassen. */
  fitRequest: number
  /** Gestrichelte Hilfsrahmen (Gestaltungsideen) – nur Anzeige, nicht Teil der Slide */
  guides: Guide[] | null
  /** KI-Aktion für die Lasso-Auswahl (nur gezeichnete Elemente) */
  onAiSelection(action: 'improve' | 'text', elements: SlideElement[]): void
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
/** Halten zum Umwandeln in eine Form */
const HOLD_MS = 500
/** Bewegung in CSS-Pixeln, die noch als Stillhalten gilt */
const HOLD_TOLERANCE = 6
/** Griffe: sichtbarer Radius und Trefferradius in CSS-Pixeln (Berührungsziel ≥ 44 pt) */
const HANDLE_R = 7
const HANDLE_HIT = 22
const ROTATE_OFFSET = 36
const SELECT_COLOR = '#2f5bea'
/** Rand der Textbox beim Bearbeiten (CSS-Pixel): hier wird die Box verschoben */
const TEXT_PAD = 14
/** Breite neuer Textboxen in Slide-Einheiten */
const TEXT_DEFAULT_WIDTH = 720
const TEXT_MIN_WIDTH = 80

function opacityOf(tool: ActiveTool) {
  return tool.id === 'marker' ? MARKER_OPACITY : 1
}

/** Darstellungs-Werkzeug eines Strichs (das Formen-Werkzeug zeichnet wie der Stift) */
function strokeToolOf(tool: ActiveTool): StrokeTool {
  return tool.id === 'marker' || tool.id === 'pencil' ? tool.id : 'pen'
}

function makeShape(tool: ActiveTool, geometry: ShapeGeometry): Shape {
  const st = strokeToolOf(tool)
  return {
    id: newId(),
    type: 'shape',
    tool: st,
    color: tool.color,
    // Der Stift wird bei mittlerem Druck schmaler als seine Nennbreite gezeichnet
    width: st === 'pen' ? tool.width * 0.8 : tool.width,
    opacity: opacityOf(tool),
    geometry,
  }
}

/** Aktuelle Auswahl auf der aktiven Ebene */
interface Selection {
  slideId: string
  layerId: string
  ids: Set<string>
  frame: Frame
  /** Elementliste, zu der der Rahmen gehört (sonst neu berechnen) */
  elements: SlideElement[]
}

type Grab =
  | { kind: 'move' }
  | { kind: 'rotate' }
  | { kind: 'scale'; corner: number }
  | { kind: 'handle'; index: number }

/** Laufende Veränderung der Auswahl */
interface Manip {
  grab: Grab
  start: Pt
  /** ausgewählte Elemente vor der Veränderung */
  originals: SlideElement[]
  frame0: Frame
  matrix: Affine
  /** bearbeitete Form beim Ziehen an einem Formgriff */
  edited: Shape | null
}

function sameText(a: TextBox, b: TextBox) {
  return (
    a.text === b.text && a.x === b.x && a.y === b.y && a.width === b.width && a.rotation === b.rotation &&
    a.fontSize === b.fontSize && a.color === b.color && a.bold === b.bold && a.italic === b.italic && a.align === b.align
  )
}

/** Textbox, die gerade bearbeitet wird */
interface TextEdit {
  slideId: string
  layerId: string
  el: TextBox
  /** vorhandene Textbox vor der Bearbeitung (null = neu) */
  original: TextBox | null
}

interface MenuPos {
  x: number
  y: number
  count: number
  /** Auswahl enthält etwas Umfärbbares (nicht nur Bilder) */
  colorable: boolean
  /** Auswahl enthält Striche oder Formen (KI-Aktionen) */
  drawable: boolean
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
  layerBlocked,
  tool,
  colors,
  onElementAdd,
  onLayerReplace,
  onLayerUpdate,
  onTextStyle,
  selectRequest,
  onHint,
  onUndo,
  onRedo,
  fitRequest,
  guides,
  onAiSelection,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<HTMLCanvasElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [editing, setEditing] = useState<TextEdit | null>(null)
  const [menu, setMenu] = useState<MenuPos | null>(null)
  const [colorsOpen, setColorsOpen] = useState(false)

  // Veränderlicher Zustand außerhalb von React, damit Zeichnen keine Re-Renders auslöst.
  const s = useRef({
    view: { scale: 1, x: 0, y: 0 } as View,
    fitted: true,
    size: { w: 0, h: 0, dpr: 1 },
    slide,
    activeLayerId,
    layerBlocked,
    tool,
    callbacks: { onElementAdd, onLayerReplace, onLayerUpdate, onTextStyle, onHint, onUndo, onRedo, onAiSelection },
    guides,
    /** Textbox in Bearbeitung */
    editing: null as TextEdit | null,
    /** Stift-/Mausdruck im Text-Werkzeug (Antippen erkennen) */
    textDown: null as { id: number; x: number; y: number } | null,
    menu: null as MenuPos | null,
    sel: null as Selection | null,
    manip: null as Manip | null,
    /** Finger, der gerade die Auswahl verändert (-1 = keiner) */
    touchManip: -1,
    /** Lasso-Linie wird gezogen */
    lassoing: false,
    /** Beim Halten erkannte Form, die den laufenden Strich ersetzt */
    snapped: null as Shape | null,
    /** Die erkannte Form ersetzt dieses Element (Pfeilspitze an eine Linie gesetzt) */
    snappedReplaces: null as string | null,
    hold: { x: 0, y: 0, timer: 0 },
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
    /** Zeitstempel des letzten übernommenen Stiftpunkts */
    lastStamp: 0,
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
  s.layerBlocked = layerBlocked
  s.tool = tool
  s.callbacks = { onElementAdd, onLayerReplace, onLayerUpdate, onTextStyle, onHint, onUndo, onRedo, onAiSelection }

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
    const hideId = s.editing?.el.id ?? null
    const r = s.rendered
    if (!override && !hideId && r && r.w === canvas.width && r.h === canvas.height && sameView(r.view, s.view)) {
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

    drawSlide(ctx, s.slide, { override, hideId })
    s.rendered = override || hideId ? null : { slide: s.slide, view: { ...s.view }, w: canvas.width, h: canvas.height }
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
    positionEditor()
    const canvas = liveRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    applyView(ctx)

    const t = s.strokeTool
    const m = s.manip
    // Der Bleistift zeichnet mit „darken“ (siehe strokeRender). Auf der durchsichtigen Vorschau-Ebene
    // gibt es nichts zum Abdunkeln – daher mischt der Browser die Ebene selbst per „darken“ auf die Slide.
    const pencilLive =
      (t.id === 'pencil' && s.points.length > 0) ||
      (m !== null && m.originals.some((e) => isDrawn(e) && e.tool === 'pencil'))
    const blend = pencilLive ? 'darken' : 'normal'
    if (canvas.style.mixBlendMode !== blend) canvas.style.mixBlendMode = blend

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
    ctx.clip()
    if (s.snapped) {
      drawElement(ctx, s.snapped)
    } else if (s.points.length > 0 && t.id !== 'eraser' && t.id !== 'lasso') {
      drawLiveStroke(ctx, { tool: strokeToolOf(t), color: t.color, width: t.width, opacity: opacityOf(t) }, s.points)
    }
    // Ausgewählte Elemente während der Veränderung
    if (m) {
      if (m.edited) drawElement(ctx, m.edited)
      else {
        ctx.save()
        ctx.transform(m.matrix.a, m.matrix.b, m.matrix.c, m.matrix.d, m.matrix.e, m.matrix.f)
        for (const el of m.originals) drawElement(ctx, el)
        ctx.restore()
      }
    }
    ctx.restore()

    drawGuides(ctx)
    if (s.lassoing && s.points.length > 1) drawLasso(ctx)
    drawSelection(ctx)
    updateMenu()
    // Kreis in Strichbreite: beim Radieren und wenn der Pencil schwebt
    const ring = s.eraserPos ?? (s.points.length === 0 && s.tool.id !== 'lasso' && s.tool.id !== 'text' ? s.hover : null)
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

  const px = (n: number) => n / s.view.scale

  /** Hilfsrahmen der Gestaltungsideen: gestrichelt, mit Beschriftung oben links */
  const drawGuides = (ctx: CanvasRenderingContext2D) => {
    const list = s.guides
    if (!list?.length) return
    ctx.save()
    ctx.lineWidth = px(1.5)
    ctx.setLineDash([px(8), px(6)])
    ctx.strokeStyle = 'rgba(124, 58, 237, 0.85)'
    ctx.fillStyle = 'rgba(124, 58, 237, 0.05)'
    const fontPx = 13
    ctx.font = `600 ${px(fontPx)}px system-ui, -apple-system, sans-serif`
    ctx.textBaseline = 'top'
    for (const g of list) {
      ctx.fillRect(g.x, g.y, g.width, g.height)
      ctx.strokeRect(g.x, g.y, g.width, g.height)
      const pad = px(6)
      const maxW = Math.max(g.width - 2 * pad, px(40))
      let label = g.label
      while (label.length > 1 && ctx.measureText(label).width > maxW) label = label.slice(0, -2) + '…'
      const w = ctx.measureText(label).width
      ctx.save()
      ctx.setLineDash([])
      ctx.fillStyle = 'rgba(124, 58, 237, 0.9)'
      ctx.fillRect(g.x, g.y, w + 2 * pad, px(fontPx + 8))
      ctx.fillStyle = '#fff'
      ctx.fillText(label, g.x + pad, g.y + px(4))
      ctx.restore()
    }
    ctx.restore()
  }

  const drawLasso = (ctx: CanvasRenderingContext2D) => {
    ctx.save()
    ctx.beginPath()
    s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    ctx.closePath()
    ctx.fillStyle = 'rgba(47,91,234,0.06)'
    ctx.fill()
    ctx.setLineDash([px(6), px(5)])
    ctx.lineWidth = px(1.5)
    ctx.strokeStyle = SELECT_COLOR
    ctx.stroke()
    ctx.restore()
  }

  /** Einzelne ausgewählte Form (dann Formgriffe statt Skaliergriffe) */
  const singleShape = (): Shape | null => {
    if (!s.sel || s.sel.ids.size !== 1) return null
    const el = selectedElements()[0]
    return el?.type === 'shape' ? el : null
  }

  const selectedElements = () => {
    const ids = s.sel?.ids
    return ids ? activeElements().filter((e) => ids.has(e.id)) : []
  }

  /** Aktueller Rahmen (während einer Veränderung mitbewegt) */
  const currentFrame = (): Frame | null => {
    if (!s.sel) return null
    const m = s.manip
    if (!m) return s.sel.frame
    if (m.edited) return frameOf([m.edited])
    return transformFrame(m.frame0, m.matrix)
  }

  /** Griffe in Slide-Einheiten */
  const grabPoints = (): { grab: Grab; p: Pt }[] => {
    const f = currentFrame()
    if (!f) return []
    const out: { grab: Grab; p: Pt }[] = []
    const shape = s.manip?.edited ?? singleShape()
    if (shape) shapeHandles(shape).forEach((p, index) => out.push({ grab: { kind: 'handle', index }, p }))
    else frameCorners(f).forEach((p, corner) => out.push({ grab: { kind: 'scale', corner }, p }))
    out.push({ grab: { kind: 'rotate' }, p: frameToSlide(f, 0, -f.h / 2 - px(ROTATE_OFFSET)) })
    return out
  }

  const drawSelection = (ctx: CanvasRenderingContext2D) => {
    const f = currentFrame()
    if (!f) return
    const pad = px(6)
    const padded = { ...f, w: f.w + pad * 2, h: f.h + pad * 2 }
    const corners = frameCorners(padded)
    ctx.save()
    ctx.lineWidth = px(1.5)
    ctx.strokeStyle = SELECT_COLOR
    ctx.setLineDash([px(6), px(4)])
    ctx.beginPath()
    corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    ctx.closePath()
    ctx.stroke()
    ctx.setLineDash([])
    // Linie zum Drehgriff
    const top = frameToSlide(f, 0, -f.h / 2 - pad)
    const rot = frameToSlide(f, 0, -f.h / 2 - px(ROTATE_OFFSET))
    ctx.beginPath()
    ctx.moveTo(top.x, top.y)
    ctx.lineTo(rot.x, rot.y)
    ctx.stroke()
    for (const { grab, p } of grabPoints()) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, px(HANDLE_R), 0, Math.PI * 2)
      ctx.fillStyle = grab.kind === 'rotate' ? SELECT_COLOR : '#ffffff'
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()
  }

  /** Auswahlmenü über dem Rahmen platzieren (nur wenn nichts verändert wird) */
  const updateMenu = () => {
    let next: MenuPos | null = null
    const f = s.sel && !s.manip && s.penId === -1 ? s.sel.frame : null
    if (f) {
      const pts = frameCorners(f)
      const xs = pts.map((p) => p.x * s.view.scale + s.view.x)
      const ys = pts.map((p) => p.y * s.view.scale + s.view.y)
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2
      const drawable = selectedElements().some(isDrawn)
      let y = Math.min(...ys) - ROTATE_OFFSET - (drawable ? 112 : 64)
      if (y < 8) y = Math.max(...ys) + 16
      next = {
        x: Math.round(Math.max(120, Math.min(s.size.w - 120, cx))),
        y: Math.round(Math.max(8, Math.min(s.size.h - (drawable ? 108 : 60), y))),
        count: s.sel!.ids.size,
        colorable: selectedElements().some((e) => e.type !== 'image'),
        drawable,
      }
    }
    const cur = s.menu
    if (next?.x === cur?.x && next?.y === cur?.y && next?.count === cur?.count && next?.colorable === cur?.colorable && next?.drawable === cur?.drawable) return
    s.menu = next
    setMenu(next)
  }

  const setSelection = (ids: string[]) => {
    if (ids.length === 0) {
      clearSelection()
      return
    }
    const elements = activeElements()
    const set = new Set(ids)
    s.sel = {
      slideId: s.slide.id,
      layerId: s.activeLayerId,
      ids: set,
      frame: frameOf(elements.filter((e) => set.has(e.id))),
      elements,
    }
    setColorsOpen(false)
    invalidate(false, true)
  }

  const clearSelection = () => {
    if (!s.sel) return
    s.sel = null
    s.manip = null
    invalidate(false, true)
  }

  /** Auswahl verändern und als einen Rückgängig-Schritt übernehmen */
  const replaceSelected = (fn: (el: SlideElement) => SlideElement | null, frame?: Frame) => {
    const sel = s.sel
    if (!sel) return
    const next: SlideElement[] = []
    for (const el of activeElements()) {
      if (!sel.ids.has(el.id)) next.push(el)
      else {
        const r = fn(el)
        if (r) next.push(r)
      }
    }
    if (frame) {
      sel.frame = frame
      sel.elements = next
    }
    s.callbacks.onLayerReplace(next)
  }

  const deleteSelection = () => {
    replaceSelected(() => null)
    clearSelection()
  }

  const duplicateSelection = () => {
    const sel = s.sel
    if (!sel) return
    const offset = similarity(0, 0, 1, 0, 30, 30)
    const copies = selectedElements().map((el) => ({ ...transformElement(el, offset), id: newId() }))
    const next = [...activeElements(), ...copies]
    s.sel = {
      ...sel,
      ids: new Set(copies.map((c) => c.id)),
      frame: transformFrame(sel.frame, offset),
      elements: next,
    }
    s.callbacks.onLayerReplace(next)
    invalidate(false, true)
  }

  const recolorSelection = (color: string) => {
    replaceSelected((el) => (el.type === 'image' ? el : { ...el, color }), s.sel?.frame)
    setColorsOpen(false)
  }

  // ---------- Textboxen ----------

  const textStyleOf = (t: ActiveTool) => ({
    color: t.color, fontSize: t.width, bold: t.text.bold, italic: t.text.italic, align: t.text.align,
  })

  const clientToSlide = (clientX: number, clientY: number): Pt => {
    const r = containerRef.current!.getBoundingClientRect()
    return { x: (clientX - r.left - s.view.x) / s.view.scale, y: (clientY - r.top - s.view.y) / s.view.scale }
  }

  /** Eingabefeld genau über die Textbox legen; folgt Zoom und Verschieben */
  const positionEditor = () => {
    const ed = s.editing
    const wrap = editorRef.current
    const ta = textareaRef.current
    if (!ed || !wrap || !ta) return
    const { scale, x, y } = s.view
    const el = ed.el
    wrap.style.transform =
      `translate(${el.x * scale + x}px, ${el.y * scale + y}px) rotate(${el.rotation}rad) translate(${-TEXT_PAD}px, ${-TEXT_PAD}px)`
    ta.style.width = `${el.width * scale}px`
    ta.style.fontSize = `${el.fontSize * scale}px`
    // Höhe wächst mit dem Text
    ta.style.height = '0px'
    ta.style.height = `${Math.max(ta.scrollHeight, el.fontSize * TEXT_LINE_HEIGHT * scale)}px`
  }

  const updateText = (patch: Partial<TextBox>) => {
    const ed = s.editing
    if (!ed) return
    const next = { ...ed, el: { ...ed.el, ...patch } }
    s.editing = next
    setEditing(next)
    invalidate(false, true)
  }

  /** Bearbeitung beenden: als ein Rückgängig-Schritt übernehmen; leere Textboxen werden gelöscht */
  const commitText = () => {
    const ed = s.editing
    if (!ed) return
    s.editing = null
    setEditing(null)
    textareaRef.current?.blur()
    const el: TextBox = { ...ed.el, text: ed.el.text.replace(/\s+$/, '') }
    const empty = el.text.trim() === ''
    const o = ed.original
    const update = s.callbacks.onLayerUpdate
    if (o) {
      if (empty) update(ed.slideId, ed.layerId, (els) => els.filter((e) => e.id !== o.id))
      else if (!sameText(o, el)) update(ed.slideId, ed.layerId, (els) => els.map((e) => (e.id === o.id ? el : e)))
    } else if (!empty) {
      update(ed.slideId, ed.layerId, (els) => [...els, el])
    }
    s.rendered = null
    invalidate()
  }

  const beginText = (el: TextBox, original: TextBox | null) => {
    commitText()
    clearSelection()
    const ed: TextEdit = { slideId: s.slide.id, layerId: s.activeLayerId, el, original }
    s.editing = ed
    // Sofort rendern und fokussieren – iPadOS öffnet die Tastatur nur direkt im Ereignis des Antippens
    flushSync(() => setEditing(ed))
    positionEditor()
    const ta = textareaRef.current
    if (ta) {
      ta.focus({ preventScroll: true })
      ta.setSelectionRange(ta.value.length, ta.value.length)
    }
    if (original) {
      s.callbacks.onTextStyle({ color: el.color, width: el.fontSize, bold: el.bold, italic: el.italic, align: el.align })
    }
    s.rendered = null
    invalidate()
  }

  /** Antippen im Text-Werkzeug: Textbox bearbeiten, neue anlegen oder Bearbeitung beenden */
  const textTap = (p: Pt) => {
    if (s.layerBlocked) {
      s.callbacks.onHint(s.layerBlocked)
      return
    }
    const els = activeElements()
    let hit: TextBox | null = null
    for (let i = els.length - 1; i >= 0 && !hit; i--) {
      const e = els[i]
      if (e.type === 'text' && boxContains(e, p, 8 / s.view.scale)) hit = e
    }
    if (s.editing) {
      if (hit && hit.id !== s.editing.el.id) beginText(hit, hit)
      else commitText()
      return
    }
    if (hit) {
      beginText(hit, hit)
      return
    }
    const st = textStyleOf(s.tool)
    const maxRight = SLIDE_WIDTH - 24
    let x = p.x
    let width = TEXT_DEFAULT_WIDTH
    if (x + width > maxRight) width = Math.max(240, maxRight - x)
    if (x + width > maxRight) x = Math.max(0, maxRight - width)
    const y = p.y - (st.fontSize * TEXT_LINE_HEIGHT) / 2
    beginText({ id: newId(), type: 'text', x, y, width, rotation: 0, text: '', ...st }, null)
  }

  /** Rahmen ziehen (verschieben) oder Breitengriff ziehen */
  const frameDrag = useRef<{ id: number; kind: 'move' | 'width'; start: Pt; el0: TextBox } | null>(null)
  const onFrameDown = (kind: 'move' | 'width') => (e: React.PointerEvent) => {
    if (kind === 'move' && e.target !== e.currentTarget) return
    const ed = s.editing
    if (!ed) return
    e.preventDefault()
    e.stopPropagation()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Zeiger schon beendet
    }
    frameDrag.current = { id: e.pointerId, kind, start: clientToSlide(e.clientX, e.clientY), el0: ed.el }
  }
  const onFrameMove = (e: React.PointerEvent) => {
    const d = frameDrag.current
    if (!d || d.id !== e.pointerId) return
    const p = clientToSlide(e.clientX, e.clientY)
    if (d.kind === 'move') {
      updateText({ x: d.el0.x + p.x - d.start.x, y: d.el0.y + p.y - d.start.y })
    } else {
      const u = (p.x - d.el0.x) * Math.cos(d.el0.rotation) + (p.y - d.el0.y) * Math.sin(d.el0.rotation)
      updateText({ width: Math.max(TEXT_MIN_WIDTH, u) })
    }
  }
  const onFrameUp = (e: React.PointerEvent) => {
    if (frameDrag.current?.id === e.pointerId) frameDrag.current = null
  }

  /**
   * Strich umwandeln: eigene Form – oder eine Pfeilspitze („V“), die an das Ende einer
   * vorhandenen Linie gezeichnet wurde und diese zum Pfeil macht.
   */
  const recognize = (points: Pt[], t: ActiveTool): { shape: Shape; replaces: string | null } | null => {
    // Zuerst: Pfeilspitze („V“ oder einzelner Widerhaken) am Ende einer vorhandenen Linie
    const attached = attachArrowHead(points)
    if (attached) return { shape: attached, replaces: attached.id }
    const g = recognizeShape(points)
    return g ? { shape: makeShape(t, g), replaces: null } : null
  }

  /**
   * Strich als Pfeilspitze auf der aktiven Ebene ansetzen: an eine Linie (→ Pfeil), an einen
   * geraden oder gebogenen freien Strich (→ Pfeil bzw. gebogener Pfeil) oder an die Spitze eines
   * vorhandenen Pfeils (der Strich wird dort aufgenommen, der Pfeil bleibt unverändert).
   */
  const attachArrowHead = (points: Pt[]): Shape | null => {
    // Nur Elemente mit einem Ende in der Nähe der Spitze prüfen
    const hb = boundsOf(points)
    const pad = Math.max(60, hb.maxX - hb.minX, hb.maxY - hb.minY)
    const near = (p: Pt) => p.x >= hb.minX - pad && p.x <= hb.maxX + pad && p.y >= hb.minY - pad && p.y <= hb.maxY + pad
    const owners: DrawnElement[] = []
    const targets: HeadTarget[] = []
    for (const el of activeElements()) {
      let ts: HeadTarget[]
      if (el.type === 'shape') ts = shapeTargets(el.geometry)
      else if (el.type === 'stroke' && (near(el.points[0]) || near(el.points[el.points.length - 1]))) ts = strokeTargets(el.points)
      else continue
      for (const t of ts) {
        if (!near(t.end)) continue
        owners.push(el)
        targets.push(t)
      }
    }
    const i = matchArrowHead(points, targets)
    if (i === null) return null
    const el = owners[i]
    const geometry = targets[i].geometry
    if (el.type === 'shape') return el.geometry === geometry ? el : { ...el, geometry }
    // Freier Strich wird zur Form – gleiche id, Farbe, Breite und Werkzeug
    return { id: el.id, type: 'shape', tool: el.tool, color: el.color, width: el.width, opacity: el.opacity, geometry }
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
    // Bilder nachladen; danach neu zeichnen
    if (!slideImagesReady(slide)) {
      void ensureSlideImages(slide).then(() => {
        s.rendered = null
        invalidate(true, false)
      })
    }
    // Textbox einer anderen Slide/Ebene übernehmen
    const ed = s.editing
    if (ed && (ed.slideId !== slide.id || ed.layerId !== activeLayerId || layerBlocked)) commitText()
    // Auswahl an die neue Slide anpassen
    const sel = s.sel
    if (!sel) return
    if (sel.slideId !== slide.id || sel.layerId !== activeLayerId || layerBlocked) {
      clearSelection()
      return
    }
    const elements = activeElements()
    if (elements === sel.elements) return
    const present = elements.filter((e) => sel.ids.has(e.id))
    if (present.length === 0) clearSelection()
    else {
      sel.ids = new Set(present.map((e) => e.id))
      sel.frame = frameOf(present)
      sel.elements = elements
      invalidate(false, true)
    }
  }, [slide, activeLayerId, layerBlocked])

  // Werkzeugwechsel hebt die Auswahl auf und beendet die Textbearbeitung
  useEffect(() => {
    if (tool.id !== 'lasso') clearSelection()
    if (tool.id !== 'text') commitText()
  }, [tool.id])

  // Format aus der Werkzeugleiste gilt für die bearbeitete Textbox
  useEffect(() => {
    const e = s.editing?.el
    if (!e || tool.id !== 'text') return
    const st = textStyleOf(tool)
    if (e.color === st.color && e.fontSize === st.fontSize && e.bold === st.bold && e.italic === st.italic && e.align === st.align) return
    updateText(st)
  }, [tool.id, tool.color, tool.width, tool.text.bold, tool.text.italic, tool.text.align])

  // Höhe und Lage des Eingabefelds nach jeder Texteingabe anpassen
  useLayoutEffect(() => positionEditor(), [editing])

  // Antippen außerhalb (Leisten, Bibliothek …) beendet die Textbearbeitung – nicht die Werkzeugleiste
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!s.editing) return
      const t = e.target as Element
      if (editorRef.current?.contains(t) || containerRef.current?.contains(t) || t.closest?.('.toolbar')) return
      commitText()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      commitText()
    }
  }, [])

  useEffect(() => {
    s.guides = guides
    invalidate(false, true)
  }, [guides])

  // Auswahl von außen (eingefügtes Bild)
  useEffect(() => {
    if (selectRequest) setSelection(selectRequest.ids)
  }, [selectRequest?.token])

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

    /**
     * Einstellung „Mit Finger zeichnen“: ein einzelner Finger zeichnet wie der Stift. Kommt ein zweiter
     * Finger dazu, wird der Strich verworfen und es wird gezoomt (bzw. Rückgängig per Tippen).
     */
    let fingerPen: { id: number; startX: number; startY: number; x: number; y: number; time: number } | null = null
    const fingerDraws = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !getFingerDraw() || s.penId !== -1 || s.touches.size > 0) return false
      // Finger auf der Auswahl verschieben sie weiterhin
      if (s.sel && grabAt(toSlide(e.clientX, e.clientY), true)) return false
      return true
    }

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

    /** Griff oder Rahmeninneres unter dem Punkt */
    const grabAt = (p: Pt, allowMove = s.tool.id === 'lasso'): Grab | null => {
      if (!s.sel) return null
      const hit = HANDLE_HIT / s.view.scale
      let best: Grab | null = null
      let bestD = hit
      for (const g of grabPoints()) {
        const d = Math.hypot(g.p.x - p.x, g.p.y - p.y)
        if (d <= bestD) {
          bestD = d
          best = g.grab
        }
      }
      if (best) return best
      if (!allowMove) return null
      const f = s.sel.frame
      const local = slideToFrame(f, p)
      const pad = hit / 2
      if (Math.abs(local.x) <= f.w / 2 + pad && Math.abs(local.y) <= f.h / 2 + pad) return { kind: 'move' }
      return null
    }

    const startManip = (grab: Grab, p: Pt) => {
      const sel = s.sel!
      const originals = selectedElements()
      s.manip = { grab, start: p, originals, frame0: sel.frame, matrix: IDENTITY, edited: null }
      // Basis ohne die ausgewählten Elemente zeichnen; diese folgen auf der Vorschau-Ebene
      s.working = activeElements().filter((e) => !sel.ids.has(e.id))
      invalidate(true, true)
    }

    const updateManip = (p: Pt) => {
      const m = s.manip!
      const f = m.frame0
      switch (m.grab.kind) {
        case 'move':
          m.matrix = similarity(0, 0, 1, 0, p.x - m.start.x, p.y - m.start.y)
          break
        case 'rotate': {
          const a0 = Math.atan2(m.start.y - f.cy, m.start.x - f.cx)
          let da = Math.atan2(p.y - f.cy, p.x - f.cx) - a0
          // Auf 45°-Schritte einrasten (bezogen auf die Gesamtdrehung)
          const total = f.angle + da
          const snapped = Math.round(total / (Math.PI / 4)) * (Math.PI / 4)
          if (Math.abs(total - snapped) < (3 * Math.PI) / 180) da = snapped - f.angle
          m.matrix = similarity(f.cx, f.cy, 1, da, 0, 0)
          break
        }
        case 'scale': {
          const corners = frameCorners(f)
          const o = corners[(m.grab.corner + 2) % 4]
          const c0 = corners[m.grab.corner]
          const dx = c0.x - o.x
          const dy = c0.y - o.y
          const k = Math.max(0.05, ((p.x - o.x) * dx + (p.y - o.y) * dy) / (dx * dx + dy * dy || 1))
          m.matrix = similarity(o.x, o.y, k, 0, 0, 0)
          break
        }
        case 'handle': {
          const shape = m.originals[0]
          if (shape?.type === 'shape') m.edited = dragShapeHandle(shape, m.grab.index, p)
          break
        }
      }
      invalidate(false, true)
    }

    const finishManip = (cancelled: boolean) => {
      const m = s.manip!
      s.manip = null
      s.working = null
      invalidate(true, true)
      if (cancelled) return
      if (m.edited) {
        const edited = m.edited
        replaceSelected((el) => (el.id === edited.id ? edited : el), frameOf([edited]))
        return
      }
      const mx = m.matrix
      if (mx.a === 1 && mx.b === 0 && mx.c === 0 && mx.d === 1 && mx.e === 0 && mx.f === 0) return
      const frame = singleShape() ? frameOf(m.originals.map((el) => transformElement(el, mx))) : transformFrame(m.frame0, mx)
      replaceSelected((el) => transformElement(el, mx), frame)
    }

    /** Lasso fertig: einschließen oder (bei kurzem Antippen) das Element unter dem Stift wählen */
    const finishLasso = (points: Pt[]) => {
      s.lassoing = false
      let length = 0
      for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
      if (length * s.view.scale < 10) {
        const hit = hitElement(activeElements(), points[0], 10 / s.view.scale)
        setSelection(hit ? [hit.id] : [])
      } else {
        setSelection(lassoSelect(activeElements(), points))
      }
      invalidate(false, true)
    }

    const resetHold = (p: Pt) => {
      clearTimeout(s.hold.timer)
      s.hold.x = p.x
      s.hold.y = p.y
      const t = s.strokeTool.id
      if (t !== 'pen' && t !== 'marker' && t !== 'pencil') return
      s.hold.timer = window.setTimeout(() => {
        if (s.penId === -1 || s.snapped || s.points.length < 4) return
        const r = recognize(s.points, s.strokeTool)
        if (r) {
          s.snapped = r.shape
          s.snappedReplaces = r.replaces
          invalidate(false, true)
        }
      }, HOLD_MS)
    }

    const onPointerDown = (e: PointerEvent) => {
      // Zweiter Finger während eines Finger-Strichs: Strich verwerfen, als Zwei-Finger-Geste weiter
      if (e.pointerType === 'touch' && fingerPen && s.penId === fingerPen.id) {
        const fp = fingerPen
        fingerPen = null
        finishStroke(true)
        s.touches.set(fp.id, { x: fp.x, y: fp.y, startX: fp.startX, startY: fp.startY, ignored: false })
        s.tap = { startTime: fp.time, maxFingers: 1, moved: Math.hypot(fp.x - fp.startX, fp.y - fp.startY) > TAP_MAX_MOVE }
      }
      const finger = fingerDraws(e)
      if (finger) {
        const pos = local(e)
        fingerPen = { id: e.pointerId, startX: pos.x, startY: pos.y, x: pos.x, y: pos.y, time: e.timeStamp }
      }
      if (isDrawingPointer(e) || finger) {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        if (s.penId !== -1) return
        e.preventDefault()
        if (s.layerBlocked) {
          s.callbacks.onHint(s.layerBlocked)
          return
        }
        capture(e)
        if (s.touchManip !== -1) {
          finishManip(true)
          s.touchManip = -1
        }
        // Text-Werkzeug: Antippen legt eine Textbox an bzw. öffnet sie (beim Abheben)
        if (s.tool.id === 'text') {
          s.textDown = { id: e.pointerId, x: e.clientX, y: e.clientY }
          return
        }
        s.penId = e.pointerId
        s.penStart = e.timeStamp
        s.lastStamp = e.timeStamp
        s.strokeTool = s.tool
        s.points = [makePoint(e)]
        s.hover = null
        s.snapped = null
        // Mit dem Stift werden Griffe nur im Lasso-Werkzeug gezogen; sonst wird immer gezeichnet
        // (z. B. eine Pfeilspitze direkt am Ende der eben erkannten Linie). Finger ziehen Griffe immer.
        const grab = s.tool.id === 'lasso' ? grabAt(s.points[0]) : null
        if (grab) {
          startManip(grab, s.points[0])
        } else {
          clearSelection()
          if (s.tool.id === 'lasso') s.lassoing = true
          else resetHold(s.points[0])
        }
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
      // Ein Finger auf der Auswahl: verschieben, skalieren, drehen (Finger zeichnen nie)
      if (count === 1 && s.sel && !s.manip && !s.layerBlocked) {
        const p = toSlide(e.clientX, e.clientY)
        const grab = grabAt(p, true)
        if (grab) {
          s.touchManip = e.pointerId
          s.tap = null
          startManip(grab, p)
          return
        }
      }
      // Zweiter Finger: Veränderung abbrechen, stattdessen zoomen
      if (s.touchManip !== -1) {
        finishManip(true)
        s.touchManip = -1
      }
      if (count === 1 || !s.tap) s.tap = { startTime: e.timeStamp, maxFingers: count, moved: false }
      else s.tap.maxFingers = Math.max(s.tap.maxFingers, count)
      if (count >= 2) startPinch()
    }

    const onPointerMove = (e: PointerEvent) => {
      if (fingerPen && e.pointerId === fingerPen.id) {
        const pos = local(e)
        fingerPen.x = pos.x
        fingerPen.y = pos.y
      }
      if (e.pointerId === s.penId) {
        if (s.manip) {
          updateManip(toSlide(e.clientX, e.clientY))
          return
        }
        // Nach dem Umwandeln in eine Form zählen weitere Bewegungen nicht mehr
        if (s.snapped) return
        const events = e.getCoalescedEvents?.() ?? []
        for (const ce of events.length ? events : [e]) {
          // Safari (iPad) liefert in getCoalescedEvents teils schon gemeldete Punkte erneut:
          // nur zeitlich neue Punkte übernehmen, sonst springt der Strich zurück
          if (ce.timeStamp <= s.lastStamp) continue
          s.lastStamp = ce.timeStamp
          const pt = makePoint(ce)
          if (s.strokeTool.id === 'eraser') eraseStep(s.points[s.points.length - 1], pt)
          s.points.push(pt)
        }
        const last = s.points[s.points.length - 1]
        if (!s.lassoing && Math.hypot(last.x - s.hold.x, last.y - s.hold.y) * s.view.scale > HOLD_TOLERANCE) resetHold(last)
        invalidate(false, true)
        return
      }
      if (e.pointerType === 'pen' && s.penId === -1) {
        // Schweben (Hover) des Pencil
        s.hover = toSlide(e.clientX, e.clientY)
        invalidate(false, true)
        return
      }
      if (e.pointerId === s.touchManip && s.manip) {
        updateManip(toSlide(e.clientX, e.clientY))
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
      const snapped = s.snapped
      let replaces = s.snappedReplaces
      s.penId = -1
      s.points = []
      s.snapped = null
      s.snappedReplaces = null
      clearTimeout(s.hold.timer)
      if (s.manip) {
        finishManip(cancelled)
        return
      }
      if (s.lassoing) {
        if (!cancelled) finishLasso(points)
        s.lassoing = false
        invalidate(false, true)
        return
      }
      if (t.id === 'eraser') {
        const working = s.working
        s.working = null
        s.eraserPos = null
        if (!cancelled && working && working !== activeElements()) s.callbacks.onLayerReplace(working)
        invalidate(true, true)
        return
      }
      if (!cancelled && points.length > 0) {
        // Formen-Werkzeug: jeder Strich wird umgewandelt; beim Halten ist die Form schon erkannt
        let shape = snapped
        if (!shape && t.id === 'shape') {
          const r = recognize(points, t)
          if (r) {
            shape = r.shape
            replaces = r.replaces
          }
        }
        if (shape) {
          const sh0 = shape
          // Unveränderter Pfeil: der Strich wurde von der vorhandenen Spitze aufgenommen
          const unchanged = activeElements().includes(sh0)
          if (unchanged) invalidate(true, true)
          else if (replaces) s.callbacks.onLayerReplace(activeElements().map((e) => (e.id === replaces ? sh0 : e)))
          else s.callbacks.onElementAdd(shape)
          // Neue Form gleich zum Anpassen an den Griffen auswählen
          const sh = shape
          s.sel = {
            slideId: s.slide.id,
            layerId: s.activeLayerId,
            ids: new Set([sh.id]),
            frame: frameOf([sh]),
            elements: [],
          }
        } else {
          if (t.id === 'shape') s.callbacks.onHint('Keine Form erkannt – der Strich bleibt, wie er ist.')
          s.callbacks.onElementAdd({
            id: newId(),
            type: 'stroke',
            tool: strokeToolOf(t),
            color: t.color,
            width: t.width,
            opacity: opacityOf(t),
            points,
          })
        }
      }
      invalidate(false, true)
    }

    const onPointerUp = (e: PointerEvent, cancelled = false) => {
      const td = s.textDown
      if (td && td.id === e.pointerId) {
        s.textDown = null
        if (!cancelled && Math.hypot(e.clientX - td.x, e.clientY - td.y) <= TAP_MAX_MOVE) textTap(toSlide(e.clientX, e.clientY))
        return
      }
      if (fingerPen && e.pointerId === fingerPen.id) fingerPen = null
      if (e.pointerId === s.penId) {
        finishStroke(cancelled)
        return
      }
      if (e.pointerId === s.touchManip) {
        s.touches.delete(e.pointerId)
        s.touchManip = -1
        if (s.manip) finishManip(cancelled)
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
          if (tap.maxFingers === 1) {
            if (s.tool.id === 'text') textTap({ x: (t.startX - s.view.x) / s.view.scale, y: (t.startY - s.view.y) / s.view.scale })
            else clearSelection()
          } else if (tap.maxFingers === 2) {
            commitText()
            s.callbacks.onUndo()
          } else if (tap.maxFingers === 3) {
            commitText()
            s.callbacks.onRedo()
          }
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
    <>
      <div ref={containerRef} className={`slide-canvas ${tool.id === 'lasso' || tool.id === 'text' ? tool.id : ''}`}>
        <canvas ref={baseRef} />
        <canvas ref={liveRef} />
      </div>
      {editing && (
        <div
          ref={editorRef}
          className="text-editor"
          style={{ padding: TEXT_PAD }}
          onPointerDown={onFrameDown('move')}
          onPointerMove={onFrameMove}
          onPointerUp={onFrameUp}
          onPointerCancel={onFrameUp}
        >
          <textarea
            ref={textareaRef}
            className="text-editor-input"
            value={editing.el.text}
            rows={1}
            onChange={(e) => updateText({ text: e.target.value })}
            onKeyDown={(e) => e.key === 'Escape' && commitText()}
            aria-label="Text der Textbox"
            placeholder="Text"
            style={{
              fontFamily: TEXT_FONT_FAMILY,
              lineHeight: TEXT_LINE_HEIGHT,
              color: editing.el.color,
              fontWeight: editing.el.bold ? 700 : 400,
              fontStyle: editing.el.italic ? 'italic' : 'normal',
              textAlign: editing.el.align,
            }}
          />
          <div
            className="text-width-handle"
            style={{ right: TEXT_PAD - 16 }}
            onPointerDown={onFrameDown('width')}
            aria-label="Breite ändern"
          />
        </div>
      )}
      {menu && (
        <div className="selection-menu" style={{ left: menu.x, top: menu.y }}>
          <div className="selection-menu-row">
            <button className="menu-btn" onClick={duplicateSelection} aria-label="Auswahl duplizieren">
              <DuplicateIcon />
              <span>Duplizieren</span>
            </button>
            {menu.colorable && <button
              className={`menu-btn ${colorsOpen ? 'toggled' : ''}`}
              onClick={() => setColorsOpen((o) => !o)}
              aria-label="Auswahl umfärben"
            >
              <span className="menu-color-dot" />
              <span>Farbe</span>
            </button>}
            <button className="menu-btn danger" onClick={deleteSelection} aria-label="Auswahl löschen">
              <TrashIcon />
              <span>Löschen</span>
            </button>
          </div>
          {menu.drawable && (
            <div className="selection-menu-row">
              <button className="menu-btn" onClick={() => s.callbacks.onAiSelection('improve', selectedElements())}>
                <SparkleIcon />
                <span>Mit KI verbessern</span>
              </button>
              <button className="menu-btn" onClick={() => s.callbacks.onAiSelection('text', selectedElements())}>
                <TextFromInkIcon />
                <span>In Text umwandeln</span>
              </button>
            </div>
          )}
          {colorsOpen && (
            <div className="selection-colors">
              {colors.map((c) => (
                <button key={c} className="swatch" onClick={() => recolorSelection(c)} aria-label={`Farbe ${c}`}>
                  <span style={{ background: c }} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}
