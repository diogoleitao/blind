import { parseSettings } from '../core/config'
import {
  choicesOf,
  descriptionOf,
  editableSettings,
  invalidMark,
  isRejected,
  pathOf,
  propertyOf,
  settingIn,
  shownValueOf,
  typedValue,
  unreadableSettings,
} from '../core/editable-settings'
import { readJsonc, setJsoncProperty } from '../core/jsonc'
import type { ConfigRead } from '../main/config-file'
import type { JsoncFileWrite } from '../main/jsonc-folder'

// A key pressed: a named one, or the character it types.
export type Key = 'up' | 'down' | 'left' | 'right' | 'enter' | 'escape' | 'backspace' | 'interrupt' | { char: string }

export interface SettingsEditorDependencies {
  // The installed app's settings file.
  settingsFile: {
    path: string;
    // Writes the starter settings, leaving an existing file alone; answers whether there's a file afterwards.
    createIfMissing(): boolean;
    read(): ConfigRead;
    // Answers whether the text was written, or why not.
    write(text: string): JsoncFileWrite;
  };
  // Every Theme's name, built in and from Theme files, in the order the Command Palette lists them.
  themeNames(): string[];
  // The terminal the editor draws on and reads keys from.
  terminal: {
    // Whether it's a terminal at all, rather than a pipe or a file.
    interactive: boolean;
    keys(): AsyncIterable<Key>;
    // Replaces what the editor last drew.
    draw(lines: string[]): void;
    // Gives the terminal back as it was before the editor drew on it.
    close(): void;
  };
  stdout(text: string): void;
  stderr(text: string): void;
}

// What fixes a settings file the editor can't edit, or removes a setting it can't empty.
const settingsFileFix = 'blind settings open'

const unreadable = unreadableSettings(settingsFileFix)

// The settings file's text as it is on disk, or why it can't be edited: undefined when the file couldn't be read, which
// the file reports itself. A file that isn't JSON with comments is left to be fixed by hand rather than written over.
function readEditable (settingsFile: SettingsEditorDependencies['settingsFile']): { text: string } | { problem?: string } {
  const read = settingsFile.read()
  if (!read.readable || read.text === undefined) return {}
  if (readJsonc(read.text) === undefined) return { problem: unreadable }
  return { text: read.text }
}

function isChar (key: Key, char: string) {
  return typeof key === 'object' && key.char === char
}

