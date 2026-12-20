import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import SlideCanvas from '../canvas/SlideCanvas'
import { defaultActiveLayer } from '../model/factory'
import { PresentationStore } from '../model/presentationStore'
import { SLIDE_HEIGHT, SLIDE_WIDTH, newId, type Background, type DrawnElement, type ImageElement, type Presentation, type SlideElement, type TextBox } from '../model/types'
import { AutoSaver, type SaveStatus } from '../storage/autosave'
import { loadPresentation, savePresentation } from '../storage/db'
import { DesignIdeasDialog, HandwritingPreview, OutlineDialog, SketchPreview } from '../ai/AiDialogs'
import { runAi } from '../ai/AiHost'
import { generateDesignIdeas, ideaGuides, type DesignIdea } from '../ai/designIdeas'
import type { SlideGuides } from '../ai/guides'
import { recognizeHandwriting } from '../ai/handwriting'
import { improveSketch } from '../ai/improveSketch'
import { createOutlinePresentation, outlineSlides } from '../ai/outline'
import { ImageFormatError, releaseBitmaps, storeImageFile } from '../storage/images'
import { alertDialog } from '../ui/dialog'
import ExportDialog from '../export/ExportDialog'
import Presenter from '../present/Presenter'
import {
  BackIcon, BackgroundIcon, ExportIcon, FitIcon, ImageIcon, LayersIcon, PlayIcon, RedoIcon, SidebarIcon, SparkleIcon, UndoIcon,
} from './icons'
import LayerPanel from './LayerPanel'
import SlideSidebar from './SlideSidebar'
import Toolbar from './Toolbar'
import { STANDARD_COLORS, activeTool, useTools } from './tools'

const SIDEBAR_KEY = 'presentdrawing.sidebarOpen.v1'
const LAYERS_KEY = 'presentdrawing.layersOpen.v1'

/** Lädt eine Präsentation und öffnet den Editor. */
export default function EditorScreen({ id, onBack, onOpen }: { id: string; onBack(): void; onOpen(id: string): void }) {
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
  return <Editor key={doc.id} initial={doc} onBack={onBack} onOpen={onOpen} />
}

/** Offene Vorschau einer KI-Funktion (ändert erst mit „Übernehmen“ etwas) */
type AiPreview =
  | { kind: 'outline' }
  | { kind: 'handwriting'; slideId: string; layerId: string; box: TextBox; replaces: string[] }
  | { kind: 'sketch'; slideId: string; layerId: string; before: SlideElement[]; after: DrawnElement[]; replaces: string[] }
  | { kind: 'design'; slideId: string; ideas: DesignIdea[] }

