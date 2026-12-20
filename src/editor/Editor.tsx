import { useEffect, useState, useSyncExternalStore } from 'react'
import SlideCanvas from '../canvas/SlideCanvas'
import { SlideStore } from '../model/slideStore'
import { FitIcon, RedoIcon, UndoIcon } from './icons'

const COLORS = ['#1d1d1f', '#2f5bea', '#e5484d', '#30a46c']
const WIDTHS = [
  { label: 'Fein', value: 4 },
  { label: 'Mittel', value: 8 },
  { label: 'Dick', value: 16 },
]

export default function Editor() {
  const [store] = useState(() => new SlideStore())
  const { strokes, canUndo, canRedo } = useSyncExternalStore(store.subscribe, store.getState)
  const [color, setColor] = useState(COLORS[0])
  const [width, setWidth] = useState(WIDTHS[1].value)
  const [fitRequest, setFitRequest] = useState(0)

  // Tastatur am Computer: Strg+Z / Strg+Umschalt+Z / Strg+Y
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) store.undo()
      else if ((key === 'z' && e.shiftKey) || key === 'y') store.redo()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store])

  return (
    <div className="editor">
      <header className="topbar">
        <h1 className="title">Presentdrawing</h1>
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
        <span className="version">{__APP_VERSION__}</span>
      </header>

      <SlideCanvas
        strokes={strokes}
        color={color}
        width={width}
        fitRequest={fitRequest}
        onStrokeEnd={(stroke) => store.addStroke(stroke)}
        onUndo={() => store.undo()}
        onRedo={() => store.redo()}
      />

      <div className="toolbar" role="toolbar" aria-label="Werkzeuge">
        {COLORS.map((c) => (
          <button
            key={c}
            className={`swatch ${c === color ? 'active' : ''}`}
            onClick={() => setColor(c)}
            aria-label={`Farbe ${c}`}
          >
            <span style={{ background: c }} />
          </button>
        ))}
        <span className="divider" />
        {WIDTHS.map((w) => (
          <button
            key={w.value}
            className={`width-btn ${w.value === width ? 'active' : ''}`}
            onClick={() => setWidth(w.value)}
            aria-label={`Strichstärke ${w.label}`}
          >
            <span style={{ width: w.value / 1.5 + 2, height: w.value / 1.5 + 2 }} />
          </button>
        ))}
      </div>
    </div>
  )
}
