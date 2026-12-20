import { useRef, useState } from 'react'
import type { PresentationStore } from '../model/presentationStore'
import type { Slide } from '../model/types'
import { DuplicateIcon, GripIcon, PlusIcon, TrashIcon } from './icons'
import SlideThumb from './SlideThumb'

interface Props {
  slides: Slide[]
  currentId: string
  store: PresentationStore
}

/** Slide-Leiste links: Miniaturen, Auswahl, Umsortieren per Griff, Hinzufügen/Duplizieren/Löschen. */
export default function SlideSidebar({ slides, currentId, store }: Props) {
  const listRef = useRef<HTMLDivElement>(null)
  const [drag, setDragState] = useState<{ from: number; to: number; pointerId: number } | null>(null)
  // Ref spiegelt den Zustand, damit schnell aufeinanderfolgende Ereignisse den aktuellen Stand sehen
  const dragRef = useRef(drag)
  const setDrag = (d: typeof drag) => {
    dragRef.current = d
    setDragState(d)
  }

  const indexAt = (clientY: number) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('.thumb-item') ?? [])]
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect()
      if (clientY < r.top + r.height / 2) return i
    }
    return items.length
  }

  const onGripDown = (e: React.PointerEvent, index: number) => {
    e.stopPropagation()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Zeiger schon beendet
    }
    setDrag({ from: index, to: index, pointerId: e.pointerId })
  }
  const onGripMove = (e: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const to = indexAt(e.clientY)
    if (to !== drag.to) setDrag({ ...drag, to })
    // Am Rand automatisch scrollen
    const list = listRef.current
    if (list) {
      const r = list.getBoundingClientRect()
      if (e.clientY < r.top + 40) list.scrollTop -= 12
      else if (e.clientY > r.bottom - 40) list.scrollTop += 12
    }
  }
  const onGripUp = (e: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    // Einfügeposition „vor Index to“ → Zielindex nach dem Entfernen
    const target = drag.to > drag.from ? drag.to - 1 : drag.to
    if (target !== drag.from) store.moveSlide(drag.from, target)
    setDrag(null)
  }

  return (
    <aside className="sidebar" aria-label="Slides">
      <div ref={listRef} className="thumb-list">
        {slides.map((slide, i) => (
          <div key={slide.id} className="thumb-wrap">
            {drag && drag.to === i && drag.to !== drag.from && drag.to !== drag.from + 1 && <div className="drop-line" />}
            <div
              className={`thumb-item ${slide.id === currentId ? 'current' : ''} ${drag?.from === i ? 'dragging' : ''}`}
              onClick={() => store.selectSlide(slide.id)}
            >
              <span className="thumb-num">{i + 1}</span>
              <SlideThumb slide={slide} />
              <button
                className="thumb-grip"
                aria-label={`Slide ${i + 1} verschieben`}
                onPointerDown={(e) => onGripDown(e, i)}
                onPointerMove={onGripMove}
                onPointerUp={onGripUp}
                onPointerCancel={() => setDrag(null)}
                onClick={(e) => e.stopPropagation()}
              >
                <GripIcon />
              </button>
            </div>
          </div>
        ))}
        {drag && drag.to === slides.length && drag.from !== slides.length - 1 && <div className="drop-line" />}
      </div>
      <div className="sidebar-actions">
        <button className="icon-btn" onClick={() => store.addSlide()} aria-label="Slide hinzufügen" title="Slide hinzufügen">
          <PlusIcon />
        </button>
        <button className="icon-btn" onClick={() => store.duplicateSlide()} aria-label="Slide duplizieren" title="Slide duplizieren">
          <DuplicateIcon />
        </button>
        <button className="icon-btn" onClick={() => store.deleteSlide()} aria-label="Slide löschen" title="Slide löschen">
          <TrashIcon />
        </button>
      </div>
    </aside>
  )
}
