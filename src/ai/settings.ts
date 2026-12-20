import { getMeta, setMeta } from '../storage/db'

/**
 * KI-Einstellungen, nur lokal im Gerät (IndexedDB, Tabelle „meta“) – nie im Code, im Repository
 * oder im Backup.
 */
export const DEFAULT_MODEL = 'claude-sonnet-5-5'

const KEY_API = 'aiApiKey'
const KEY_MODEL = 'aiModel'
const KEY_CONSENT = 'aiConsent'

export interface AiSettings {
  apiKey: string
  model: string
}

export async function getAiSettings(): Promise<AiSettings> {
  return {
    apiKey: (await getMeta<string>(KEY_API)) ?? '',
    model: (await getMeta<string>(KEY_MODEL)) || DEFAULT_MODEL,
  }
}

export async function saveAiSettings(s: AiSettings) {
  await setMeta(KEY_API, s.apiKey.trim())
  await setMeta(KEY_MODEL, s.model.trim() || DEFAULT_MODEL)
}

export type AiFunction = 'outline' | 'handwriting' | 'design' | 'sketch'

/** Hat der Nutzer der Datenübertragung für diese KI-Funktion zugestimmt? */
export async function hasAiConsent(fn: AiFunction) {
  const list = (await getMeta<AiFunction[]>(KEY_CONSENT)) ?? []
  return Array.isArray(list) && list.includes(fn)
}

export async function setAiConsent(fn: AiFunction) {
  const list = (await getMeta<AiFunction[]>(KEY_CONSENT)) ?? []
  if (!list.includes(fn)) await setMeta(KEY_CONSENT, [...list, fn])
}