function Editor({ initial, onBack, onOpen }: { initial: Presentation; onBack(): void; onOpen(id: string): void }) {
  const [store] = useState(() => new PresentationStore(initial))
  const [saver] = useState(() => new AutoSaver(initial))
  const { doc, currentSlideId, canUndo, canRedo } = useSyncExternalStore(store.subscribe, store.getState)
  const [tools, toolActions] = useTools()
  const [fitRequest, setFitRequest] = useState(0)
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'false')
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  const [layersOpen, setLayersOpen] = useState(() => localStorage.getItem(LAYERS_KEY) === 'true')
  /** Gewählte Ebene je Slide (nur für diese Sitzung) */
  const [activeLayers, setActiveLayers] = useState<Record<string, string>>({})
  const [hint, setHint] = useState<string | null>(null)
  const hintTimer = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const [selectRequest, setSelectRequest] = useState<{ ids: string[]; token: number } | null>(null)
  const [bgOpen, setBgOpen] = useState(false)
  const [presentOpen, setPresentOpen] = useState(false)
  /** Präsentation läuft ab dieser Slide (Index) */
  const [presenting, setPresenting] = useState<number | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiPreview, setAiPreview] = useState<AiPreview | null>(null)
  /** Hilfsrahmen der Gestaltungsideen je Slide (nur diese Sitzung, nicht Teil der Präsentation) */
  const [guides, setGuides] = useState<Record<string, SlideGuides>>({})
  const [guidesVisible, setGuidesVisible] = useState(true)

  const slide = doc.slides.find((s) => s.id === currentSlideId) ?? doc.slides[0]
  const layer = slide.layers.find((l) => l.id === activeLayers[slide.id]) ?? defaultActiveLayer(slide)
  const layerBlocked = layer.locked
    ? `Die Ebene „${layer.name}“ ist gesperrt.`
    : !layer.visible
      ? `Die Ebene „${layer.name}“ ist ausgeblendet.`
      : null

  const showHint = (text: string) => {
    setHint(text)
    clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => setHint(null), 2200)
  }

  // Automatisch speichern
  useEffect(() => {
    saver.onStatus = setSaveStatus
    return () => {
      void saver.dispose()
      releaseBitmaps()
    }
  }, [saver])
  useEffect(() => saver.update(doc), [doc, saver])

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, String(sidebarOpen))
  }, [sidebarOpen])
  useEffect(() => {
    localStorage.setItem(LAYERS_KEY, String(layersOpen))
  }, [layersOpen])

  // Tastatur am Computer: Strg+Z / Strg+Umschalt+Z / Strg+Y
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (!(e.ctrlKey || e.metaKey) || tag === 'INPUT' || tag === 'TEXTAREA') return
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

  /** Bild aus der Fotos- oder Dateien-App: Mitte der aktiven Ebene, höchstens halbe Slide-Breite */
  const insertImage = async (file: File) => {
    if (layerBlocked) {
      showHint(layerBlocked)
      return
    }
    const slideId = slide.id
    const layerId = layer.id
    try {
      const rec = await storeImageFile(file)
      const k = Math.min(1, SLIDE_WIDTH / 2 / rec.width, (SLIDE_HEIGHT * 0.8) / rec.height)
      const width = rec.width * k
      const height = rec.height * k
      const el: ImageElement = {
        id: newId(),
        type: 'image',
        x: (SLIDE_WIDTH - width) / 2,
        y: (SLIDE_HEIGHT - height) / 2,
        width,
        height,
        rotation: 0,
        imageId: rec.id,
      }
      store.addElement(slideId, layerId, el)
      setSelectRequest({ ids: [el.id], token: Date.now() })
    } catch (e) {
      const msg = e instanceof ImageFormatError ? e.message : String((e as Error)?.message ?? e)
      void alertDialog('Bild konnte nicht eingefügt werden', msg)
    }
  }

  const slideIndex = doc.slides.indexOf(slide)
  const slideGuides = guides[slide.id]

  // ---------- KI ----------

  /** Lasso-Auswahl: „Mit KI verbessern“ bzw. „In Text umwandeln“ */
  const aiSelection = async (action: 'improve' | 'text', elements: SlideElement[]) => {
    const slideId = slide.id
    const layerId = layer.id
    if (action === 'text') {
      const r = await runAi('handwriting', 'Handschrift wird gelesen', (signal) => recognizeHandwriting(elements, signal))
      if (r) setAiPreview({ kind: 'handwriting', slideId, layerId, box: r.box, replaces: r.replaces })
    } else {
      const r = await runAi('sketch', 'Skizze wird verbessert', (signal) => improveSketch(elements, signal))
      if (r) setAiPreview({ kind: 'sketch', slideId, layerId, before: elements.filter((e) => r.replaces.includes(e.id)), after: r.elements, replaces: r.replaces })
    }
  }

  const designIdeas = async () => {
    setAiOpen(false)
    const target = slide
    const r = await runAi('design', 'Ideen für diese Slide', (signal) => generateDesignIdeas(target, doc.title, slideIndex + 1, signal))
    if (r) setAiPreview({ kind: 'design', slideId: target.id, ideas: r })
  }

  const replaceWithAi = (slideId: string, layerId: string, replaces: string[], add: SlideElement[]) => {
    store.replaceElements(slideId, layerId, replaces, add)
    if (store.getState().currentSlideId === slideId) setSelectRequest({ ids: add.map((e) => e.id), token: Date.now() })
  }

  const aiDialog = (() => {
    const p = aiPreview
    if (!p) return null
    const close = () => setAiPreview(null)
    switch (p.kind) {
      case 'outline':
        return (
          <OutlineDialog
            canAppend
            defaultTopic={doc.title === 'Neue Präsentation' ? '' : doc.title}
            onClose={close}
            onApply={async (outline, target) => {
              close()
              const titles = outline.slides.map((s) => s.titel)
              if (target === 'append') {
                store.appendSlides(outlineSlides(titles, slide.background))
                return
              }
              const p2 = createOutlinePresentation(outline.titel || 'Neue Präsentation', titles)
              await savePresentation(p2)
              await saver.flush().catch(() => {})
              onOpen(p2.id)
            }}
          />
        )
      case 'handwriting':
        return (
          <HandwritingPreview
            text={p.box.text}
            onClose={close}
            onApply={(text) => {
              close()
              replaceWithAi(p.slideId, p.layerId, p.replaces, [{ ...p.box, text }])
            }}
          />
        )
      case 'sketch':
        return (
          <SketchPreview
            before={p.before}
            after={p.after}
            onClose={close}
            onApply={() => {
              close()
              replaceWithAi(p.slideId, p.layerId, p.replaces, p.after)
            }}
          />
        )
      case 'design':
        return (
          <DesignIdeasDialog
            ideas={p.ideas}
            onClose={close}
            onApply={(idea) => {
              close()
              setGuides((g) => ({ ...g, [p.slideId]: { slideId: p.slideId, name: idea.name, guides: ideaGuides(idea) } }))
              setGuidesVisible(true)
            }}
          />
        )
    }
  })()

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
          <button className="icon-btn" onClick={() => fileRef.current?.click()} aria-label="Bild einfügen" title="Bild einfügen">
            <ImageIcon />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void insertImage(file)
            }}
          />
          <div className="popover-anchor">
            <button
              className={`icon-btn ${bgOpen ? 'toggled' : ''}`}
              onClick={() => setBgOpen((o) => !o)}
              aria-label="Hintergrund der Slide"
              aria-expanded={bgOpen}
              title="Hintergrund"
            >
              <BackgroundIcon />
            </button>
            {bgOpen && (
              <BackgroundPicker
                value={slide.background}
                onChange={(bg) => store.setBackground(slide.id, bg)}
                onClose={() => setBgOpen(false)}
              />
            )}
          </div>
          <button className="icon-btn" onClick={() => setFitRequest((n) => n + 1)} aria-label="Slide einpassen" title="Slide einpassen">
            <FitIcon />
          </button>
          <div className="popover-anchor">
            <button
              className={`icon-btn ${presentOpen ? 'toggled' : ''}`}
              onClick={() => setPresentOpen((o) => !o)}
              aria-label="Präsentieren"
              aria-expanded={presentOpen}
              title="Präsentieren"
            >
              <PlayIcon />
            </button>
            {presentOpen && (
              <Popover onClose={() => setPresentOpen(false)} className="menu-popover">
                <button className="menu-item" onClick={() => { setPresentOpen(false); setPresenting(0) }}>
                  Ab der ersten Slide
                </button>
                <button className="menu-item" onClick={() => { setPresentOpen(false); setPresenting(slideIndex) }}>
                  Ab dieser Slide ({slideIndex + 1})
                </button>
              </Popover>
            )}
          </div>
          <div className="popover-anchor">
            <button
              className={`icon-btn ${aiOpen ? 'toggled' : ''}`}
              onClick={() => setAiOpen((o) => !o)}
              aria-label="KI-Menü"
              aria-expanded={aiOpen}
              title="KI"
            >
              <SparkleIcon />
            </button>
            {aiOpen && (
              <Popover onClose={() => setAiOpen(false)} className="menu-popover ai-menu">
                <button className="menu-item" onClick={() => { setAiOpen(false); setAiPreview({ kind: 'outline' }) }}>
                  Gliederung mit KI
                </button>
                <button className="menu-item" onClick={() => void designIdeas()}>
                  Ideen für diese Slide
                </button>
                {slideGuides && (
                  <>
                    <button className="menu-item" onClick={() => setGuidesVisible((v) => !v)}>
                      {guidesVisible ? 'Hilfsrahmen ausblenden' : 'Hilfsrahmen einblenden'}
                    </button>
                    <button
                      className="menu-item"
                      onClick={() => {
                        setAiOpen(false)
                        setGuides((g) => {
                          const next = { ...g }
                          delete next[slide.id]
                          return next
                        })
                      }}
                    >
                      Hilfsrahmen entfernen
                    </button>
                  </>
                )}
                <p className="menu-note">Skizze verbessern und Text aus Handschrift: Striche mit dem Lasso auswählen.</p>
              </Popover>
            )}
          </div>
          <button className="icon-btn" onClick={() => setExportOpen(true)} aria-label="Exportieren" title="Exportieren">
            <ExportIcon />
          </button>
          <button
            className={`icon-btn ${layersOpen ? 'toggled' : ''}`}
            onClick={() => setLayersOpen((o) => !o)}
            aria-label="Ebenen ein-/ausblenden"
            aria-pressed={layersOpen}
            title="Ebenen"
          >
            <LayersIcon />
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
            layerBlocked={layerBlocked}
            tool={activeTool(tools)}
            colors={[...STANDARD_COLORS, ...tools.recentColors]}
            fitRequest={fitRequest}
            onElementAdd={(element) => store.addElement(slide.id, layer.id, element)}
            onLayerReplace={(elements) => store.setLayerElements(slide.id, layer.id, elements)}
            onLayerUpdate={(slideId, layerId, fn) => store.updateLayerElements(slideId, layerId, fn)}
            onTextStyle={toolActions.setTextStyle}
            selectRequest={selectRequest}
            onHint={showHint}
            onUndo={() => store.undo()}
            onRedo={() => store.redo()}
            guides={slideGuides && guidesVisible ? slideGuides.guides : null}
            onAiSelection={(action, elements) => void aiSelection(action, elements)}
          />
          <Toolbar state={tools} actions={toolActions} />
          {hint && (
            <div className="canvas-hint" role="status">
              {hint}
            </div>
          )}
        </div>
        {layersOpen && (
          <LayerPanel
            slide={slide}
            activeLayerId={layer.id}
            onActivate={(id) => setActiveLayers((m) => ({ ...m, [slide.id]: id }))}
            store={store}
          />
        )}
      </div>
      {presenting !== null && <Presenter slides={doc.slides} start={presenting} onExit={() => setPresenting(null)} />}
      {exportOpen && <ExportDialog doc={doc} onClose={() => setExportOpen(false)} />}
      {aiDialog}
    </div>
  )
}

/** Kleines Menü unter einem Knopf der oberen Leiste; Antippen außerhalb schließt es */
function Popover({ onClose, className, children }: { onClose(): void; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const anchor = ref.current?.parentElement
      if (anchor && e.target instanceof Node && !anchor.contains(e.target)) onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [onClose])
  return (
    <div ref={ref} className={`popover ${className ?? ''}`}>
      {children}
    </div>
  )
}

const BACKGROUNDS: { value: Background; label: string }[] = [
  { value: 'white', label: 'Weiß' },
  { value: 'grid', label: 'Kariert' },
  { value: 'dots', label: 'Punkte' },
  { value: 'lines', label: 'Linien' },
]

function BackgroundPicker({ value, onChange, onClose }: { value: Background; onChange(bg: Background): void; onClose(): void }) {
  return (
    <Popover onClose={onClose} className="bg-picker">
      {BACKGROUNDS.map((b) => (
        <button
          key={b.value}
          role="radio"
          aria-checked={b.value === value}
          className={`bg-option ${b.value === value ? 'active' : ''}`}
          onClick={() => onChange(b.value)}
        >
          <span className={`bg-preview bg-${b.value}`} />
          <span>{b.label}</span>
        </button>
      ))}
    </Popover>
  )
}
