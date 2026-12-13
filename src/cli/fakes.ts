import { basename } from 'node:path'
import { starterSettings } from '../core/config'
import type { CliDependencies } from './run'
import type { Key } from './settings-editor'

export const fakeSettingsPath = '/home/.config/blind/settings.jsonc'

export const fakeKeyboardShortcutsPath = '/home/.config/blind/keyboard-shortcuts.jsonc'

export const fakeThemesFolder = '/home/.config/blind/themes'

export const fakeWorkflowsFolder = '/home/.config/blind/workflows'

// Dependencies that do as little as they can, for a test to override what it looks at.
export function createFakeDependencies (overrides: Partial<CliDependencies> = {}): CliDependencies {
  return {
    repoRoot: '/repos/blind',
    editor: undefined,
    settingsFile: {
      path: fakeSettingsPath,
      createIfMissing: () => true,
      read: () => ({ readable: true, text: starterSettings }),
      write: () => ({ written: true }),
    },
    keyboardShortcutsFile: {
      path: fakeKeyboardShortcutsPath,
      createIfMissing: () => true,
    },
    themeNames: () => ['Default'],
    themeFiles: {
      directory: fakeThemesFolder,
      read: () => [],
      write: () => ({ written: true }),
      writeSchema: () => {},
    },
    readThemeSource: (path) => ({ fileName: basename(path), text: undefined }),
    workflowFiles: {
      directory: fakeWorkflowsFolder,
      read: () => [],
      write: () => ({ written: true }),
      writeSchema: () => {},
    },
    readWorkflowSource: (path) => ({ fileName: basename(path), text: undefined }),
    terminal: createFakeTerminal([]),
    run: async () => 0,
    uncommittedChanges: async () => [],
    runningBlindPid: async () => undefined,
    relaunchAfterExit: () => {},
    terminate: () => {},
    stdout: () => {},
    stderr: () => {},
    ...overrides,
  }
}

// A terminal the keys are pressed on, in order, keeping every frame drawn.
export function createFakeTerminal (keys: Key[], { interactive = true } = {}) {
  const frames: string[][] = []
  let closed = false
  return {
    interactive,
    async * keys () { yield * keys },
    draw: (lines: string[]) => { frames.push(lines) },
    close: () => { closed = true },
    // The last frame drawn, one line per line.
    screen: () => frames.at(-1)?.join('\n') ?? '',
    closed: () => closed,
  }
}
