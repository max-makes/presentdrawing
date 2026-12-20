import { useEffect, useState, useSyncExternalStore } from 'react'
import SlideCanvas from '../canvas/SlideCanvas'
import { defaultActiveLayer } from '../model/factory'
import { PresentationStore } from '../model/presentationStore'
import type { Presentation } from '../model/types'
import { AutoSaver, type SaveStatus } from '../storage/autosave'
import { loadPresentation } from '../storage/db'
import { alertDialog } from '../ui/dialog'
import { BackIcon, FitIcon, RedoIcon, SidebarIcon, UndoIcon } from './icons'
import SlideSidebar from './SlideSidebar'
import Toolbar from './Toolbar'
import { activeTool, useTools } from './tools'

const SIDEBAR_KEY = 'presentdrawing.sidebarOpen.v1'

/** Lädt eine Präsentation und öffnet den Editor. */
export default function EditorScreen({ id, onBack }: { id: string; onBack(): void }) {
  const [doc, setDoc] = useState<Presentation | null>(null)

  useEffect(() => {
    let cancelled = false
    loadPresentation(id)
      .then((p) => {
        if (cancelled) return
        if (p) setDoc(p)
        else {
          void alertDialog('Präsentation nicht gefunden')
          onBack()
        }
      })
      .catch((e) => {
        void alertDialog('Laden fehlgeschlagen', String(e?.message ?? e))
        onBack()
      })
    return () => {
      cancelled = true
    }
  }, [id])

  if (!doc) return <div className="loading">Lädt …</div>
  return <Editor key={doc.id} initial={doc} onBack={onBack} />
}

function Editor({ initial, onBack }: { initial: Presentation; onBack(): void }) {
  const [store] = useState(() => new PresentationStore(initial))
  const [saver] = useState(() => new AutoSaver(initial))
  const { doc, currentSlideId, canUndo, canRedo } = useSyncExternalStore(store.subscribe, store.getState)
  const [tools, toolActions] = useTools()
  const [fitRequest, setFitRequest] = useState(0)
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'false')
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [titleDraft, setTitleDraft] = useState<string | null>(null)

  const slide = doc.slides.find((s) => s.id === currentSlideId) ?? doc.slides[0]
  const layer = defaultActiveLayer(slide)

  // Automatisch speichern
  useEffect(() => {
    saver.onStatus = setSaveStatus
    return () => void saver.dispose()
  }, [saver])
  useEffect(() => saver.update(doc), [doc, saver])

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, String(sidebarOpen))
  }, [sidebarOpen])

  // Tastatur am Computer: Strg+Z / Strg+Umschalt+Z / Strg+Y
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === 'INPUT') return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) store.undo()
      else if ((key === 'z' && e.shiftKey) || key === 'y') store.redo()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store])

  const back = async () => {
    await saver.flush().catch(() => {})
    onBack()
  }

  const commitTitle = () => {
    if (titleDraft !== null) store.setTitle(titleDraft)
    setTitleDraft(null)
  }

  const slideIndex = doc.slides.indexOf(slide)

  return (
    <div className="editor">
      <header className="topbar">
        <button className="icon-btn" onClick={back} aria-label="Zur Bibliothek" title="Zur Bibliothek">
          <BackIcon />
        </button>
        <button
          className={`icon-btn ${sidebarOpen ? 'toggled' : ''}`}
          onClick={() => setSidebarOpen((o) => !o)}
          aria-label="Slide-Leiste ein-/ausblenden"
          aria-pressed={sidebarOpen}
          title="Slide-Leiste"
        >
          <SidebarIcon />
        </button>
        <input
          className="title-input"
          value={titleDraft ?? doc.title}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="Titel der Präsentation"
        />
        <span className={`save-status ${saveStatus}`} aria-live="polite">
          {saveStatus === 'error' ? 'Speichern fehlgeschlagen' : saveStatus === 'saved' ? 'Gespeichert' : 'Speichert …'}
        </span>
        <div className="topbar-actions">
          <button className="icon-btn" onClick={() => store.undo()} disabled={!canUndo} aria-label="Rückgängig" title="Rückgängig">
            <UndoIcon />
          </button>
          <button className="icon-btn" onClick={() => store.redo()} disabled={!canRedo} aria-label="Wiederholen" title="Wiederholen">
            <RedoIcon />
          </button>
          <button className="icon-btn" onClick={() => setFitRequest((n) => n + 1)} aria-label="Slide einpassen" title="Slide einpassen">
            <FitIcon />
          </button>
        </div>
        <span className="slide-counter">
          {slideIndex + 1} / {doc.slides.length}
        </span>
      </header>

      <div className="editor-body">
        {sidebarOpen && <SlideSidebar slides={doc.slides} currentId={slide.id} store={store} />}
        <div className="canvas-area">
          <SlideCanvas
            slide={slide}
            activeLayerId={layer.id}
            tool={activeTool(tools)}
            fitRequest={fitRequest}
            onStrokeEnd={(stroke) => store.addElement(slide.id, layer.id, stroke)}
            onLayerReplace={(elements) => store.setLayerElements(slide.id, layer.id, elements)}
            onUndo={() => store.undo()}
            onRedo={() => store.redo()}
          />
          <Toolbar state={tools} actions={toolActions} />
        </div>
      </div>
    </div>
  )
}
