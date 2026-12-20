import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { AlignIcon, EraserIcon, GripIcon, LassoIcon, MarkerIcon, PenIcon, PencilIcon, ShapesIcon, TextIcon } from './icons'
import { STANDARD_COLORS, TOOL_LABELS, WIDTHS, hasColor, type ToolId, type ToolState, type useTools } from './tools'

type Actions = ReturnType<typeof useTools>[1]

const TOOL_ICONS: Record<ToolId, () => React.JSX.Element> = {
  pen: PenIcon,
  marker: MarkerIcon,
  pencil: PencilIcon,
  shape: ShapesIcon,
  text: TextIcon,
  eraser: EraserIcon,
  lasso: LassoIcon,
}
const TOOL_ORDER: ToolId[] = ['pen', 'marker', 'pencil', 'shape', 'text', 'eraser', 'lasso']
const NEXT_ALIGN = { left: 'center', center: 'right', right: 'left' } as const
const ALIGN_LABEL = { left: 'links', center: 'zentriert', right: 'rechts' }

/**
 * Tippen auf die Leiste soll die Textbox nicht verlassen (Tastatur bleibt offen):
 * Fokuswechsel verhindern – außer bei Eingabefeldern (Farbwähler, Regler).
 */
function keepFocus(e: React.PointerEvent | React.MouseEvent) {
  if (!(e.target instanceof HTMLInputElement) && !(e.target as HTMLElement).closest?.('label')) e.preventDefault()
}

const POS_KEY = 'presentdrawing.toolbarPos.v1'

interface Pos {
  x: number
  y: number
}

function loadPos(): Pos | null {
  try {
    return JSON.parse(localStorage.getItem(POS_KEY) ?? 'null')
  } catch {
    return null
  }
}

