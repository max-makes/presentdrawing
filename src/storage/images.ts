import { newId, type Slide } from '../model/types'
import { db, slideImageIds, type ImageRecord } from './db'

/** Größte Kantenlänge gespeicherter Bilder in Pixeln */
export const MAX_IMAGE_EDGE = 2560

/**
 * Bilder liegen als Blob in IndexedDB („images“). Zum Zeichnen werden sie einmal dekodiert
 * und als ImageBitmap im Speicher gehalten.
 */
const bitmaps = new Map<string, ImageBitmap>()
const loading = new Map<string, Promise<ImageBitmap | null>>()

/** Fertig dekodiertes Bild – oder undefined, solange es noch lädt bzw. fehlt */
export function getBitmap(imageId: string): ImageBitmap | undefined {
  return bitmaps.get(imageId)
}

export function loadBitmap(imageId: string): Promise<ImageBitmap | null> {
  const ready = bitmaps.get(imageId)
  if (ready) return Promise.resolve(ready)
  let p = loading.get(imageId)
  if (!p) {
    p = db.images
      .get(imageId)
      .then(async (rec) => {
        if (!rec) return null
        const bmp = await createImageBitmap(rec.blob)
        bitmaps.set(imageId, bmp)
        return bmp
      })
      .catch((e) => {
        console.error('Bild konnte nicht geladen werden', imageId, e)
        return null
      })
      .finally(() => loading.delete(imageId))
    loading.set(imageId, p)
  }
  return p
}

/** Sind alle Bilder der Slide dekodiert? */
export function slideImagesReady(slide: Slide) {
  return slideImageIds(slide).every((id) => bitmaps.has(id))
}

/** Alle Bilder der Slide laden (für Zeichenfläche, Miniaturen und Vorschaubild). */
export async function ensureSlideImages(slide: Slide): Promise<void> {
  const missing = slideImageIds(slide).filter((id) => !bitmaps.has(id))
  if (missing.length) await Promise.all(missing.map(loadBitmap))
}

/** Speicher freigeben (beim Verlassen des Editors) */
export function releaseBitmaps() {
  for (const bmp of bitmaps.values()) bmp.close?.()
  bitmaps.clear()
}

export class ImageFormatError extends Error {}

/**
 * Datei aus der Fotos- oder Dateien-App übernehmen: auf höchstens 2560 px verkleinern
 * und speichern. JPEG bleibt JPEG; PNG bleibt PNG (Transparenz).
 */
export async function storeImageFile(file: File): Promise<ImageRecord> {
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
  if (file.type && file.type !== 'image/png' && file.type !== 'image/jpeg') {
    throw new ImageFormatError('Nur JPEG- und PNG-Bilder können eingefügt werden.')
  }
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file)
  } catch {
    throw new ImageFormatError('Das Bild konnte nicht gelesen werden.')
  }
  const k = Math.min(1, MAX_IMAGE_EDGE / Math.max(bmp.width, bmp.height))
  const width = Math.max(1, Math.round(bmp.width * k))
  const height = Math.max(1, Math.round(bmp.height * k))
  let blob: Blob = file
  // Neu kodieren, wenn verkleinert werden muss oder der Typ unbekannt ist
  if (k < 1 || !file.type) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, width, height)
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Bild konnte nicht verkleinert werden'))), type, 0.9),
    )
    bmp.close?.()
    bmp = await createImageBitmap(blob)
  }
  const rec: ImageRecord = { id: newId(), blob, type, width, height }
  await db.images.put(rec)
  bitmaps.set(rec.id, bmp)
  return rec
}
