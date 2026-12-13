import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { starterKeyboardShortcuts, starterSettings } from '../core/config'
import { type ConfigFile, type ConfigRead, createKeyboardShortcutsFile, createSettingsFile } from './config-file'

let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'blind-config-'))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('the two files', () => {
  it('are settings.jsonc and keyboard-shortcuts.jsonc, side by side', () => {
    expect(createSettingsFile(directory).path).toBe(join(directory, 'settings.jsonc'))
    expect(createKeyboardShortcutsFile(directory).path).toBe(join(directory, 'keyboard-shortcuts.jsonc'))
  })

  it('never read config.jsonc', () => {
    writeFileSync(join(directory, 'config.jsonc'), '{ "theme": "mine", "keyBindings": { "newTab": "Cmd+Y" } }')
    expect(createSettingsFile(directory).read()).toEqual({ readable: true, text: undefined })
    expect(createKeyboardShortcutsFile(directory).read()).toEqual({ readable: true, text: undefined })
  })
})

describe('creating a file if missing', () => {
  it('writes the starter settings when there is no settings file, creating its directory', () => {
    const settingsFile = createSettingsFile(join(directory, 'blind'))
    expect(settingsFile.createIfMissing()).toBe(true)
    expect(readFileSync(settingsFile.path, 'utf8')).toBe(starterSettings)
  })

  it('writes the starter keyboard shortcuts, naming their own schema, when there is no keyboard shortcuts file', () => {
    const keyboardShortcutsFile = createKeyboardShortcutsFile(join(directory, 'blind'))
    expect(keyboardShortcutsFile.createIfMissing()).toBe(true)
    expect(readFileSync(keyboardShortcutsFile.path, 'utf8')).toBe(starterKeyboardShortcuts)
    expect(starterKeyboardShortcuts).toContain('"$schema": "./keyboard-shortcuts.schema.json"')
  })

  it('leaves an existing file alone', () => {
    const settingsFile = createSettingsFile(directory)
    writeFileSync(settingsFile.path, '{ "theme": "mine" }')
    expect(settingsFile.createIfMissing()).toBe(true)
    expect(readFileSync(settingsFile.path, 'utf8')).toBe('{ "theme": "mine" }')
  })

  it('answers false when the file can\'t be created', () => {
    writeFileSync(join(directory, 'blind'), 'a file where the directory should be')
    const settingsFile = createSettingsFile(join(directory, 'blind'))
    expect(settingsFile.createIfMissing()).toBe(false)
  })
})

describe('writing a file', () => {
  it('writes the text, creating its directory', () => {
    const settingsFile = createSettingsFile(join(directory, 'blind'))
    expect(settingsFile.write('{ "theme": "mine" }')).toEqual({ written: true })
    expect(readFileSync(settingsFile.path, 'utf8')).toBe('{ "theme": "mine" }')
  })

  it("answers why the file couldn't be written", () => {
    writeFileSync(join(directory, 'blind'), 'a file where the directory should be')
    const settingsFile = createSettingsFile(join(directory, 'blind'))
    expect(settingsFile.write('{}')).toEqual({ written: false, reason: expect.stringMatching(/^EEXIST: /) })
  })
})

describe('watching a file', () => {
  const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

  // Resolves to every read the watch reported once the files have been written, the watch has reported one, and it
  // has settled. macOS starts reporting a watched folder's changes a moment after the watch starts, so the files are
  // written only after that.
  async function readsAfter (watched: ConfigFile, write: () => void) {
    const reads: ConfigRead[] = []
    watched.watch((read) => reads.push(read))
    await pause(200)
    write()
    await vi.waitFor(() => expect(reads).not.toEqual([]), { timeout: 3000, interval: 50 })
    await pause(300)
    return reads
  }

  it('reports its own file changing, and not the other', async () => {
    const reads = await readsAfter(createSettingsFile(directory), () => {
      writeFileSync(join(directory, 'keyboard-shortcuts.jsonc'), '{ "newTab": "Cmd+Y" }')
      writeFileSync(join(directory, 'settings.jsonc'), '{ "theme": "mine" }')
    })
    expect(reads).toEqual([{ readable: true, text: '{ "theme": "mine" }' }])
  })

  it('reports the keyboard shortcuts file changing, and not the settings file', async () => {
    const reads = await readsAfter(createKeyboardShortcutsFile(directory), () => {
      writeFileSync(join(directory, 'settings.jsonc'), '{ "theme": "mine" }')
      writeFileSync(join(directory, 'keyboard-shortcuts.jsonc'), '{ "newTab": "Cmd+Y" }')
    })
    expect(reads).toEqual([{ readable: true, text: '{ "newTab": "Cmd+Y" }' }])
  })
})

