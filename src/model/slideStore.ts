import type { Stroke } from './types'

/** Ein Bearbeitungsschritt: Zustand vorher und nachher (nur Verweise, daher speichersparsam). */
interface Command {
  before: Stroke[]
  after: Stroke[]
}

export interface SlideState {
  strokes: Stroke[]
  canUndo: boolean
  canRedo: boolean
}

/** Mindestens 50 Schritte laut Anforderung; etwas Reserve. */
const HISTORY_LIMIT = 100

/**
 * Hält die Striche einer Slide und den Verlauf für Rückgängig/Wiederholen.
 * Wird über useSyncExternalStore an React angebunden.
 */
export class SlideStore {
  private undoStack: Command[] = []
  private redoStack: Command[] = []
  private listeners = new Set<() => void>()
  private state: SlideState = { strokes: [], canUndo: false, canRedo: false }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = () => this.state

  addStroke(stroke: Stroke) {
    this.replaceStrokes([...this.state.strokes, stroke])
  }

  /** Ersetzt die ganze Strichliste in einem Schritt (z. B. nach dem Radieren). */
  replaceStrokes(after: Stroke[]) {
    if (after === this.state.strokes) return
    this.undoStack.push({ before: this.state.strokes, after })
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
    this.redoStack = []
    this.update(after)
  }

  undo() {
    const cmd = this.undoStack.pop()
    if (!cmd) return
    this.redoStack.push(cmd)
    this.update(cmd.before)
  }

  redo() {
    const cmd = this.redoStack.pop()
    if (!cmd) return
    this.undoStack.push(cmd)
    this.update(cmd.after)
  }

  private update(strokes: Stroke[]) {
    this.state = {
      strokes,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    }
    this.listeners.forEach((l) => l())
  }
}
