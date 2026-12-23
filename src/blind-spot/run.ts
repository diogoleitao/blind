// Runs Blind Spot once its log is set up: holds the Shells and serves the app on the socket, keeping what it keeps for
// the next app in the file given. Answers with the Blind Spot, once it serves the app.
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { build } from '../shared/build'
import { createBlindSpot, type KeptForNextApp } from './blind-spot'
import type { Log } from './log'
import { serveBlindSpot } from './server'
import { spawnShell } from './spawn-shell'

const execFileAsync = promisify(execFile)

// Read from the process, so no shell configuration is needed.
async function workingDirectoryOf (pid: number) {
  const { stdout } = await execFileAsync('lsof', ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'])
  return stdout
    .split('\n')
    .find((line) => line.startsWith('n'))
    ?.slice(1)
}

// The leader of the terminal's foreground process group, or undefined while the Shell itself is in the
// foreground, idle at a prompt. `comm` is the name the program gives itself: an executable's path, or a title
// such as npm's `npm exec` (its process is `node`), whose first word is the program.
async function runningProgramOf (pid: number) {
  const { stdout: group } = await execFileAsync('ps', ['-o', 'tpgid=', '-p', String(pid)])
  const foreground = Number(group.trim())
  if (!foreground || foreground === pid) return undefined
  const { stdout: command } = await execFileAsync('ps', ['-o', 'comm=', '-p', String(foreground)])
  const name = command.trim()
  return (name.startsWith('/') ? basename(name) : name.split(' ')[0]) || undefined
}

// Unreadable or missing, nothing was kept.
function readKept (keptFile: string): KeptForNextApp | undefined {
  try {
    return JSON.parse(readFileSync(keptFile, 'utf8'))
  } catch {
    return undefined
  }
}

export async function runBlindSpot ({ log, socketPath, keptFile }: { log: Log; socketPath: string; keptFile: string }) {
  const blindSpot = createBlindSpot({
    spawnShell,
    workingDirectoryOf,
    runningProgramOf,
    shellFailedToStart: (failure) => log.shellFailedToStart({ ...failure, fds: readdirSync('/dev/fd').length }),
    // Gone once an app has taken it all.
    save: (kept) => {
      if (Object.keys(kept.scrollback).length === 0 && kept.exited.length === 0) rmSync(keptFile, { force: true })
      else writeFileSync(keptFile, JSON.stringify(kept))
    },
    kept: readKept(keptFile),
    now: () => Date.now(),
    build,
    end: (reason) => log.ended(reason),
  })

  const server = await serveBlindSpot(blindSpot, socketPath)
  if (!server) log.ended('another Blind Spot is listening')
  return blindSpot
}
