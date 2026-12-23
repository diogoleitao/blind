// How Blind Spot starts a Shell: in a node-pty pseudo-terminal, with the environment a Shell gets in blind.
import { type IPty, spawn } from 'node-pty'
import type { ShellStart } from './blind-spot'

// Electron's and npm's own variables don't belong in the user's Shell. `TERM_PROGRAM` names blind, replacing the value of
// any terminal blind itself was started from.
function shellEnvironment () {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !name.startsWith('ELECTRON_') && !name.startsWith('npm_')
  )
  return { ...Object.fromEntries(inherited), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'blind' }
}

// Blind Spot's `spawnShell`, made with node-pty.
export function spawnShell ({ shell, workingDirectory, cols, rows }: ShellStart): IPty {
  return spawn(shell, ['-l'], { name: 'xterm-256color', cols, rows, cwd: workingDirectory, env: shellEnvironment() })
}