export default function Toolbar({ state, actions }: { state: ToolState; actions: Actions }) {
  const [panelOpen, setPanelOpen] = useState(false)
  const [pos, setPos] = useState<Pos | null>(loadPos)
  const barRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null)

  const active = state.active
  const isEraser = active === 'eraser'
  const isLasso = active === 'lasso'
  const isText = active === 'text'
  const settings = isEraser ? state.eraser : hasColor(active) ? state[active] : { width: 0 }
  const spec = WIDTHS[active]

  // Position in den sichtbaren Bereich zwingen (z. B. nach Drehen des iPad)
  const clamp = (p: Pos): Pos => {
    const bar = barRef.current
    const parent = bar?.offsetParent as HTMLElement | null
    if (!bar || !parent) return p
    const maxX = parent.clientWidth - bar.offsetWidth - 8
    const maxY = parent.clientHeight - bar.offsetHeight - 8
    return { x: Math.min(Math.max(8, p.x), maxX), y: Math.min(Math.max(8, p.y), maxY) }
  }

  useEffect(() => {
    if (!pos) return
    const onResize = () => setPos((p) => (p ? clamp(p) : p))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [pos === null])

  useEffect(() => {
    if (pos) localStorage.setItem(POS_KEY, JSON.stringify(pos))
    else localStorage.removeItem(POS_KEY)
  }, [pos])

  const onGripDown = (e: React.PointerEvent) => {
    const bar = barRef.current!
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Zeiger schon beendet
    }
    drag.current = { id: e.pointerId, dx: e.clientX - bar.offsetLeft, dy: e.clientY - bar.offsetTop }
  }
  const onGripMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    setPos(clamp({ x: e.clientX - d.dx, y: e.clientY - d.dy }))
  }
  const onGripUp = (e: React.PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null
  }

  const onToolTap = (id: ToolId) => {
    if (id === active) setPanelOpen((o) => !o && id !== 'lasso')
    else {
      actions.select(id)
      setPanelOpen(false)
    }
  }

  // Panel oberhalb der Leiste, wenn sie in der unteren Hälfte liegt, sonst darunter
  const parentH = (barRef.current?.offsetParent as HTMLElement | null)?.clientHeight ?? 800
  const panelAbove = pos ? pos.y > parentH / 2 : true

  const style: CSSProperties = pos ? { left: pos.x, top: pos.y, bottom: 'auto', transform: 'none' } : {}

  return (
    <div ref={barRef} className="toolbar" style={style} role="toolbar" aria-label="Werkzeuge" onMouseDown={keepFocus} onPointerDown={keepFocus}>
      <button
        className="grip"
        aria-label="Werkzeugleiste verschieben"
        onPointerDown={onGripDown}
        onPointerMove={onGripMove}
        onPointerUp={onGripUp}
        onPointerCancel={onGripUp}
        onDoubleClick={() => setPos(null)}
      >
        <GripIcon />
      </button>

      {TOOL_ORDER.map((id) => {
        const Icon = TOOL_ICONS[id]
        const color = hasColor(id) ? state[id].color : undefined
        return (
          <button
            key={id}
            className={`tool-btn ${id === active ? 'active' : ''}`}
            onClick={() => onToolTap(id)}
            aria-label={TOOL_LABELS[id]}
            aria-pressed={id === active}
            title={id === active ? `${TOOL_LABELS[id]} – Einstellungen` : TOOL_LABELS[id]}
          >
            <Icon />
            {color && <span className="tool-color" style={{ background: color }} />}
          </button>
        )
      })}

      {!isLasso && <span className="divider" />}

      {isLasso ? null : isEraser ? (
        <button
          className="mode-btn"
          onClick={() => actions.setEraserMode(state.eraser.mode === 'stroke' ? 'partial' : 'stroke')}
          aria-label="Radierer-Modus wechseln"
        >
          {state.eraser.mode === 'stroke' ? 'Ganzer Strich' : 'Teilweise'}
        </button>
      ) : (
        <button
          className="swatch active"
          onClick={() => setPanelOpen((o) => !o)}
          aria-label="Farbe wählen"
        >
          <span style={{ background: hasColor(active) ? state[active].color : undefined }} />
        </button>
      )}

      {isText ? (
        <>
          {spec.presets.map((w, i) => (
            <button
              key={i}
              className={`width-btn size-btn ${w === settings.width ? 'active' : ''}`}
              onClick={() => actions.setWidth(w)}
              aria-label={`Schriftgröße ${['klein', 'mittel', 'groß'][i]}`}
            >
              <span style={{ fontSize: 12 + i * 5 }}>A</span>
            </button>
          ))}
          <button
            className={`width-btn style-btn ${state.text.bold ? 'active' : ''}`}
            onClick={() => actions.setTextStyle({ bold: !state.text.bold })}
            aria-label="Fett"
            aria-pressed={state.text.bold}
          >
            <b>B</b>
          </button>
          <button
            className={`width-btn style-btn ${state.text.italic ? 'active' : ''}`}
            onClick={() => actions.setTextStyle({ italic: !state.text.italic })}
            aria-label="Kursiv"
            aria-pressed={state.text.italic}
          >
            <i>I</i>
          </button>
          <button
            className="width-btn style-btn"
            onClick={() => actions.setTextStyle({ align: NEXT_ALIGN[state.text.align] })}
            aria-label={`Ausrichtung: ${ALIGN_LABEL[state.text.align]}`}
            title={`Ausrichtung: ${ALIGN_LABEL[state.text.align]}`}
          >
            <AlignIcon align={state.text.align} />
          </button>
        </>
      ) : (
        !isLasso &&
        spec.presets.map((w, i) => (
          <button
            key={i}
            className={`width-btn ${w === settings.width ? 'active' : ''}`}
            onClick={() => actions.setWidth(w)}
            aria-label={`Stärke ${['fein', 'mittel', 'dick'][i]}`}
          >
            <span style={{ width: 4 + i * 5, height: 4 + i * 5 }} />
          </button>
        ))
      )}

      {panelOpen && (
        <ToolPanel
          state={state}
          actions={actions}
          above={panelAbove}
          onClose={() => setPanelOpen(false)}
        />
      )}
    </div>
  )
}

