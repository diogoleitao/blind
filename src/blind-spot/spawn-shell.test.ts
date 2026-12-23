import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { spawnShell } from './spawn-shell'

const execFileAsync = promisify(execFile)

// Ptys are a system-wide resource, so a pty that starting a Shell leaves open stays taken for as long as Blind Spot runs.
async function openPtys () {
  const { stdout } = await execFileAsync('lsof', ['-p', String(process.pid)])
  return stdout.split('\n').filter((line) => line.includes('/dev/ptmx')).length
}

async function startAndEndShell () {
  const pty = spawnShell({ shell: '/bin/sh', workingDirectory: tmpdir(), cols: 80, rows: 24 })
  const exited = new Promise<void>((resolve) => pty.onExit(() => resolve()))
  pty.kill()
  await exited
}

describe('starting a Shell', () => {
  it('leaves no pty open once the Shells it started have ended', async () => {
    const before = await openPtys()

    for (let start = 0; start < 10; start++) await startAndEndShell()

    expect(await openPtys()).toBe(before)
  }, 30_000)
})
