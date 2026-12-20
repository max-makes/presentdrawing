import type { Presentation, Slide } from '../model/types'
import { canvasToBlob, renderThumbnail } from '../render/slideRender'
import { savePresentationDelta } from './db'
import { ensureSlideImages } from './images'

const DELAY_MS = 1000
const THUMB_WIDTH = 384

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error'

/**
 * Speichert eine Präsentation automatisch ca. 1 s nach der letzten Änderung.
 * Es werden nur geänderte Slides geschrieben (Vergleich per Objektverweis – die Daten sind unveränderlich).
 * Beim Verlassen der App (Seite verborgen) wird sofort gespeichert.
 */
export class AutoSaver {
  private saved: Presentation
  private latest: Presentation
  private timer = 0
  private running: Promise<void> | null = null
  onStatus: (s: SaveStatus) => void = () => {}

  constructor(initial: Presentation) {
    this.saved = initial
    this.latest = initial
    document.addEventListener('visibilitychange', this.onHide)
    window.addEventListener('pagehide', this.flushNow)
  }

  dispose() {
    document.removeEventListener('visibilitychange', this.onHide)
    window.removeEventListener('pagehide', this.flushNow)
    return this.flush()
  }

  update(doc: Presentation) {
    if (doc === this.latest) return
    this.latest = doc
    this.onStatus('pending')
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.flush(), DELAY_MS)
  }

  private onHide = () => {
    if (document.visibilityState === 'hidden') void this.flush()
  }

  private flushNow = () => void this.flush()

  /** Ausstehende Änderungen sofort speichern. */
  async flush(): Promise<void> {
    clearTimeout(this.timer)
    if (this.running) await this.running
    if (this.latest === this.saved) return
    this.running = this.write(this.latest).finally(() => (this.running = null))
    return this.running
  }

  private async write(doc: Presentation) {
    const before = this.saved
    this.onStatus('saving')
    try {
      const oldById = new Map(before.slides.map((s) => [s.id, s]))
      const changed: Slide[] = doc.slides.filter((s) => oldById.get(s.id) !== s)
      const keep = new Set(doc.slides.map((s) => s.id))
      const removed = before.slides.filter((s) => !keep.has(s.id)).map((s) => s.id)
      // Vorschaubild nur neu erzeugen, wenn sich die erste Slide geändert hat
      let thumb: Blob | undefined
      if (doc.slides[0] !== before.slides[0] || before === doc) {
        await ensureSlideImages(doc.slides[0])
        thumb = await canvasToBlob(renderThumbnail(doc.slides[0], THUMB_WIDTH))
      }
      await savePresentationDelta({ ...doc, updatedAt: Date.now() }, changed, removed, thumb)
      this.saved = doc
      this.onStatus(this.latest === doc ? 'saved' : 'pending')
    } catch (e) {
      console.error('Speichern fehlgeschlagen', e)
      this.onStatus('error')
      throw e
    }
  }
}
