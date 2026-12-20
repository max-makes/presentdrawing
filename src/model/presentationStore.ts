import { cloneSlide, isSlideEmpty, newLayer, newSlide } from './factory'
import type { Background, Layer, Presentation, Slide, SlideElement } from './types'

/** Höchstens 10 Ebenen pro Slide */
export const MAX_LAYERS = 10

/** Ein Bearbeitungsschritt: ganze Präsentation vorher und nachher (unveränderliche Daten, nur Verweise). */
interface Command {
  before: Presentation
  after: Presentation
  /** Slide, die nach Rückgängig bzw. Wiederholen angezeigt wird */
  slideBefore: string
  slideAfter: string
}

export interface EditorState {
  doc: Presentation
  currentSlideId: string
  canUndo: boolean
  canRedo: boolean
}

/** Mindestens 50 Schritte laut Anforderung; etwas Reserve. */
const HISTORY_LIMIT = 100

/**
 * Hält die geöffnete Präsentation, die aktuelle Slide und den Verlauf (pro Präsentation).
 * Alle Änderungen erzeugen eine neue, unveränderliche Präsentation (geteilte Teile bleiben gleich).
 * Wird über useSyncExternalStore an React angebunden.
 */
export class PresentationStore {
  private undoStack: Command[] = []
  private redoStack: Command[] = []
  private listeners = new Set<() => void>()
  private state: EditorState