// Edits the settings interactively, resolving to the exit code. The changes are kept until q or escape saves them on
// quitting, written onto the settings file as it is on disk then, so what changed there meanwhile stays, and a running
// Blind applies them all at once; Ctrl+C quits without saving them. A value the file gets wrong shows as the default in
// effect, marked. The settings whose values differ from when the editor opened are highlighted, and listed on quitting.
export async function editSettings (deps: SettingsEditorDependencies): Promise<number> {
  const { settingsFile, themeNames, terminal, stdout, stderr } = deps
  if (!terminal.interactive) {
    stderr('blind settings needs a terminal; blind settings open opens the file instead\n')
    return 1
  }
  // Reports its own failure.
  if (!settingsFile.createIfMissing()) return 1
  const initial = readEditable(settingsFile)
  if (!('text' in initial)) {
    if (initial.problem) stderr(`${initial.problem}\n`)
    return 1
  }
  const themes = themeNames()
  let { settings, rejected } = parseSettings(initial.text, themes)!
  // Each setting's value as the editor opened, to tell what's changed since.
  const openingValues = new Map(editableSettings.map((name) => [name, settingIn(settings, name)]))
  // The file's text as last read, which the changes not yet saved are shown on.
  let onDisk = initial.text
  // The changes not yet saved: each setting's value in the editor, unless it's the value both when the editor opened
  // and on disk.
  const pending = new Map<string, unknown>()
  let selected = 0
  // What's typed for the selected setting, while its value is being typed.
  let typing: string | undefined
  // Why the last change wasn't made, until the next key.
  let refusal: string | undefined

  // The settings with changes not yet saved, in the editor's order.
  function pendingNames () {
    return editableSettings.filter((name) => pending.has(name))
  }

  // `text` with the changes not yet saved written onto it.
  function withPending (text: string) {
    return pendingNames().reduce((written, name) => setJsoncProperty(written, propertyOf(name), pending.get(name)), text)
  }

  function show () {
    const parsed = parseSettings(withPending(onDisk), themes)!
    settings = parsed.settings
    rejected = parsed.rejected
  }

  // A setting changed back to its value when the editor opened has no change left to save, unless the file changed it
  // meanwhile.
  function change (name: string, value: unknown) {
    const unchanged = value === openingValues.get(name) && value === settingIn(parseSettings(onDisk, themes)!.settings, name)
    if (unchanged) pending.delete(name)
    else pending.set(name, value)
    show()
  }

  // Writes the changes not yet saved onto the file as it is on disk now, so what changed there meanwhile stays.
  // Answers why they couldn't be, if they couldn't.
  function save (): string | undefined {
    if (pending.size === 0) return
    const current = readEditable(settingsFile)
    if (!('text' in current)) return current.problem ?? "Couldn't read settings.jsonc"
    const text = withPending(current.text)
    if (!settingsFile.write(text).written) return "Couldn't save settings.jsonc"
    onDisk = text
    pending.clear()
    show()
  }

  // Steps the selected setting's value through its choices by `step`, going round at either end.
  function pick (step: number) {
    const name = editableSettings[selected]
    const choices = choicesOf(name, themes)
    if (!choices) return
    const index = choices.indexOf(settingIn(settings, name))
    change(name, choices[(index + step + choices.length) % choices.length])
  }

  function pressWhileTyping (key: Key, typed: string) {
    if (key === 'escape') typing = undefined
    else if (key === 'backspace') typing = typed.slice(0, -1)
    else if (typeof key === 'object') typing = typed + key.char
    else if (key === 'enter') {
      typing = undefined
      const result = typedValue(editableSettings[selected], typed, settingsFileFix)
      if ('value' in result) change(editableSettings[selected], result.value)
      else refusal = result.refusal
    }
  }

  // Shows the file as it is on disk first, with the changes not yet saved on it, so a value picked steps from what's
  // there now.
  function press (key: Key) {
    refusal = undefined
    const current = readEditable(settingsFile)
    if ('text' in current) onDisk = current.text
    show()
    if (typing !== undefined) pressWhileTyping(key, typing)
    else if (key === 'down') selected = Math.min(selected + 1, editableSettings.length - 1)
    else if (key === 'up') selected = Math.max(selected - 1, 0)
    else if (key === 'right' || isChar(key, ' ')) pick(1)
    else if (key === 'left') pick(-1)
    else if (key === 'enter' && !choicesOf(editableSettings[selected], themes)) typing = ''
  }

  function valueOf (name: string) {
    return shownValueOf(settings, name)
  }

  // Each setting's value as the editor opened, as shown, for listing what's changed since.
  const opening = new Map(editableSettings.map((name) => [name, valueOf(name)]))

  function changed (name: string) {
    return settingIn(settings, name) !== openingValues.get(name)
  }

  function shownValue (name: string) {
    const invalid = isRejected(rejected, name)
    return `${valueOf(name)}${invalid ? invalidMark : ''}${changed(name) ? ' *' : ''}`
  }

  // A setting in a group by its name within it, indented under the group's heading.
  function label (name: string) {
    const [group, key] = pathOf(name)
    return group === undefined ? key : `  ${key}`
  }

  // The settings, each group's under a heading of its name, which the selection passes over; a changed one in bold and
  // the Theme's yellow, as a font without a bold face shows bold as it shows the rest. Then the selected one's
  // description, then why a change wasn't made or the keys to press.
  function draw () {
    const width = Math.max(...editableSettings.map((name) => label(name).length))
    const rows = editableSettings.flatMap((name, index) => {
      const [group] = pathOf(name)
      const heading = group !== undefined && group !== pathOf(editableSettings[index - 1] ?? '')[0] ? [`  ${group}`] : []
      const value = index === selected && typing !== undefined ? `${typing}▏` : shownValue(name)
      const row = `${index === selected ? '›' : ' '} ${label(name).padEnd(width)}  ${value}`
      return [...heading, changed(name) ? `\x1b[1;33m${row}\x1b[22;39m` : row]
    })
    const keys = typing === undefined
      ? '↑↓ move  ←→ change  enter type a value  q save and quit  ctrl+c quit without saving'
      : 'enter save  escape leave as it was'
    terminal.draw([...rows, '', descriptionOf(editableSettings[selected]), '', refusal ?? keys])
  }

  function saves (key: Key) {
    return typing === undefined && (key === 'escape' || isChar(key, 'q'))
  }

  function list (names: string[]) {
    return names.map((name) => `${name}: ${opening.get(name)} → ${valueOf(name)}\n`).join('')
  }

  let saving = false
  try {
    draw()
    // Quitting goes first, so Ctrl+C quits even while a value's being typed. Keys running out quit without saving too.
    for await (const key of terminal.keys()) {
      if (key === 'interrupt') break
      if (saves(key)) {
        saving = true
        break
      }
      press(key)
      draw()
    }
  } finally {
    terminal.close()
  }
  // After the terminal's given back, so the list stays on the shell's screen.
  const unsaved = pendingNames()
  if (!saving) {
    if (unsaved.length > 0) stdout(`Discarded:\n${list(unsaved)}`)
    return 0
  }
  const problem = save()
  if (problem) {
    stderr(`${problem}\nUnsaved:\n${list(unsaved)}`)
    return 1
  }
  stdout(list(editableSettings.filter(changed)))
  return 0
}
