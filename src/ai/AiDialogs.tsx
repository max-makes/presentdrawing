import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SLIDE_HEIGHT, SLIDE_WIDTH, type DrawnElement, type SlideElement } from '../model/types'
import { drawElement } from '../render/slideRender'
import { runAi } from './AiHost'
import type { DesignIdea } from './designIdeas'
import { ideaGuides } from './designIdeas'
import { boundsOfElements } from './imaging'
import { generateOutline, type Outline } from './outline'

/** Vorschau-Dialoge der KI-Funktionen. Erst „Übernehmen“ ändert die Präsentation. */

function AiDialog({ title, children, actions, onClose, wide }: { title: string; children: ReactNode; actions: ReactNode; onClose(): void; wide?: boolean }) {
  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ai-dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <div className="ai-dialog-body">{children}</div>
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  )
}

// ---------- Gliederung ----------

export type OutlineTarget = 'new' | 'append'

const OUTLINE_FORM_KEY = 'presentdrawing.outlineForm.v1'

export function OutlineDialog({
  canAppend,
  defaultTopic,
  onApply,
  onClose,
}: {
  /** Im Editor: Slides können an die aktuelle Präsentation angehängt werden */
  canAppend: boolean
  defaultTopic?: string
  onApply(outline: Outline, target: OutlineTarget): void
  onClose(): void
}) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(OUTLINE_FORM_KEY) ?? '{}') as { audience?: string; count?: number }
    } catch {
      return {}
    }
  })()
  const [topic, setTopic] = useState(defaultTopic ?? '')
  const [keywords, setKeywords] = useState('')
  const [audience, setAudience] = useState(saved.audience ?? '')
  const [count, setCount] = useState(saved.count ?? 8)
  const [result, setResult] = useState<Outline | null>(null)
  const [target, setTarget] = useState<OutlineTarget>(canAppend ? 'append' : 'new')

  const generate = async () => {
    localStorage.setItem(OUTLINE_FORM_KEY, JSON.stringify({ audience, count }))
    const r = await runAi('outline', 'Gliederung wird erstellt', (signal) =>
      generateOutline({ topic: topic.trim(), keywords, audience, count }, signal),
    )
    if (r) setResult(r)
  }

  if (!result) {
    return (
      <AiDialog
        title="Gliederung mit KI"
        onClose={onClose}
        actions={
          <>
            <button className="btn" onClick={onClose}>
              Abbrechen
            </button>
            <button className="btn btn-primary" disabled={!topic.trim()} onClick={() => void generate()}>
              Gliederung erzeugen
            </button>
          </>
        }
      >
        <label className="settings-field">
          <span>Thema</span>
          <input className="dialog-input" value={topic} autoFocus onChange={(e) => setTopic(e.target.value)} placeholder="z. B. Wasserkreislauf" />
        </label>
        <label className="settings-field">
          <span>Stichworte (optional)</span>
          <textarea className="dialog-input ai-textarea" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="Was soll vorkommen?" />
        </label>
        <label className="settings-field">
          <span>Zielgruppe (optional)</span>
          <input className="dialog-input" value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="z. B. 5. Klasse, Kundentermin" />
        </label>
        <label className="settings-field">
          <span>Anzahl Slides: {count}</span>
          <input type="range" min={3} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </label>
      </AiDialog>
    )
  }

  const titles = result.slides
  const setTitle = (i: number, t: string) => setResult({ ...result, slides: titles.map((s, j) => (j === i ? { titel: t } : s)) })
  const remove = (i: number) => setResult({ ...result, slides: titles.filter((_, j) => j !== i) })
  const valid = titles.some((s) => s.titel.trim())

  return (
    <AiDialog
      title="Vorschau: Gliederung"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" onClick={() => setResult(null)}>
            Zurück
          </button>
          <button
            className="btn btn-primary"
            disabled={!valid}
            onClick={() => onApply({ ...result, slides: titles.filter((s) => s.titel.trim()) }, target)}
          >
            Übernehmen
          </button>
        </>
      }
    >
      {target === 'new' && (
        <label className="settings-field">
          <span>Titel der Präsentation</span>
          <input className="dialog-input" value={result.titel} onChange={(e) => setResult({ ...result, titel: e.target.value })} />
        </label>
      )}
      <ol className="ai-outline">
        {titles.map((s, i) => (
          <li key={i}>
            <input className="dialog-input" value={s.titel} onChange={(e) => setTitle(i, e.target.value)} aria-label={`Titel Slide ${i + 1}`} />
            <button className="btn" onClick={() => remove(i)} aria-label={`Slide ${i + 1} entfernen`}>
              ✕
            </button>
          </li>
        ))}
      </ol>
      {canAppend && (
        <div className="segmented" role="radiogroup" aria-label="Ziel">
          <button className={target === 'append' ? 'active' : ''} onClick={() => setTarget('append')}>
            An diese Präsentation anhängen
          </button>
          <button className={target === 'new' ? 'active' : ''} onClick={() => setTarget('new')}>
            Neue Präsentation
          </button>
        </div>
      )}
      <p className="hint">Jede Slide bekommt oben eine Titel-Textbox, der Rest bleibt leer zum Zeichnen.</p>
    </AiDialog>
  )
}

