import { configSchema, type Settings, unlimitedScrollbackLines } from './config'

// What the settings editors read of a setting's schema, or of a group's.
interface SettingSchema {
  description?: string;
  type?: string | readonly string[];
  enum?: readonly unknown[];
  minimum?: number;
  maximum?: number;
  const?: unknown;
  oneOf?: readonly SettingSchema[];
  properties?: Record<string, SettingSchema>;
}

const topLevelSchemas = configSchema.properties as Record<string, SettingSchema>

// Every setting the settings editors change, in the schema's order: all but keyBindings, whose shortcuts are edited in
// the file. A setting in a group goes by its group's name and its own, joined by a dot, such as `pane.scrollBar`.
// Editors read `$schema`, so it's no setting.
export const editableSettings = Object.entries(topLevelSchemas).flatMap(([name, schema]) => {
  if (name === '$schema' || name === 'keyBindings') return []
  return schema.properties ? Object.keys(schema.properties).map((key) => `${name}.${key}`) : [name]
})

// The setting's group and its name within it, or its name alone for one in no group.
export function pathOf (name: string): [group: string | undefined, key: string] {
  const [first, key] = name.split('.')
  return key === undefined ? [undefined, first] : [first, key]
}

// Where `setJsoncProperty` writes the setting: its name alone, or its group and its name within it.
export function propertyOf (name: string): string | readonly [group: string, key: string] {
  const [group, key] = pathOf(name)
  return group === undefined ? key : [group, key]
}

// The setting's own schema, within its group's for one in a group.
function schemaOf (name: string): SettingSchema {
  const [group, key] = pathOf(name)
  return group === undefined ? topLevelSchemas[key] : topLevelSchemas[group].properties![key]
}

// What the setting does, as its schema describes it; empty for one the schema doesn't describe.
export function descriptionOf (name: string) {
  return schemaOf(name).description ?? ''
}

// The setting's value in effect among the settings.
export function settingIn (settings: Settings, name: string): unknown {
  const [group, key] = pathOf(name)
  if (group === undefined) return settings[key as keyof Settings]
  return (settings[group as keyof Settings] as Record<string, unknown>)[key]
}

// Why a config file that isn't JSON with comments can't be edited, naming what fixes it, e.g. `blind settings open`.
export function unreadableConfig (fixWith: string) {
  return `config.jsonc couldn't be read as JSON with comments; fix it with ${fixWith}`
}

// The values a setting is picked from, or undefined for one whose value is typed. The theme setting's are the Themes
// there are.
export function choicesOf (name: string, themeNames: readonly string[]): readonly unknown[] | undefined {
  const schema = schemaOf(name)
  if (name === 'theme') return themeNames
  if (schema.enum) return schema.enum
  if (schema.type === 'boolean') return [true, false]
  return undefined
}

// The words a typed setting takes besides its whole numbers, such as pane.scrollbackLines' unlimited.
export function wordsOf (name: string) {
  return (schemaOf(name).oneOf ?? []).flatMap((part) => (typeof part.const === 'string' ? [part.const] : []))
}

// The value `typed` gives the setting, or why it can't take it, naming what removes an empty one, e.g.
// `blind settings open`. A whole number takes the schema's range, and the words it allows besides; anything else takes
// any text but none.
export function typedValue (name: string, typed: string, removeWith: string): { value: unknown } | { refusal: string } {
  const schema = schemaOf(name)
  const range = [schema, ...(schema.oneOf ?? [])].find((part) => part.type === 'integer')
  const text = typed.trim()
  if (!range) return text === '' ? { refusal: `${name} can't be empty; remove it with ${removeWith}` } : { value: text }
  const words = wordsOf(name)
  if (words.includes(text)) return { value: text }
  const number = /^\d+$/.test(text) ? Number(text) : NaN
  if (number >= range.minimum! && number <= range.maximum!) return { value: number }
  const besides = words.map((word) => ` or ${word}`).join('')
  return { refusal: `${name} takes a whole number from ${range.minimum} to ${range.maximum}${besides}` }
}

// The setting's value as the editors show it: an unset shell.program as the login shell, and unlimited scrollback
// lines as `unlimited`.
export function shownValueOf (settings: Settings, name: string) {
  const value = settingIn(settings, name)
  if (name === 'shell.program' && value === undefined) return 'login shell'
  if (name === 'pane.scrollbackLines' && value === unlimitedScrollbackLines) return 'unlimited'
  return String(value)
}

// The mark after the value of a setting the config file gets wrong, which shows its default instead.
export const invalidMark = '  (invalid in config.jsonc)'

// Whether the config file gets the setting wrong, or gets its whole group wrong, by the settings it rejected.
export function isRejected (rejected: readonly string[], name: string) {
  const [group] = pathOf(name)
  return rejected.includes(name) || (group !== undefined && rejected.includes(group))
}
