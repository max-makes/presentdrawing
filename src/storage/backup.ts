import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { clonePresentation } from '../model/factory'
import { SCHEMA_VERSION, type Presentation } from '../model/types'
import { canvasToBlob, renderThumbnail } from '../render/slideRender'
import { META_LAST_BACKUP, db, loadPresentation, migrate, savePresentation, setMeta } from './db'

/**
 * Backup als ZIP:
 *   manifest.json                  { format, formatVersion, schemaVersion, exportedAt, presentations: [id] }
 *   presentations/<id>.json        vollständige Präsentation (Slides, Ebenen, Elemente)
 *   images/<id>.<ext>              Bilder (ab Meilenstein 6)
 */

export const BACKUP_FORMAT = 'presentdrawing-backup'
export const BACKUP_FORMAT_VERSION = 1

interface Manifest {
  format: string
  formatVersion: number
  schemaVersion: number
  exportedAt: string
  presentations: string[]
}

export async function createBackup(ids?: string[]): Promise<Blob> {
  const allIds = ids ?? (await db.presentations.toCollection().primaryKeys())
  const files: Record<string, Uint8Array> = {}
  const exported: string[] = []
  for (const id of allIds) {
    const p = await loadPresentation(id)
    if (!p) continue
    files[`presentations/${p.id}.json`] = strToU8(JSON.stringify(p))
    exported.push(p.id)
  }
  const manifest: Manifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    presentations: exported,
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
  return { presentations }
}

export type ImportMode = 'replace' | 'copy'

/** Eine Präsentation aus dem Backup übernehmen (ersetzen oder als Kopie mit neuen ids). */
export async function importPresentation(p: Presentation, mode: ImportMode | 'new') {
  const target = mode === 'copy' ? clonePresentation(p, `${p.title} (Kopie)`) : p
  const thumb = await canvasToBlob(renderThumbnail(target.slides[0], 384))
  await savePresentation(target, thumb)
}

export async function presentationExists(id: string) {
  return !!(await db.presentations.get(id))
}
