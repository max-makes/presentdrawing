import { MAX_LAYERS, type PresentationStore } from '../model/presentationStore'
import type { Slide } from '../model/types'
import { confirmDialog, promptDialog } from '../ui/dialog'
import { DownIcon, EditIcon, EyeIcon, LockIcon, PlusIcon, TrashIcon, UpIcon } from './icons'

interface Props {
  slide: Slide
  activeLayerId: string
  onActivate(layerId: string): void
  store: PresentationStore
}

/** Ebenen der aktuellen Slide, oberste Ebene oben. */
export default function LayerPanel({ slide, activeLayerId, onActivate, store }: Props) {
  const layers = [...slide.layers].reverse()
  const full = slide.layers.length >= MAX_LAYERS

  const add = () => {
    const layer = store.addLayer(slide.id, activeLayerId)
    if (layer) onActivate(layer.id)
  }

  const rename = async (id: string, name: string) => {
    const next = await promptDialog({ title: 'Ebene umbenennen', value: name, confirmLabel: 'Umbenennen' })
    if (next?.trim() && next.trim() !== name) store.updateLayer(slide.id, id, { name: next.trim() })
  }

  const remove = async (id: string, name: string, count: number) => {
    if (count > 0) {
      const ok = await confirmDialog({
        title: `Ebene „${name}“ löschen?`,
        message: `Sie enthält ${count} ${count === 1 ? 'Element' : 'Elemente'}. Rückgängig ist möglich.`,
        confirmLabel: 'Löschen',
        danger: true,
      })
      if (!ok) return
    }
    store.deleteLayer(slide.id, id)
  }

  return (
    <aside className="layer-panel" aria-label="Ebenen">
      <div className="layer-panel-head">
        <span>Ebenen</span>
        <button
          className="icon-btn"
          onClick={add}
          disabled={full}
          aria-label="Ebene hinzufügen"
          title={full ? `Höchstens ${MAX_LAYERS} Ebenen` : 'Ebene hinzufügen'}
        >
          <PlusIcon />
        </button>
      </div>
      <ul className="layer-list">
        {layers.map((layer) => {
          const index = slide.layers.indexOf(layer)
          const active = layer.id === activeLayerId
          return (
            <li key={layer.id} className={`layer-row ${active ? 'active' : ''} ${layer.visible ? '' : 'hidden-layer'}`}>
              <button className="layer-name" onClick={() => onActivate(layer.id)} aria-pressed={active}>
                <span className="layer-title">{layer.name}</span>
                <span className="layer-count">
                  {layer.elements.length} {layer.elements.length === 1 ? 'Element' : 'Elemente'}
                </span>
              </button>
              <div className="layer-actions">
                <button
                  className={`icon-btn small ${layer.visible ? '' : 'off'}`}
                  onClick={() => store.updateLayer(slide.id, layer.id, { visible: !layer.visible })}
                  aria-label={layer.visible ? 'Ebene ausblenden' : 'Ebene einblenden'}
                  aria-pressed={!layer.visible}
                >
                  <EyeIcon off={!layer.visible} />
                </button>
                <button
                  className={`icon-btn small ${layer.locked ? 'on' : ''}`}
                  onClick={() => store.updateLayer(slide.id, layer.id, { locked: !layer.locked })}
                  aria-label={layer.locked ? 'Ebene entsperren' : 'Ebene sperren'}
                  aria-pressed={layer.locked}
                >
                  <LockIcon open={!layer.locked} />
                </button>
              </div>
              {active && (
                <div className="layer-actions layer-actions-more">
                  <button className="icon-btn small" onClick={() => rename(layer.id, layer.name)} aria-label="Ebene umbenennen">
                    <EditIcon />
                  </button>
                  <button
                    className="icon-btn small"
                    onClick={() => store.moveLayer(slide.id, layer.id, 1)}
                    disabled={index === slide.layers.length - 1}
                    aria-label="Ebene nach oben"
                  >
                    <UpIcon />
                  </button>
                  <button
                    className="icon-btn small"
                    onClick={() => store.moveLayer(slide.id, layer.id, -1)}
                    disabled={index === 0}
                    aria-label="Ebene nach unten"
                  >
                    <DownIcon />
                  </button>
                  <button
                    className="icon-btn small danger"
                    onClick={() => remove(layer.id, layer.name, layer.elements.length)}
                    disabled={slide.layers.length <= 1}
                    aria-label="Ebene löschen"
                  >
                    <TrashIcon />
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <p className="layer-hint">Gezeichnet wird auf der markierten Ebene.</p>
    </aside>
  )
}
