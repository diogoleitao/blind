import { mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  keyboardShortcutsSchema,
  keyboardShortcutsSchemaFileName,
  settingsSchema,
  settingsSchemaFileName,
  starterKeyboardShortcuts,
  starterSettings,
} from '../core/config'
import { errorMessage } from './errors'
import type { JsoncFileWrite } from './jsonc-folder'

// How long after a change the file is read, so an editor's burst of writes for one save is read once.
const settleDelayMilliseconds = 100

function errorCode (error: unknown) {
  return (error as NodeJS.ErrnoException).code
}

// The file's text, undefined without a file; or a file that exists but couldn't be opened, e.g. for lack of permission.
export type ConfigRead = { readable: true; text: string | undefined } | { readable: false }

// What a config file is: its name, its schema and the file the schema is written to, and the text it starts as.
interface ConfigFileKind {
  fileName: string;
  schema: object;
  schemaFileName: string;
  starter: string;
}

// The settings file `settings.jsonc` in `directory`, with its JSON schema written next to it.
export function createSettingsFile (directory: string) {
  return createConfigFile(directory, {
    fileName: 'settings.jsonc',
    schema: settingsSchema,
    schemaFileName: settingsSchemaFileName,
    starter: starterSettings,
  })
}

// The keyboard shortcuts file `keyboard-shortcuts.jsonc` in `directory`, with its JSON schema written next to it.
export function createKeyboardShortcutsFile (directory: string) {
  return createConfigFile(directory, {
    fileName: 'keyboard-shortcuts.jsonc',
    schema: keyboardShortcutsSchema,
    schemaFileName: keyboardShortcutsSchemaFileName,
    starter: starterKeyboardShortcuts,
  })
}

// The settings file or the keyboard shortcuts file.
export type ConfigFile = ReturnType<typeof createConfigFile>

// A config file in `directory`, read, written and watched on its own, with its JSON schema written next to it.
function createConfigFile (directory: string, { fileName, schema, schemaFileName, starter }: ConfigFileKind) {
  const path = join(directory, fileName)
  // What was last read, to report only real changes.
  let lastRead: ConfigRead | undefined

  function read (): ConfigRead {
    try {
      lastRead = { readable: true, text: readFileSync(path, 'utf8') }
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        lastRead = { readable: true, text: undefined }
      } else {
        console.error(`Couldn't read ${path}:`, error)
        lastRead = { readable: false }
      }
    }
    return lastRead
  }

  function changedSince (previous: ConfigRead | undefined, current: ConfigRead) {
    if (!previous || previous.readable !== current.readable) return true
    return current.readable && previous.readable && current.text !== previous.text
  }

  return {
    path,
    read,
    // Written on every launch, so editors follow the settings of the version that's running.
    writeSchema () {
      try {
        mkdirSync(directory, { recursive: true })
        writeFileSync(join(directory, schemaFileName), `${JSON.stringify(schema, null, 2)}\n`)
      } catch (error) {
        console.error(`Couldn't write ${schemaFileName} to ${directory}:`, error)
      }
    },
    // Taken as read, since the core already holds the settings it wrote. Answers whether it was written, or why not.
    write (text: string): JsoncFileWrite {
      try {
        mkdirSync(directory, { recursive: true })
        writeFileSync(path, text)
        lastRead = { readable: true, text }
        return { written: true }
      } catch (error) {
        console.error(`Couldn't write ${path}:`, error)
        return { written: false, reason: errorMessage(error) }
      }
    },
    // Leaves an existing file alone. Answers whether there's a file afterwards. The directory is made apart from the
    // file, as making it also fails with EEXIST when a file stands in its place.
    createIfMissing () {
      try {
        mkdirSync(directory, { recursive: true })
      } catch (error) {
        console.error(`Couldn't create ${directory}:`, error)
        return false
      }
      try {
        writeFileSync(path, starter, { flag: 'wx' })
        return true
      } catch (error) {
        if (errorCode(error) === 'EEXIST') return true
        console.error(`Couldn't create ${path}:`, error)
        return false
      }
    },
    // Watches the directory rather than the file, since editors often save by replacing the file.
    watch (onChange: (read: ConfigRead) => void) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        watch(directory, (_event, changed) => {
          if (changed !== null && changed !== fileName) return
          clearTimeout(timer)
          timer = setTimeout(() => {
            const previous = lastRead
            const current = read()
            if (changedSince(previous, current)) onChange(current)
          }, settleDelayMilliseconds)
        }).on('error', (error) => console.error(`Stopped watching ${directory} for changes to ${fileName}:`, error))
      } catch (error) {
        console.error(`Couldn't watch ${directory} for changes to ${fileName}:`, error)
      }
    },
  }
}
