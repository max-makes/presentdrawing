import type { Stroke } from './types'

/** Ein umkehrbarer Bearbeitungsschritt. */
interface Command {
  apply(strokes: Stroke[]): Stroke[]
  revert(strokes: Stroke[]): Stroke[]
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
    this.execute({
      apply: (s) => [...s, stroke],
      revert: (s) => s.filter((x) => x !== stroke),
    })
  }

  undo() {
    const cmd = this.undoStack.pop()
    if (!cmd) return
    this.redoStack.push(cmd)
    this.update(cmd.revert(this.state.strokes))
  }

  redo() {
    const cmd = this.redoStack.pop()
    if (!cmd) return
    this.undoStack.push(cmd)
    this.update(cmd.apply(this.state.strokes))
  }

  private execute(cmd: Command) {
    this.undoStack.push(cmd)
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
    this.redoStack = []
    this.update(cmd.apply(this.state.strokes))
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