// ---------- Text aus Handschrift ----------

export function HandwritingPreview({ text, onApply, onClose }: { text: string; onApply(text: string): void; onClose(): void }) {
  const [value, setValue] = useState(text)
  return (
    <AiDialog
      title="Vorschau: Text aus Handschrift"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" disabled={!value.trim()} onClick={() => onApply(value.trim())}>
            Übernehmen
          </button>
        </>
      }
    >
      <p>Erkannter Text – vor dem Übernehmen noch korrigierbar. Die Textbox ersetzt die ausgewählten Striche.</p>
      <textarea className="dialog-input ai-textarea large" value={value} onChange={(e) => setValue(e.target.value)} />
    </AiDialog>
  )
}

// ---------- Skizze verbessern ----------

/** Zeichnet Elemente in den gemeinsamen Ausschnitt (vorher/nachher gleich groß) */
function ElementsCanvas({ elements, bounds }: { elements: SlideElement[]; bounds: { x: number; y: number; w: number; h: number } }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const cssW = c.clientWidth || 300
    const scale = (cssW / bounds.w) * dpr
    c.width = Math.round(cssW * dpr)
    c.height = Math.round(bounds.h * scale)
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.setTransform(scale, 0, 0, scale, -bounds.x * scale, -bounds.y * scale)
    for (const el of elements) drawElement(ctx, el)
  }, [elements, bounds])
  return <canvas ref={ref} className="ai-preview-canvas" />
}

export function SketchPreview({
  before,
  after,
  onApply,
  onClose,
}: {
  before: SlideElement[]
  after: DrawnElement[]
  onApply(): void
  onClose(): void
}) {
  const [bounds] = useState(() => {
    const b = boundsOfElements([...before, ...after])
    const pad = 20
    return { x: b.minX - pad, y: b.minY - pad, w: b.maxX - b.minX + 2 * pad, h: b.maxY - b.minY + 2 * pad }
  })
  return (
    <AiDialog
      title="Vorschau: Skizze verbessern"
      wide
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" onClick={onApply}>
            Übernehmen
          </button>
        </>
      }
    >
      <div className="ai-compare">
        <figure>
          <ElementsCanvas elements={before} bounds={bounds} />
          <figcaption>Vorher</figcaption>
        </figure>
        <figure>
          <ElementsCanvas elements={after} bounds={bounds} />
          <figcaption>Nachher ({after.length} {after.length === 1 ? 'Element' : 'Elemente'}, bearbeitbar)</figcaption>
        </figure>
      </div>
    </AiDialog>
  )
}

// ---------- Gestaltungsideen ----------

function IdeaThumb({ idea }: { idea: DesignIdea }) {
  const guides = ideaGuides(idea)
  return (
    <svg className="ai-idea-thumb" viewBox={`0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}`} aria-hidden="true">
      <rect width={SLIDE_WIDTH} height={SLIDE_HEIGHT} fill="#fff" />
      {guides.map((g, i) => (
        <g key={i}>
          <rect x={g.x} y={g.y} width={g.width} height={g.height} fill="rgba(124,58,237,0.06)" stroke="#7c3aed" strokeWidth={8} strokeDasharray="28 20" />
          <text x={g.x + 20} y={g.y + 70} fontSize={56} fill="#5b21b6" fontFamily="system-ui, sans-serif">
            {g.label.length > 28 ? g.label.slice(0, 27) + '…' : g.label}
          </text>
        </g>
      ))}
    </svg>
  )
}

export function DesignIdeasDialog({ ideas, onApply, onClose }: { ideas: DesignIdea[]; onApply(idea: DesignIdea): void; onClose(): void }) {
  const [chosen, setChosen] = useState(0)
  return (
    <AiDialog
      title="Ideen für diese Slide"
      wide
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" onClick={() => onApply(ideas[chosen])}>
            Übernehmen
          </button>
        </>
      }
    >
      <div className="ai-ideas" role="radiogroup" aria-label="Vorschläge">
        {ideas.map((idea, i) => (
          <button key={i} role="radio" aria-checked={i === chosen} className={`ai-idea ${i === chosen ? 'active' : ''}`} onClick={() => setChosen(i)}>
            <IdeaThumb idea={idea} />
            <strong>{idea.name}</strong>
            <span className="ai-idea-layout">{idea.layout}</span>
            <ul>
              {idea.zeichenideen.map((z, j) => (
                <li key={j}>{z}</li>
              ))}
            </ul>
          </button>
        ))}
      </div>
      <p className="hint">Der gewählte Vorschlag erscheint als gestrichelte Hilfsrahmen. Sie gehören nicht zur Slide und lassen sich im KI-Menü ausblenden.</p>
    </AiDialog>
  )
}
