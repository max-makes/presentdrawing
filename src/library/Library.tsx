import { useEffect, useState } from 'react'
import { MoreIcon, PlusIcon, SettingsIcon, ShareIcon, SparkleIcon } from '../editor/icons'
import { OutlineDialog } from '../ai/AiDialogs'
import { createOutlinePresentation } from '../ai/outline'
import { newPresentation } from '../model/factory'
import { canvasToBlob, renderThumbnail } from '../render/slideRender'
import {
  exportBackup,
  importPresentation,
  presentationExists,
  readBackup,
  type ImportMode,
} from '../storage/backup'
import {
  META_LAST_BACKUP,
  deletePresentation,
  deleteUnusedImages,
  duplicatePresentation,
  getMeta,
  listPresentations,
  renamePresentation,
  savePresentation,
  type PresentationRecord,
} from '../storage/db'
import { alertDialog, choiceDialog, confirmDialog, promptDialog } from '../ui/dialog'
import { formatRelative } from './format'
import SettingsDialog from './SettingsDialog'

const BACKUP_REMINDER_DAYS = 7

export default function Library({ onOpen }: { onOpen(id: string): void }) {
  const [items, setItems] = useState<PresentationRecord[] | null>(null)
  const [lastBackup, setLastBackup] = useState<number | undefined>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [outlineOpen, setOutlineOpen] = useState(false)

  const reload = async () => {
    setItems(await listPresentations())
    setLastBackup(await getMeta<number>(META_LAST_BACKUP))
  }

  useEffect(() => {
    void reload()
    // Bilder ohne Verweis aufräumen (kein Editor offen, also kein Rückgängig-Verlauf mehr)
    deleteUnusedImages().catch((e) => console.error('Aufräumen der Bilder fehlgeschlagen', e))
  }, [])

  const create = async () => {
    const p = newPresentation()
    const thumb = await canvasToBlob(renderThumbnail(p.slides[0], 384))
    await savePresentation(p, thumb)
    onOpen(p.id)
  }

  /** „Gliederung mit KI“: neue Präsentation mit je einer Titel-Textbox pro Slide */
  const createFromOutline = async (title: string, titles: string[]) => {
    const p = createOutlinePresentation(title || 'Neue Präsentation', titles)
    const thumb = await canvasToBlob(renderThumbnail(p.slides[0], 384))
    await savePresentation(p, thumb)
    onOpen(p.id)
  }

  const tileMenu = async (rec: PresentationRecord) => {
    const action = await choiceDialog<string | null>({
      title: rec.title,
      options: [
        { label: 'Umbenennen', value: 'rename' },
        { label: 'Duplizieren', value: 'duplicate' },
        { label: 'Als Backup exportieren', value: 'export' },
        { label: 'Löschen', value: 'delete', kind: 'danger' },
        { label: 'Abbrechen', value: null },
      ],
      cancelValue: null,
    })
    if (action === 'rename') {
      const title = await promptDialog({ title: 'Umbenennen', value: rec.title, confirmLabel: 'Umbenennen' })
      if (title) await renamePresentation(rec.id, title)
    } else if (action === 'duplicate') {
      await duplicatePresentation(rec.id)
    } else if (action === 'export') {
      await runBusy('Backup wird erstellt …', () => exportBackup([rec.id], rec.title))
    } else if (action === 'delete') {
      const ok = await confirmDialog({
        title: `„${rec.title}“ löschen?`,
        message: 'Die Präsentation wird endgültig gelöscht. Das lässt sich nicht rückgängig machen.',
        confirmLabel: 'Löschen',
        danger: true,
      })
      if (ok) await deletePresentation(rec.id)
    }
    await reload()
  }

  const runBusy = async <T,>(label: string, fn: () => Promise<T>) => {
    setBusy(label)
    try {
      return await fn()
    } catch (e) {
      await alertDialog('Fehler', String((e as Error)?.message ?? e))
    } finally {
      setBusy(null)
    }
  }

  const backupAll = async () => {
    await runBusy('Backup wird erstellt …', () => exportBackup())
    await reload()
  }

  const importFile = async (file: File) => {
    const content = await runBusy('Backup wird gelesen …', () => readBackup(file))
    if (!content) return
    let imported = 0
    for (const p of content.presentations) {
      let mode: ImportMode | 'new' | null = 'new'
      if (await presentationExists(p.id)) {
        mode = await choiceDialog<ImportMode | null>({
          title: `„${p.title}“ ist schon vorhanden`,
          message: 'Soll die vorhandene Präsentation ersetzt oder das Backup als Kopie angelegt werden?',
          options: [
            { label: 'Ersetzen', value: 'replace', kind: 'danger' },
            { label: 'Als Kopie anlegen', value: 'copy', kind: 'primary' },
            { label: 'Überspringen', value: null },
          ],
          cancelValue: null,
        })
      }
      if (!mode) continue
      await runBusy(`„${p.title}“ wird eingelesen …`, () => importPresentation(p, mode, content.images))
      imported++
    }
    await reload()
    await alertDialog(
      'Backup eingelesen',
      `${imported} von ${content.presentations.length} Präsentation${content.presentations.length === 1 ? '' : 'en'} übernommen.`,
    )
  }

  const needsBackup =
    items !== null &&
    items.length > 0 &&
    (!lastBackup || Date.now() - lastBackup > BACKUP_REMINDER_DAYS * 24 * 3600 * 1000)

  return (
    <div className="library">
      <header className="topbar">
        <h1 className="title">Presentdrawing</h1>
        <div className="topbar-actions">
          <button className="btn" onClick={() => setOutlineOpen(true)}>
            <SparkleIcon /> Gliederung mit KI
          </button>
          <button className="btn" onClick={backupAll} disabled={!items?.length}>
            <ShareIcon /> Backup sichern
          </button>
          <label className="btn">
            Backup einlesen
            <input
              type="file"
              accept=".zip,application/zip"
              className="file-overlay"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void importFile(f)
              }}
            />
          </label>
          <button className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Einstellungen" title="Einstellungen">
            <SettingsIcon />
          </button>
        </div>
      </header>

      {needsBackup && (
        <div className="backup-hint">
          {lastBackup
            ? `Letztes Backup vor ${Math.floor((Date.now() - lastBackup) / 86400000)} Tagen.`
            : 'Es gibt noch kein Backup.'}{' '}
          <button className="text-btn" onClick={backupAll}>
            Jetzt sichern
          </button>
        </div>
      )}

      <main className="tiles">
        <button className="tile tile-new" onClick={create}>
          <span className="tile-new-icon">
            <PlusIcon />
          </span>
          <span>Neue Präsentation</span>
        </button>
        {items?.map((rec) => (
          <Tile key={rec.id} rec={rec} onOpen={() => onOpen(rec.id)} onMenu={() => void tileMenu(rec)} />
        ))}
      </main>

      {items?.length === 0 && <p className="empty-hint">Noch keine Präsentationen. Leg mit „Neue Präsentation“ los.</p>}

      {busy && (
        <div className="dialog-backdrop">
          <div className="dialog busy">{busy}</div>
        </div>
      )}
      {outlineOpen && (
        <OutlineDialog
          canAppend={false}
          onClose={() => setOutlineOpen(false)}
          onApply={(o) => {
            setOutlineOpen(false)
            void createFromOutline(o.titel, o.slides.map((s) => s.titel))
          }}
        />
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} onChanged={() => void reload()} />}
    </div>
  )
}

function Tile({ rec, onOpen, onMenu }: { rec: PresentationRecord; onOpen(): void; onMenu(): void }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!rec.thumbnail) return
    const u = URL.createObjectURL(rec.thumbnail)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [rec.thumbnail])

  return (
    <div className="tile">
      <button className="tile-thumb" onClick={onOpen} aria-label={`${rec.title} öffnen`}>
        {url ? <img src={url} alt="" /> : <span className="tile-placeholder" />}
      </button>
      <div className="tile-info">
        <div className="tile-text" onClick={onOpen}>
          <div className="tile-title">{rec.title}</div>
          <div className="tile-meta">
            {formatRelative(rec.updatedAt)} · {rec.slideIds.length} Slide{rec.slideIds.length === 1 ? '' : 's'}
          </div>
        </div>
        <button className="icon-btn" onClick={onMenu} aria-label={`Aktionen für ${rec.title}`}>
          <MoreIcon />
        </button>
      </div>
    </div>
  )
}
