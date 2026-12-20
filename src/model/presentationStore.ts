import { cloneSlide, newSlide } from './factory'
import type { Presentation, Slide, SlideElement } from './types'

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

  setTitle(title: string) {
    const t = title.trim() || 'Ohne Titel'
    if (t === this.doc.title) return
    this.commit({ ...this.doc, title: t })
  }

  // ---------- Slides ----------

  /** Neue leere Slide nach der aktuellen */
  addSlide() {
    const slide = newSlide()
    this.insertAfterCurrent(slide)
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

  private updateSlide(slideId: string, fn: (s: Slide) => Slide) {
    const slides = this.doc.slides.map((s) => (s.id === slideId ? fn(s) : s))
    this.commit({ ...this.doc, slides }, slideId)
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
