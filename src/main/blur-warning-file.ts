import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BlurDismissal } from '../core/blur-warning'

// Where "Don't show again" on the blur-unavailable pop-up is kept: `blur-warning.json` in `directory`, holding the
// version and commit of Blind, and the version of macOS, it was chosen on. Apart from the settings file, which is the
// user's, and from the Sessions' state.
export function createBlurWarningFile (directory: string) {
  const path = join(directory, 'blur-warning.json')
  return {
    // Undefined when it was never chosen, or the file doesn't hold a version, a commit and a version of macOS.
    dismissedFor (): BlurDismissal | undefined {
      try {
        const saved = JSON.parse(readFileSync(path, 'utf8'))
        const { version, commit, os } = saved ?? {}
        return typeof version === 'string' && typeof commit === 'string' && typeof os === 'string'
          ? { version, commit, os }
          : undefined
      } catch {
        return undefined
      }
    },
    dismiss (dismissal: BlurDismissal) {
      try {
        mkdirSync(directory, { recursive: true })
        writeFileSync(path, `${JSON.stringify(dismissal)}\n`)
      } catch (error) {
        console.error(`Couldn't write ${path}:`, error)
      }
    },
  }
}
