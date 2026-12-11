import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBlurWarningFile } from './blur-warning-file'

let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'blind-blur-warning-'))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe("the file keeping the blur-unavailable pop-up's Don't show again", () => {
  const dismissal = { version: '1.4.0', commit: '45e9d74c0ffee0ddba11fa1afe1e55c0de5eed5a', os: '27.2' }

  it('reads back the version, commit and macOS version it was chosen on, creating its directory', () => {
    createBlurWarningFile(join(directory, 'Blind')).dismiss(dismissal)

    expect(createBlurWarningFile(join(directory, 'Blind')).dismissedFor()).toEqual(dismissal)
  })

  it('reads nothing before it was chosen', () => {
    expect(createBlurWarningFile(directory).dismissedFor()).toBeUndefined()
  })

  it.each([
    ['not JSON', '{ version'],
    ['no commit, as saved before the commit was kept', '{"app":"0.0.0","os":"27.2"}\n'],
  ])('reads nothing from a file holding %s', (_case, text) => {
    writeFileSync(join(directory, 'blur-warning.json'), text)

    expect(createBlurWarningFile(directory).dismissedFor()).toBeUndefined()
  })
})
