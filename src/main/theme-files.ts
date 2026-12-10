import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import type { ThemeSource } from '../core/theme-import'
import { themeSchema, themeSchemaFileName } from '../core/themes'
import { createJsoncFolder } from './jsonc-folder'

// Far larger than any theme file, so a file past it, e.g. a video picked by mistake, isn't read into memory.
const largestThemeSourceBytes = 1024 * 1024

// The file picked to Import a Theme from, with no text when it can't be read or is too large to be a theme.
export function readThemeSource (path: string): ThemeSource {
  const fileName = basename(path)
  try {
    if (statSync(path).size > largestThemeSourceBytes) return { fileName, text: undefined }
    return { fileName, text: readFileSync(path, 'utf8') }
  } catch {
    return { fileName, text: undefined }
  }
}

// The Theme files `*.jsonc` in `directory`, with the Theme schema written next to them. Each failure is reported with
// its error, e.g. to the console.
export function createThemeFiles (
  directory: string,
  reportError: (message: string, error: unknown) => void = (message, error) => console.error(message, error)
) {
  return createJsoncFolder(directory, {
    kind: 'Theme',
    schemaFileName: themeSchemaFileName,
    schema: themeSchema,
    reportError,
  })
}
