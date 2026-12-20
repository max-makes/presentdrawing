/**
 * Prüft eine KI-Antwort gegen ihr JSON-Schema (dieselbe Datei, die Claude als Tool-Schema bekommt).
 * Unterstützt die verwendete Teilmenge: object (properties, required, additionalProperties: false),
 * array (items, minItems, maxItems), string (enum, maxLength), number, integer (minimum, maximum), boolean.
 * Gibt null zurück, wenn alles passt, sonst eine kurze Beschreibung des ersten Fehlers.
 */
export type JsonSchema = {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean
  items?: JsonSchema
  minItems?: number
  maxItems?: number
  enum?: string[]
  maxLength?: number
  minimum?: number
  maximum?: number
}

export function validate(value: unknown, schema: JsonSchema, path = 'Antwort'): string | null {
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path} ist kein Objekt`
      const obj = value as Record<string, unknown>
      for (const key of schema.required ?? []) if (!(key in obj)) return `${path}.${key} fehlt`
      for (const [key, v] of Object.entries(obj)) {
        const sub = schema.properties?.[key]
        if (!sub) {
          if (schema.additionalProperties === false) return `${path}.${key} ist nicht erlaubt`
          continue
        }
        const err = validate(v, sub, `${path}.${key}`)
        if (err) return err
      }
      return null
    }
    case 'array': {
      if (!Array.isArray(value)) return `${path} ist keine Liste`
      if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} hat zu wenige Einträge`
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} hat zu viele Einträge`
      if (schema.items) {
        for (let i = 0; i < value.length; i++) {
          const err = validate(value[i], schema.items, `${path}[${i}]`)
          if (err) return err
        }
      }
      return null
    }
    case 'string':
      if (typeof value !== 'string') return `${path} ist kein Text`
      if (schema.enum && !schema.enum.includes(value)) return `${path} hat einen unbekannten Wert`
      if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} ist zu lang`
      return null
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} ist keine Zahl`
      if (schema.type === 'integer' && !Number.isInteger(value)) return `${path} ist keine ganze Zahl`
      if (schema.minimum !== undefined && value < schema.minimum) return `${path} ist zu klein`
      if (schema.maximum !== undefined && value > schema.maximum) return `${path} ist zu groß`
      return null
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} ist kein Wahrheitswert`
  }
}

/**
 * Für das Tool-Schema an Claude: Schlüsselwörter entfernen, die strikter Tool-Aufruf
 * (strict: true) nicht annimmt. Die App prüft sie danach selbst mit validate().
 */
export function toolSchema(schema: JsonSchema): JsonSchema {
  const { minItems: _a, maxItems: _b, maxLength: _c, minimum: _d, maximum: _e, ...rest } = schema
  const out: JsonSchema = { ...rest }
  if (schema.properties) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, toolSchema(v)]))
  }
  if (schema.items) out.items = toolSchema(schema.items)
  return out
}