describe('the schema written next to the settings file', () => {
  function writtenSchema () {
    createSettingsFile(directory).writeSchema()
    return JSON.parse(readFileSync(join(directory, 'settings.schema.json'), 'utf8'))
  }

  it('groups the settings by glossary term, in glossary order, each group closed to other settings', () => {
    const schema = writtenSchema()
    const groups = Object.entries(schema.properties as Record<string, { type?: string; properties?: object; additionalProperties?: boolean }>)
      .filter(([, property]) => property.type === 'object' && property.properties)
    expect(Object.keys(schema.properties)).toEqual([
      '$schema', 'session', 'tab', 'hiddenTab', 'pane', 'shell', 'loginLaunch', 'commandPalette', 'activity',
      'activitySidebar', 'theme', 'background', 'menuBarIcon', 'workflow',
    ])
    expect(schema.additionalProperties).toBe(false)
    expect(Object.fromEntries(groups.map(([name, group]) => [name, Object.keys(group.properties!)]))).toMatchObject({
      session: ['cycleOrder', 'cycleMode', 'withoutNameOrRootOnClose'],
      tab: ['startDirectory', 'renameSuggestion'],
      hiddenTab: ['returnPosition'],
      pane: ['scrollbackLines', 'startDirectory', 'padding', 'scrollBar'],
      loginLaunch: ['start', 'withNoOpenSessions'],
      commandPalette: ['sessionSearchOrder', 'tabSearchScope', 'paneSearchScope', 'nesting', 'kindMarkers'],
      activity: ['sound', 'ring'],
      activitySidebar: ['side'],
      background: ['transparency', 'effect', 'blurRadius'],
      workflow: ['tab'],
    })
    for (const [, group] of groups) expect(group.additionalProperties).toBe(false)
  })

  it('gives grouped settings their defaults', () => {
    const { properties } = writtenSchema()
    const defaults = (group: string) =>
      Object.fromEntries(Object.entries(properties[group].properties as Record<string, { default: unknown }>)
        .map(([name, setting]) => [name, setting.default]))
    expect(defaults('session')).toEqual({
      cycleOrder: 'alphabetical',
      cycleMode: 'switcher',
      withoutNameOrRootOnClose: 'delete',
    })
    expect(defaults('tab')).toEqual({ startDirectory: 'root', renameSuggestion: 'claude' })
    expect(defaults('pane')).toEqual({ scrollbackLines: 10_000, startDirectory: 'current', padding: 'padded', scrollBar: 'none' })
    expect(defaults('loginLaunch')).toEqual({ start: 'hidden', withNoOpenSessions: 'hotkey' })
    expect(defaults('commandPalette')).toEqual({
      sessionSearchOrder: 'openFirst', tabSearchScope: 'all', paneSearchScope: 'all', nesting: 'hidden', kindMarkers: false,
    })
    expect(defaults('activity')).toEqual({ sound: 'Purr', ring: 'always' })
    expect(defaults('background')).toEqual({ transparency: 25, effect: 'blur', blurRadius: 15 })
  })

  it('is the only schema the settings file writes; config.schema.json is no longer written', () => {
    writtenSchema()
    expect(() => readFileSync(join(directory, 'config.schema.json'))).toThrow(/ENOENT/)
    expect(() => readFileSync(join(directory, 'keyboard-shortcuts.schema.json'))).toThrow(/ENOENT/)
  })
})

describe('the schema written next to the keyboard shortcuts file', () => {
  function writtenSchema () {
    createKeyboardShortcutsFile(directory).writeSchema()
    return JSON.parse(readFileSync(join(directory, 'keyboard-shortcuts.schema.json'), 'utf8'))
  }

  it('lists each action at the top level, closed to any other, with Open Keyboard Shortcuts (JSON) unbound', () => {
    const schema = writtenSchema()
    expect(schema.additionalProperties).toBe(false)
    expect(Object.keys(schema.properties)).toContain('$schema')
    expect(schema.properties.newTab).toEqual({ type: ['string', 'null'], default: 'Cmd+T' })
    expect(schema.properties.openKeyboardShortcutsJson).toEqual({ type: ['string', 'null'], default: null })
    expect(schema.properties).not.toHaveProperty('keyBindings')
  })

  it('lists Cmd+Right and Cmd+Left as the default shortcuts for the next and previous Tab', () => {
    const { properties } = writtenSchema()
    expect(properties.nextTab.default).toBe('Cmd+Right')
    expect(properties.previousTab.default).toBe('Cmd+Left')
  })
})