  constructor(doc: Presentation) {
    this.state = { doc, currentSlideId: doc.slides[0].id, canUndo: false, canRedo: false }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = () => this.state

  get doc() {
    return this.state.doc
  }

  get currentSlide(): Slide {
    return this.doc.slides.find((s) => s.id === this.state.currentSlideId) ?? this.doc.slides[0]
  }

  selectSlide(id: string) {
    if (id === this.state.currentSlideId) return
    this.set({ currentSlideId: id })
  }

  // ---------- Inhalte ----------

  /** Elementliste einer Ebene ersetzen (neuer Strich, Radieren, …) */
  setLayerElements(slideId: string, layerId: string, elements: SlideElement[]) {
    this.updateSlide(slideId, (slide) => ({
      ...slide,
      layers: slide.layers.map((l) => (l.id === layerId ? { ...l, elements } : l)),
    }))
  }

  addElement(slideId: string, layerId: string, element: SlideElement) {
    const slide = this.doc.slides.find((s) => s.id === slideId)
    const layer = slide?.layers.find((l) => l.id === layerId)
    if (!layer) return
    this.setLayerElements(slideId, layerId, [...layer.elements, element])
  }

  /**
   * Elementliste einer bestimmten Ebene aus dem aktuellen Stand berechnen (z. B. Textbox übernehmen,
   * auch wenn inzwischen eine andere Slide angezeigt wird). Gibt fn dieselbe Liste zurück, passiert nichts.
   */
  updateLayerElements(slideId: string, layerId: string, fn: (elements: SlideElement[]) => SlideElement[]) {
    const slide = this.doc.slides.find((s) => s.id === slideId)
    const layer = slide?.layers.find((l) => l.id === layerId)
    if (!layer) return
    const next = fn(layer.elements)
    if (next === layer.elements) return
    this.updateSlide(slideId, (sl) => ({
      ...sl,
      layers: sl.layers.map((l) => (l.id === layerId ? { ...l, elements: next } : l)),
    }), false)
  }

  setBackground(slideId: string, background: Background) {
    const slide = this.doc.slides.find((s) => s.id === slideId)
    if (!slide || slide.background === background) return
    this.updateSlide(slideId, (sl) => ({ ...sl, background }))
  }

  setTitle(title: string) {
    const t = title.trim() || 'Ohne Titel'
    if (t === this.doc.title) return
    this.commit({ ...this.doc, title: t })
  }

  // ---------- Ebenen ----------

  /** Neue Ebene direkt über der angegebenen; gibt die neue Ebene zurück */
  addLayer(slideId: string, aboveLayerId: string): Layer | null {
    const slide = this.doc.slides.find((s) => s.id === slideId)
    if (!slide || slide.layers.length >= MAX_LAYERS) return null
    let n = slide.layers.length + 1
    while (slide.layers.some((l) => l.name === `Ebene ${n}`)) n++
    const layer = newLayer(`Ebene ${n}`)
    const index = slide.layers.findIndex((l) => l.id === aboveLayerId)
    const layers = [...slide.layers]
    layers.splice(index < 0 ? layers.length : index + 1, 0, layer)
    this.updateSlide(slideId, (sl) => ({ ...sl, layers }))
    return layer
  }

  updateLayer(slideId: string, layerId: string, patch: Partial<Pick<Layer, 'name' | 'visible' | 'locked'>>) {
    this.updateSlide(slideId, (slide) => ({
      ...slide,
      layers: slide.layers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
    }))
  }

  /** Ebene um einen Platz nach oben (+1) oder unten (−1) verschieben */
  moveLayer(slideId: string, layerId: string, dir: 1 | -1) {
    const slide = this.doc.slides.find((s) => s.id === slideId)
    if (!slide) return
    const i = slide.layers.findIndex((l) => l.id === layerId)
    const j = i + dir
    if (i < 0 || j < 0 || j >= slide.layers.length) return
    const layers = [...slide.layers]
    ;[layers[i], layers[j]] = [layers[j], layers[i]]
    this.updateSlide(slideId, (sl) => ({ ...sl, layers }))
  }

  /** Ebene löschen; die letzte Ebene bleibt immer erhalten */
  deleteLayer(slideId: string, layerId: string) {
    const slide = this.doc.slides.find((s) => s.id === slideId)
    if (!slide || slide.layers.length <= 1) return
    this.updateSlide(slideId, (sl) => ({ ...sl, layers: sl.layers.filter((l) => l.id !== layerId) }))
  }

  // ---------- Slides ----------

  /** Neue leere Slide nach der aktuellen (mit deren Hintergrund) */
  addSlide() {
    const slide = { ...newSlide(), background: this.currentSlide.background }
    this.insertAfterCurrent(slide)
  }

  /**
   * Slides am Ende anhängen (KI-Gliederung) – ein Rückgängig-Schritt, danach die erste neue Slide.
   * Besteht die Präsentation nur aus einer leeren Slide, wird diese ersetzt.
   */
  appendSlides(newSlides: Slide[]) {
    if (newSlides.length === 0) return
    const old = this.doc.slides
    const slides = old.length === 1 && isSlideEmpty(old[0]) ? newSlides : [...old, ...newSlides]
    this.commit({ ...this.doc, slides }, newSlides[0].id)
  }

  /**
   * Elemente einer Ebene durch neue ersetzen (KI: Handschrift, Skizze) – ein Rückgängig-Schritt.
   * Die neuen Elemente kommen an die Stelle des untersten ersetzten Elements.
   */
  replaceElements(slideId: string, layerId: string, removeIds: string[], add: SlideElement[]) {
    const remove = new Set(removeIds)
    this.updateLayerElements(slideId, layerId, (elements) => {
      const out: SlideElement[] = []
      let inserted = false
      for (const el of elements) {
        if (!remove.has(el.id)) out.push(el)
        else if (!inserted) {
          out.push(...add)
          inserted = true
        }
      }
      if (!inserted) out.push(...add)
      return out
    })
  }

  duplicateSlide() {
    this.insertAfterCurrent(cloneSlide(this.currentSlide))
  }

  deleteSlide(id = this.state.currentSlideId) {
    const slides = this.doc.slides
    const index = slides.findIndex((s) => s.id === id)
    if (index < 0) return
    if (slides.length === 1) {
      // Letzte Slide: durch eine leere ersetzen, damit die Präsentation nie leer ist
      const fresh = newSlide()
      this.commit({ ...this.doc, slides: [fresh] }, fresh.id)
      return
    }
    const next = slides.filter((s) => s.id !== id)
    const newCurrent = id === this.state.currentSlideId ? next[Math.min(index, next.length - 1)].id : this.state.currentSlideId
    this.commit({ ...this.doc, slides: next }, newCurrent)
  }

  moveSlide(from: number, to: number) {
    const slides = [...this.doc.slides]
    if (from === to || from < 0 || to < 0 || from >= slides.length || to >= slides.length) return
    const [moved] = slides.splice(from, 1)
    slides.splice(to, 0, moved)
    this.commit({ ...this.doc, slides })
  }

  // ---------- Verlauf ----------

  undo() {
    const cmd = this.undoStack.pop()
    if (!cmd) return
    this.redoStack.push(cmd)
    this.set({ doc: cmd.before, currentSlideId: this.validSlide(cmd.before, cmd.slideBefore) })
  }

  redo() {
    const cmd = this.redoStack.pop()
    if (!cmd) return
    this.undoStack.push(cmd)
    this.set({ doc: cmd.after, currentSlideId: this.validSlide(cmd.after, cmd.slideAfter) })
  }

  // ---------- intern ----------

  private insertAfterCurrent(slide: Slide) {
    const slides = [...this.doc.slides]
    const index = slides.findIndex((s) => s.id === this.state.currentSlideId)
    slides.splice(index + 1, 0, slide)
    this.commit({ ...this.doc, slides }, slide.id)
  }

  /** show: danach diese Slide anzeigen (sonst bleibt die aktuelle) */
  private updateSlide(slideId: string, fn: (s: Slide) => Slide, show = true) {
    const slides = this.doc.slides.map((s) => (s.id === slideId ? fn(s) : s))
    this.commit({ ...this.doc, slides }, show ? slideId : this.state.currentSlideId)
  }

  private commit(after: Presentation, currentAfter = this.state.currentSlideId) {
    after = { ...after, updatedAt: Date.now() }
    this.undoStack.push({
      before: this.doc,
      after,
      slideBefore: this.state.currentSlideId,
      slideAfter: currentAfter,
    })
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
    this.redoStack = []
    this.set({ doc: after, currentSlideId: currentAfter })
  }

  private validSlide(doc: Presentation, id: string) {
    return doc.slides.some((s) => s.id === id) ? id : doc.slides[0].id
  }

  private set(patch: Partial<EditorState>) {
    this.state = {
      ...this.state,
      ...patch,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    }
    this.listeners.forEach((l) => l())
  }
}
