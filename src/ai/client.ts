import type Anthropic from '@anthropic-ai/sdk'
import { toolSchema, validate, type JsonSchema } from './schema'
import { getAiSettings } from './settings'

/**
 * Aufruf der Anthropic Messages API direkt aus dem Browser (offizielles SDK; es setzt den Header
 * „anthropic-dangerous-direct-browser-access: true“). Jede KI-Funktion bekommt genau ein Tool mit
 * festem JSON-Schema; Claude antwortet, indem es dieses Tool aufruft. Die App prüft die Antwort
 * danach selbst gegen das Schema.
 */

export class AiError extends Error {
  /** Vom Nutzer abgebrochen – keine Fehlermeldung zeigen */
  readonly aborted: boolean
  constructor(message: string, aborted = false) {
    super(message)
    this.aborted = aborted
  }
}

export interface AiUsage {
  input: number
  output: number
}

export interface ToolCall {
  /** Systemprompt (aus src/ai/prompts/*.md) */
  system: string
  /** Inhalt der Nutzernachricht: Text und Bilder */
  content: Anthropic.ContentBlockParam[]
  tool: { name: string; description: string; schema: JsonSchema }
  signal?: AbortSignal
}

/** Modelle, für die serverseitige Ausweichmodelle bei Ablehnung eingeschaltet werden */
const FALLBACK_MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1'])

const INVALID = 'Claude hat keine gültige Antwort geliefert. An der Slide wurde nichts verändert.'

/** SDK erst beim ersten KI-Aufruf laden (hält den Start der App klein) */
type Sdk = typeof import('@anthropic-ai/sdk').default
let sdk: Sdk | null = null
async function loadSdk(): Promise<Sdk> {
  sdk ??= (await import('@anthropic-ai/sdk')).default
  return sdk
}

async function makeClient() {
  const settings = await getAiSettings()
  if (!settings.apiKey) {
    throw new AiError('Kein API-Schlüssel eingetragen. Bitte in den Einstellungen (Bibliothek → Zahnrad) eintragen.')
  }
  if (!navigator.onLine) throw new AiError('Keine Internetverbindung. KI-Funktionen brauchen Internet.')
  const Anthropic = await loadSdk()
  const client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 180_000 })
  return { client, model: settings.model, Anthropic }
}

export async function callTool<T>(req: ToolCall): Promise<{ data: T; usage: AiUsage }> {
  const { client, model, Anthropic } = await makeClient()
  const params = {
    model,
    max_tokens: 16000,
    system: req.system,
    messages: [{ role: 'user' as const, content: req.content }],
    tools: [
      {
        name: req.tool.name,
        description: req.tool.description,
        input_schema: toolSchema(req.tool.schema) as Anthropic.Tool.InputSchema,
        strict: true,
      },
    ],
    // Erzwungene Tool-Wahl lehnen neue Modelle ab: „auto“ und klare Anweisung im Systemprompt
    tool_choice: { type: 'auto' as const },
  }
  let msg: { content: Array<{ type: string; name?: string; input?: unknown }>; stop_reason: string | null; usage: Anthropic.Usage }
  try {
    msg = FALLBACK_MODELS.has(model)
      ? ((await client.beta.messages.create(
          { ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as Anthropic.Beta.MessageCreateParamsNonStreaming,
          { signal: req.signal },
        )) as unknown as typeof msg)
      : ((await client.messages.create(params, { signal: req.signal })) as unknown as typeof msg)
  } catch (e) {
    throw toAiError(Anthropic, e, model)
  }
  if (msg.stop_reason === 'refusal') throw new AiError('Claude hat die Anfrage abgelehnt. An der Slide wurde nichts verändert.')
  if (msg.stop_reason === 'max_tokens') throw new AiError(`${INVALID} (Antwort zu lang)`)
  const block = msg.content.find((b) => b.type === 'tool_use' && b.name === req.tool.name)
  if (!block) throw new AiError(INVALID)
  const err = validate(block.input, req.tool.schema)
  if (err) throw new AiError(`${INVALID} (${err})`)
  const u = msg.usage
  return {
    data: block.input as T,
    usage: {
      input: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      output: u.output_tokens,
    },
  }
}

/** „Verbindung testen“: Schlüssel und Modell-ID prüfen (kostenlos, ohne Tokens) */
export async function testConnection(): Promise<string> {
  const { client, model, Anthropic } = await makeClient()
  try {
    const info = await client.models.retrieve(model)
    return info.display_name || info.id
  } catch (e) {
    throw toAiError(Anthropic, e, model)
  }
}

function toAiError(Anthropic: Sdk, e: unknown, model: string): AiError {
  if (e instanceof AiError) return e
  if (e instanceof Anthropic.APIUserAbortError) return new AiError('Abgebrochen', true)
  if (e instanceof Anthropic.AuthenticationError) return new AiError('Der API-Schlüssel ist ungültig. Bitte in den Einstellungen prüfen.')
  if (e instanceof Anthropic.PermissionDeniedError) {
    return new AiError('Dieser API-Schlüssel darf das Modell nicht verwenden. Bitte Schlüssel oder Modell-ID prüfen.')
  }
  if (e instanceof Anthropic.NotFoundError) {
    return new AiError(`Das Modell „${model}“ wurde nicht gefunden. Bitte die Modell-ID in den Einstellungen prüfen.`)
  }
  if (e instanceof Anthropic.RateLimitError) {
    return new AiError('Limit erreicht: zu viele Anfragen oder Tokens in kurzer Zeit. Bitte etwas warten und erneut versuchen.')
  }
  if (e instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(e.message)) {
      return new AiError('Das API-Guthaben ist aufgebraucht. Guthaben lässt sich in der Claude Console unter „Billing“ aufladen.')
    }
    return new AiError(`Anthropic hat die Anfrage abgelehnt: ${e.message}`)
  }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new AiError('Zeitüberschreitung – Claude hat zu lange nicht geantwortet.')
  if (e instanceof Anthropic.APIConnectionError) return new AiError('Keine Verbindung zu Anthropic. Bist du online?')
  if (e instanceof Anthropic.APIError) {
    if (e.status === 529) return new AiError('Claude ist gerade überlastet. Bitte in ein paar Minuten erneut versuchen.')
    if ((e.status ?? 0) >= 500) return new AiError('Bei Anthropic ist ein Fehler aufgetreten. Bitte später erneut versuchen.')
    return new AiError(`Fehler ${e.status}: ${e.message}`)
  }
  return new AiError(String((e as Error)?.message ?? e))
}
