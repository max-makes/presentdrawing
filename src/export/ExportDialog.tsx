import { useState } from 'react'
import type { Presentation } from '../model/types'
import { safeFilename, shareOrDownload } from '../storage/backup'

type Format = 'pdf' | 'pptx'

type Phase =
  | { kind: 'setup' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'ready'; blob: Blob; filename: string }
  | { kind: 'error'; message: string }

const BG_KEY = 'presentdrawing.exportBackground.v1'
const FORMAT_KEY = 'presentdrawing.exportFormat.v1'

/** Export der ganzen Präsentation als PDF oder PowerPoint (ohne ausgeblendete Ebenen). */
export default function ExportDialog({ doc, onClose }: { doc: Presentation; onClose(): void }) {
  const [format, setFormat] = useState<Format>(() => (localStorage.getItem(FORMAT_KEY) === 'pptx' ? 'pptx' : 'pdf'))
  const [background, setBackground] = useState(() => localStorage.getItem(BG_KEY) !== 'false')
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' })

  const run = async () => {
    localStorage.setItem(FORMAT_KEY, format)
    localStorage.setItem(BG_KEY, String(background))
    setPhase({ kind: 'running', done: 0, total: doc.slides.length })
    try {
      const progress = (done: number, total: number) => setPhase({ kind: 'running', done, total })
      // Bibliotheken erst beim Export laden
      const blob =
        format === 'pdf'
          ? await (await import('./pdfExport')).exportPdf(doc, { background }, progress)
          : await (await import('./pptxExport')).exportPptx(doc, { background }, progress)
      const typed =
        format === 'pdf'
          ? new Blob([blob], { type: 'application/pdf' })
          : new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
      setPhase({ kind: 'ready', blob: typed, filename: `${safeFilename(doc.title)}.${format}` })
    } catch (e) {
      console.error('Export fehlgeschlagen', e)
      setPhase({ kind: 'error', message: String((e as Error)?.message ?? e) })
    }
  }

  const share = async () => {
    if (phase.kind !== 'ready') return
    const result = await shareOrDownload(phase.blob, phase.filename)
    if (result !== 'cancelled') onClose()
  }

  const busy = phase.kind === 'running'

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog export-dialog" role="dialog" aria-modal="true" aria-label="Exportieren">
        <h2>Exportieren</h2>
        {phase.kind === 'setup' && (
          <>
            <div className="segmented" role="radiogroup" aria-label="Format">
              <button role="radio" aria-checked={format === 'pdf'} className={format === 'pdf' ? 'active' : ''} onClick={() => setFormat('pdf')}>
                PDF
              </button>
              <button role="radio" aria-checked={format === 'pptx'} className={format === 'pptx' ? 'active' : ''} onClick={() => setFormat('pptx')}>
                PowerPoint
              </button>
            </div>
            <p className="export-hint">
              {format === 'pdf'
                ? 'Eine Seite pro Slide. Text bleibt auswählbar.'
                : 'Eine Folie pro Slide. Textboxen werden bearbeitbare Textfelder, Zeichnungen kommen als Bilder.'}{' '}
              Ausgeblendete Ebenen werden nicht exportiert.
            </p>
            <label className="switch-row">
              <span>Hintergrundmuster</span>
              <input type="checkbox" className="switch" checked={background} onChange={(e) => setBackground(e.target.checked)} />
            </label>
            <div className="dialog-actions">
              <button className="btn" onClick={onClose}>
                Abbrechen
              </button>
              <button className="btn btn-primary" onClick={run}>
                Exportieren
              </button>
            </div>
          </>
        )}
        {phase.kind === 'running' && (
          <>
            <p>
              Slide {Math.min(phase.done + 1, phase.total)} von {phase.total} wird erstellt …
            </p>
            <progress className="export-progress" value={phase.done} max={phase.total} />
          </>
        )}
        {phase.kind === 'ready' && (
          <>
            <p>
              „{phase.filename}“ ist fertig ({(phase.blob.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB).
            </p>
            <div className="dialog-actions">
              <button className="btn" onClick={onClose}>
                Schließen
              </button>
              <button className="btn btn-primary" onClick={share}>
                Teilen / Sichern
              </button>
            </div>
          </>
        )}
        {phase.kind === 'error' && (
          <>
            <p>Der Export ist fehlgeschlagen: {phase.message}</p>
            <div className="dialog-actions">
              <button className="btn" onClick={onClose}>
                Schließen
              </button>
              <button className="btn btn-primary" onClick={() => setPhase({ kind: 'setup' })}>
                Erneut versuchen
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