function ToolPanel({
  state,
  actions,
  above,
  onClose,
}: {
  state: ToolState
  actions: Actions
  above: boolean
  onClose(): void
}) {
  const active = state.active
  const isEraser = active === 'eraser'
  // Das Panel öffnet nur für Werkzeuge mit Farbe oder den Radierer
  const colorTool = hasColor(active) ? active : 'pen'
  const settings = isEraser ? state.eraser : state[colorTool]
  const spec = WIDTHS[active]
  /** Im Farbwähler gewählte, noch nicht bestätigte Farbe */
  const [pending, setPending] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const custom = state.recentColors

  // Antippen außerhalb schließt das Panel
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const bar = panelRef.current?.parentElement
      if (bar && e.target instanceof Node && !bar.contains(e.target)) onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [onClose])

  return (
    <div ref={panelRef} className={`tool-panel ${above ? 'above' : 'below'}`} role="dialog" aria-label={`${TOOL_LABELS[active]} – Einstellungen`}>
      <div className="panel-title">{TOOL_LABELS[active]}</div>

      {isEraser ? (
        <div className="segmented" role="radiogroup" aria-label="Radierer-Modus">
          <button className={state.eraser.mode === 'stroke' ? 'active' : ''} onClick={() => actions.setEraserMode('stroke')}>
            Ganzen Strich löschen
          </button>
          <button className={state.eraser.mode === 'partial' ? 'active' : ''} onClick={() => actions.setEraserMode('partial')}>
            Teile wegradieren
          </button>
        </div>
      ) : (
        <>
          <div className="color-grid">
            {STANDARD_COLORS.map((c) => (
              <button
                key={c}
                className={`swatch ${c === state[colorTool].color ? 'active' : ''}`}
                onClick={() => actions.setColor(c)}
                aria-label={`Farbe ${c}`}
              >
                <span style={{ background: c }} />
              </button>
            ))}
          </div>
          <div className="panel-label panel-label-row">
            <span>Meine Farben</span>
            {custom.length > 0 && (
              <button className="text-btn" onClick={() => setEditing((e) => !e)}>
                {editing ? 'Fertig' : 'Bearbeiten'}
              </button>
            )}
          </div>
          <div className="color-grid">
            {custom.map((c) => (
              <button
                key={c}
                className={`swatch ${!editing && c === state[colorTool].color ? 'active' : ''} ${editing ? 'removable' : ''}`}
                onClick={() => {
                  if (editing) {
                    actions.removeCustomColor(c)
                    if (custom.length === 1) setEditing(false)
                  } else actions.setColor(c)
                }}
                aria-label={editing ? `Farbe ${c} löschen` : `Meine Farbe ${c}`}
              >
                <span style={{ background: c }} />
                {editing && <i className="remove-badge" aria-hidden="true">×</i>}
              </button>
            ))}
            {!editing && (
              /* Das Farbfeld liegt unsichtbar über dem Knopf: iPadOS öffnet den Farbwähler nur bei echtem Antippen */
              <label className="swatch add" aria-label="Neue Farbe wählen">
                <span>+</span>
                <input
                  type="color"
                  className="color-overlay"
                  value={pending ?? state[colorTool].color}
                  onChange={(e) => setPending(e.target.value)}
                />
              </label>
            )}
          </div>
          {pending && (
            <div className="pending-color">
              <span className="pending-swatch" style={{ background: pending }} />
              <button className="btn" onClick={() => setPending(null)}>
                Verwerfen
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  actions.saveCustomColor(pending)
                  actions.setColor(pending)
                  setPending(null)
                }}
              >
                Übernehmen
              </button>
            </div>
          )}
        </>
      )}

      <div className="panel-label">
        {isEraser ? 'Größe' : active === 'text' ? 'Schriftgröße' : 'Stärke'}: {Math.round(settings.width)}
      </div>
      <div className="width-row">
        {spec.presets.map((w, i) => (
          <button
            key={i}
            className={`width-btn ${w === settings.width ? 'active' : ''}`}
            onClick={() => actions.setWidth(w)}
            aria-label={`Stärke ${['fein', 'mittel', 'dick'][i]}`}
          >
            <span style={{ width: 4 + i * 5, height: 4 + i * 5 }} />
          </button>
        ))}
        <input
          type="range"
          className="slider"
          min={spec.min}
          max={spec.max}
          step={1}
          value={settings.width}
          onChange={(e) => actions.setWidth(Number(e.target.value))}
          aria-label="Stärke frei einstellen"
        />
      </div>
    </div>
  )
}
