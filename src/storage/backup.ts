import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { clonePresentation } from '../model/factory'
import { SCHEMA_VERSION, type Presentation } from '../model/types'
import { canvasToBlob, renderThumbnail } from '../render/slideRender'
import {
  META_LAST_BACKUP, db, loadPresentation, migrate, savePresentation, setMeta, slideImageIds, type ImageRecord,
} from './db'
import { ensureSlideImages } from './images'

/**
 * Backup als ZIP:
 *   manifest.json                  { format, formatVersion, schemaVersion, exportedAt, presentations: [id] }
 *   presentations/<id>.json        vollständige Präsentation (Slides, Ebenen, Elemente)
 *   images/<id>.jpg | .png         Bilder (ab Meilenstein 6), Angaben dazu im Manifest unter „images“
 */

export const BACKUP_FORMAT = 'presentdrawing-backup'
export const BACKUP_FORMAT_VERSION = 1

interface Manifest {
  format: string
  formatVersion: number
  schemaVersion: number
  exportedAt: string
  presentations: string[]
  /** Bilder: id → Typ und Größe in Pixeln (fehlt in Backups vor Meilenstein 6) */
  images?: Record<string, { type: string; width: number; height: number }>
}

const extOf = (type: string) => (type === 'image/png' ? 'png' : 'jpg')

export async function createBackup(ids?: string[]): Promise<Blob> {
  const allIds = ids ?? (await db.presentations.toCollection().primaryKeys())
  const files: Zippable = {}
  const exported: string[] = []
  const imageIds = new Set<string>()
  for (const id of allIds) {
    const p = await loadPresentation(id)
    if (!p) continue
    files[`presentations/${p.id}.json`] = strToU8(JSON.stringify(p))
    exported.push(p.id)
    for (const slide of p.slides) slideImageIds(slide).forEach((i) => imageIds.add(i))
  }
  const images: Manifest['images'] = {}
  for (const rec of await db.images.bulkGet([...imageIds])) {
    if (!rec) continue
    // Bilder sind schon komprimiert: ohne erneute Kompression ablegen
    files[`images/${rec.id}.${extOf(rec.type)}`] = [new Uint8Array(await rec.blob.arrayBuffer()), { level: 0 }]
    images[rec.id] = { type: rec.type, width: rec.width, height: rec.height }
  }
  const manifest: Manifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    presentations: exported,
    images,
  }
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
  const zip = zipSync(files, { level: 6 })
  return new Blob([zip as BlobPart], { type: 'application/zip' })
}

/** Datei über das Teilen-Menü (iPad: „In Dateien sichern“) ausgeben, sonst als Download. */
export async function shareOrDownload(blob: Blob, filename: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename })
      return 'shared'
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'cancelled'
      // sonst: Download versuchen
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return 'downloaded'
}

export async function exportBackup(ids?: string[], name?: string) {
  const blob = await createBackup(ids)
  const date = new Date().toISOString().slice(0, 10)
  const filename = `${safeFilename(name ?? 'Presentdrawing-Backup')} ${date}.zip`
  const result = await shareOrDownload(blob, filename)
  // Als „letztes Backup“ zählt nur eine Sicherung aller Präsentationen
  if (result !== 'cancelled' && !ids) await setMeta(META_LAST_BACKUP, Date.now())
  return result
}

export function safeFilename(name: string) {
  return name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Präsentation'
}

// ---------- Import ----------

export interface BackupContent {
  presentations: Presentation[]
  /** Bilder aus dem Backup, nach id */
  images: Map<string, ImageRecord>
}

export async function readBackup(file: File): Promise<BackupContent> {
  const data = new Uint8Array(await file.arrayBuffer())
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(data)
  } catch {
    throw new Error('Die Datei ist kein gültiges Backup (keine ZIP-Datei).')
  }
  const manifestRaw = files['manifest.json']
  if (!manifestRaw) throw new Error('Die Datei ist kein Presentdrawing-Backup (manifest.json fehlt).')
  const manifest = JSON.parse(strFromU8(manifestRaw)) as Manifest
  if (manifest.format !== BACKUP_FORMAT) throw new Error('Die Datei ist kein Presentdrawing-Backup.')
  if (manifest.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new Error('Das Backup stammt aus einer neueren Version der App.')
  }
  const presentations: Presentation[] = []
  for (const id of manifest.presentations) {
    const raw = files[`presentations/${id}.json`]
    if (!raw) throw new Error(`Präsentation ${id} fehlt im Backup.`)
    presentations.push(migrate(JSON.parse(strFromU8(raw)) as Presentation))
  }
  const images = new Map<string, ImageRecord>()
  for (const [id, info] of Object.entries(manifest.images ?? {})) {
    const raw = files[`images/${id}.${extOf(info.type)}`]
    if (!raw) continue // fehlendes Bild: Platzhalter in der Präsentation
    images.set(id, { id, blob: new Blob([raw as BlobPart], { type: info.type }), ...info })
  }
  return { presentations, images }
}

export type ImportMode = 'replace' | 'copy'

/** Eine Präsentation aus dem Backup übernehmen (ersetzen oder als Kopie mit neuen ids). */
export async function importPresentation(p: Presentation, mode: ImportMode | 'new', images: Map<string, ImageRecord>) {
  // Bilder zuerst speichern (Kopien verweisen auf dieselben Bild-ids)
  const needed = new Set(p.slides.flatMap(slideImageIds))
  const recs = [...needed].map((id) => images.get(id)).filter((r): r is ImageRecord => !!r)
  if (recs.length) await db.images.bulkPut(recs)
  await ensureSlideImages(p.slides[0])
  const target = mode === 'copy' ? clonePresentation(p, `${p.title} (Kopie)`) : p
  const thumb = await canvasToBlob(renderThumbnail(target.slides[0], 384))
  await savePresentation(target, thumb)
}

export async function presentationExists(id: string) {
  return !!(await db.presentations.get(id))
}
