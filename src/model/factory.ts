import { SCHEMA_VERSION, newId, type Layer, type Presentation, type Slide } from './types'

export function newLayer(name: string): Layer {
  return { id: newId(), name, visible: true, locked: false, elements: [] }
}

/** Jede neue Slide hat zwei Ebenen: „Hintergrund“ und „Zeichnung“. */
export function newSlide(): Slide {
  return { id: newId(), background: 'white', layers: [newLayer('Hintergrund'), newLayer('Zeichnung')] }
}

export function newPresentation(title = 'Neue Präsentation'): Presentation {
  const now = Date.now()
  return { id: newId(), title, createdAt: now, updatedAt: now, schemaVersion: SCHEMA_VERSION, slides: [newSlide()] }
}

/** Kopie einer Slide mit neuen ids (Slide, Ebenen, Elemente). */
export function cloneSlide(slide: Slide): Slide {
  return {
    ...slide,
    id: newId(),
    layers: slide.layers.map((l) => ({
      ...l,
      id: newId(),
      elements: l.elements.map((e) => ({ ...e, id: newId() })),
    })),
  }
}

/** Kopie einer Präsentation mit durchgehend neuen ids. */
export function clonePresentation(p: Presentation, title: string): Presentation {
  const now = Date.now()
  return { ...p, id: newId(), title, createdAt: now, updatedAt: now, slides: p.slides.map(cloneSlide) }
}

/** Ebene, auf der gezeichnet wird: oberste sichtbare, nicht gesperrte Ebene (M5: frei wählbar). */
export function defaultActiveLayer(slide: Slide): Layer {
  for (let i = slide.layers.length - 1; i >= 0; i--) {
    const l = slide.layers[i]
    if (l.visible && !l.locked) return l
  }
  return slide.layers[slide.layers.length - 1]
}

export function isSlideEmpty(slide: Slide) {
  return slide.layers.every((l) => l.elements.length === 0)
}
