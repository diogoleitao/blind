import { mkdirSync, readdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { errorMessage } from './errors'

// How long after a change the folder is read, so an editor's burst of writes for one save is read once.
const settleDelayMilliseconds = 100

const fileExtension = '.jsonc'

// A `*.jsonc` file in the folder, as read.
export interface JsoncFile {
  fileName: string;
  text: string;
}

// A new file written, or why it wasn't, as the error's message, e.g. `EEXIST: file already exists, open '...'`.
export type JsoncFileWrite = { written: true } | { written: false; reason: string }

export interface JsoncFolderOptions {
  // What the files are, as messages name them, e.g. `Theme`.
  kind: string;
  schemaFileName: string;
  schema: unknown;
  reportError(message: string, error: unknown): void;
}

// The `*.jsonc` files in `directory`, with their schema written next to them. Each failure is reported with its error.
export function createJsoncFolder (directory: string, { kind, schemaFileName, schema, reportError }: JsoncFolderOptions) {
  // Every file that could be read. Without the folder there are none.
  function read (): JsoncFile[] {
    let fileNames: string[]
    try {
      fileNames = readdirSync(directory).filter((fileName) => fileName.endsWith(fileExtension))
    } catch {
      return []
    }
    return fileNames.flatMap((fileName) => {
      try {
        return [{ fileName, text: readFileSync(join(directory, fileName), 'utf8') }]
      } catch (error) {
        reportError(`Couldn't read the ${kind} file ${join(directory, fileName)}:`, error)
        return []
      }
    })
  }

  return {
    directory,
    read,
    // A new file, made with the folder if need be. Never written over one already there, which fails; any failure
    // answers why, with the error's message.
    write (fileName: string, text: string): JsoncFileWrite {
      try {
        mkdirSync(directory, { recursive: true })
        writeFileSync(join(directory, fileName), text, { flag: 'wx' })
        return { written: true }
      } catch (error) {
        reportError(`Couldn't write the ${kind} file ${join(directory, fileName)}:`, error)
        return { written: false, reason: errorMessage(error) }
      }
    },
    // Written on every launch, making the folder too, so editors follow the files of the version that's running.
    writeSchema () {
      try {
        mkdirSync(directory, { recursive: true })
        writeFileSync(join(directory, schemaFileName), `${JSON.stringify(schema, null, 2)}\n`)
      } catch (error) {
        reportError(`Couldn't write the ${kind} schema to ${directory}:`, error)
      }
    },
    watch (onChange: (files: JsoncFile[]) => void) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        watch(directory, (_event, fileName) => {
          if (fileName !== null && !fileName.endsWith(fileExtension)) return
          clearTimeout(timer)
          timer = setTimeout(() => onChange(read()), settleDelayMilliseconds)
        }).on('error', (error) => reportError(`Stopped watching ${directory} for ${kind} changes:`, error))
      } catch (error) {
        reportError(`Couldn't watch ${directory} for ${kind} changes:`, error)
      }
    },
  }
}
