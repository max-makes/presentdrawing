import Dexie, { type EntityTable } from 'dexie'
import { clonePresentation } from '../model/factory'
import { SCHEMA_VERSION, type Presentation, type Slide } from '../model/types'

/**
 * IndexedDB-Speicher (über Dexie). Slides liegen getrennt von den Präsentationsdaten, damit beim
 * automatischen Speichern nur geänderte Slides geschrieben werden müssen.
 */

/** Präsentation ohne Slide-Inhalte – reicht für die Bibliothek. */
export interface PresentationRecord {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  schemaVersion: number
  /** Reihenfolge der Slides */
  slideIds: string[]
  /** Vorschaubild der ersten Slide (JPEG) */
  thumbnail?: Blob
}

export interface SlideRecord {
  id: string
  presentationId: string
  slide: Slide
}

/** Eingefügtes Bild (verkleinert auf höchstens 2560 px Kantenlänge) */
export interface ImageRecord {
  id: string
  blob: Blob
  /** MIME-Typ: image/jpeg oder image/png */
  type: string
  width: number
  height: number
}

export interface MetaRecord {
  key: string
  value: unknown
}

class PresentdrawingDB extends Dexie {
  presentations!: EntityTable<PresentationRecord, 'id'>
  slides!: EntityTable<SlideRecord, 'id'>
  meta!: EntityTable<MetaRecord, 'key'>
  images!: EntityTable<ImageRecord, 'id'>

  constructor() {
    super('presentdrawing')
    this.version(1).stores({
      presentations: 'id, updatedAt',
      slides: 'id, presentationId',
      meta: 'key',
    })
    // Meilenstein 6: Bilder getrennt von den Slides
    this.version(2).stores({ images: 'id' })
  }
}

export const db = new PresentdrawingDB()

export function toRecord(p: Presentation, thumbnail?: Blob): PresentationRecord {
  return {
    id: p.id,
    title: p.title,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    schemaVersion: p.schemaVersion,
    slideIds: p.slides.map((s) => s.id),
    thumbnail,
  }
}

/** Alle Präsentationen, zuletzt geänderte zuerst */
export async function listPresentations(): Promise<PresentationRecord[]> {
  return db.presentations.orderBy('updatedAt').reverse().toArray()
}

export async function loadPresentation(id: string): Promise<Presentation | undefined> {
  const rec = await db.presentations.get(id)
  if (!rec) return undefined
  const slides = await db.slides.bulkGet(rec.slideIds)
  return migrate({
    id: rec.id,
    title: rec.title,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    schemaVersion: rec.schemaVersion,
    slides: slides.filter((s): s is SlideRecord => !!s).map((s) => s.slide),
  })
}

/** Ganze Präsentation schreiben (neu, Import, Duplikat). */
export async function savePresentation(p: Presentation, thumbnail?: Blob) {
  await db.transaction('rw', db.presentations, db.slides, async () => {
    const old = await db.presentations.get(p.id)
    const keep = new Set(p.slides.map((s) => s.id))
    if (old) await db.slides.bulkDelete(old.slideIds.filter((id) => !keep.has(id)))
    await db.slides.bulkPut(p.slides.map((slide) => ({ id: slide.id, presentationId: p.id, slide })))
    await db.presentations.put(toRecord(p, thumbnail ?? old?.thumbnail))
  })
}

/** Nur Änderungen schreiben: geänderte Slides, entfernte Slides löschen, Präsentationsdaten. */
export async function savePresentationDelta(
  p: Presentation,
  changed: Slide[],
  removedIds: string[],
  thumbnail: Blob | undefined,
) {
  await db.transaction('rw', db.presentations, db.slides, async () => {
    if (removedIds.length) await db.slides.bulkDelete(removedIds)
    if (changed.length) await db.slides.bulkPut(changed.map((slide) => ({ id: slide.id, presentationId: p.id, slide })))
    const old = await db.presentations.get(p.id)
    await db.presentations.put(toRecord(p, thumbnail ?? old?.thumbnail))
  })
}

export async function deletePresentation(id: string) {
  await db.transaction('rw', db.presentations, db.slides, async () => {
    await db.slides.where('presentationId').equals(id).delete()
    await db.presentations.delete(id)
  })
  await deleteUnusedImages()
}

/** Ids aller Bilder, auf die eine Slide verweist */
export function slideImageIds(slide: Slide): string[] {
  const ids: string[] = []
  for (const l of slide.layers) for (const e of l.elements) if (e.type === 'image') ids.push(e.imageId)
  return ids
}

/**
 * Bilder löschen, auf die keine Slide mehr verweist. Nur aufrufen, wenn kein Editor offen ist –
 * dessen Rückgängig-Verlauf kann noch auf entfernte Bilder verweisen.
 */
export async function deleteUnusedImages() {
  await db.transaction('rw', db.slides, db.images, async () => {
    const used = new Set<string>()
    await db.slides.each((r) => slideImageIds(r.slide).forEach((id) => used.add(id)))
    const all = await db.images.toCollection().primaryKeys()
    const unused = all.filter((id) => !used.has(id))
    if (unused.length) await db.images.bulkDelete(unused)
  })
}

export async function renamePresentation(id: string, title: string) {
  await db.presentations.update(id, { title, updatedAt: Date.now() })
}

export async function duplicatePresentation(id: string): Promise<Presentation | undefined> {
  const p = await loadPresentation(id)
  if (!p) return undefined
  const rec = await db.presentations.get(id)
  const copy = clonePresentation(p, `${p.title} (Kopie)`)
  await savePresentation(copy, rec?.thumbnail)
  return copy
}

/** Ältere Datenstände auf das aktuelle Schema bringen (derzeit nur Version 1). */
export function migrate(p: Presentation): Presentation {
  if (p.schemaVersion > SCHEMA_VERSION) {
    throw new Error('Diese Daten stammen aus einer neueren Version der App.')
  }
  return { ...p, schemaVersion: SCHEMA_VERSION }
}

// ---------- Einstellungen / Metadaten ----------

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value })
}

export const META_LAST_BACKUP = 'lastBackupAt'

/** Safari darf Daten sonst nach einiger Zeit ohne Nutzung löschen. */
export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false
  if (await navigator.storage.persisted()) return true
  return navigator.storage.persist()
}
