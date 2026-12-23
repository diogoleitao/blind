import type { Effect } from '../core/core'
import type { Clock } from '../core/ports'
import type { QuitPrompt } from '../shared/quit-prompt'

// What quitting needs from the app and from core.
export interface QuitDependencies {
  // Shows the quit confirmation, answering whether the user confirmed it.
  ask(prompt: QuitPrompt): Promise<boolean>;
  // Takes every terminal's latest scrollback, answering once all have reported, however long that takes.
  flushScrollback(): Promise<void>;
  clock: Clock;
  // Asks core whether to quit, which it answers with `confirm` or `saveUnasked`.
  requestQuit(): void;
  // Tells core quitting is confirmed, so that it saves, answering with `saved`. The Shells end as `endShells` says, or
  // else as the shell.onQuit setting does.
  quitConfirmed(options?: { endShells?: boolean }): void;
  // Starts Blind again once it has quit, from the copy now in its place, e.g. one just installed.
  relaunch(): void;
  // Quits the app, which asks `appQuitting` again on its way out.
  exit(): void;
}

// Every way of quitting: the app quitting, e.g. by Cmd+Q, SIGTERM, an OS restart or shutdown, and core's answers on
// whether to ask first. However they meet, Blind saves and quits once.
export interface Quit {
  // Answers whether the app may quit now. Until everything is saved it may not, and core is asked whether to quit.
  appQuitting(): boolean;
  // Whether saving for a quit has begun, from which nothing stops the app quitting. A quit confirmation still up can be
  // cancelled, so it isn't. Unlike `appQuitting`, asks core nothing.
  quitting(): boolean;
  // Being told to stop, e.g. by `blind install --force` or `kill`, saves and quits without asking, as an OS restart or
  // shutdown does, though with time to take the terminals' latest scrollback first.
  terminated(): void;
  // An OS restart or shutdown isn't the user quitting, so it saves and quits without asking. It skips waiting for the
  // terminals, whose scrollback is at most a moment old, so that the system's own quit request finds the app quitting
  // rather than cancelling the OS restart.
  shutdown(): void;
  // Core asks the user first. A second quit while the quit confirmation is up doesn't ask again, though a restart asked
  // for meanwhile makes confirming it a restart. A restart cancelled leaves nothing of it to happen later, and one
  // asked for once saving has begun is dropped, since nobody confirmed it.
  confirm(effect: QuitPrompt): void;
  // A quit that needs no confirmation, unless one is up already, which answers for it.
  saveUnasked(effect: Extract<Effect, { type: 'saveForQuit' }>): void;
  // Core has saved everything; the app quits.
  saved(): void;
}

// How long quitting waits for the terminals to report their scrollback.
const scrollbackFlushTimeoutMilliseconds = 1_000

export function createQuit ({
  ask,
  flushScrollback,
  clock,
  requestQuit,
  quitConfirmed,
  relaunch,
  exit,
}: QuitDependencies): Quit {
  // Set once everything is saved, letting the next quit through.
  let savedForQuit = false
  // Set from the quit confirmation showing, or a quit needing none starting, until the quit is cancelled or saved, so
  // a second quit doesn't ask again.
  let quitInProgress = false
  // Set while the quit confirmation is up for a restart, or for a quit that a restart was asked for during, so that
  // confirming it starts Blind again.
  let restartOnQuit = false
  // Set once saving for a quit has begun, so that ways of quitting that meet, e.g. SIGTERM while the quit confirmation
  // is up, save and quit once.
  let saving = false

  function flushScrollbackBounded () {
    return new Promise<void>((resolve) => {
      const cancel = clock.after(scrollbackFlushTimeoutMilliseconds, resolve)
      flushScrollback().then(() => {
        cancel()
        resolve()
      })
    })
  }

  // Saves and quits, taking the terminals' latest scrollback first, for a bounded time, unless told not to wait for it.
  async function saveAndQuit ({ waitForScrollback, endShells }: { waitForScrollback: boolean; endShells?: boolean }) {
    if (savedForQuit || saving) return
    saving = true
    if (waitForScrollback) await flushScrollbackBounded()
    quitConfirmed(endShells === undefined ? undefined : { endShells })
  }

  return {
    appQuitting () {
      if (savedForQuit) return true
      requestQuit()
      return false
    },
    quitting: () => saving || savedForQuit,
    terminated () {
      saveAndQuit({ waitForScrollback: true })
    },
    shutdown () {
      saveAndQuit({ waitForScrollback: false })
    },
    async confirm (effect) {
      if (quitInProgress) {
        restartOnQuit ||= effect.restart === true
        return
      }
      quitInProgress = true
      restartOnQuit = effect.restart === true
      if (!(await ask(effect))) {
        quitInProgress = false
        restartOnQuit = false
        return
      }
      if (restartOnQuit) relaunch()
      await saveAndQuit({ waitForScrollback: true, endShells: effect.endShells === true })
    },
    saveUnasked ({ endShells }) {
      if (quitInProgress) return
      quitInProgress = true
      saveAndQuit({ waitForScrollback: true, endShells: endShells === true })
    },
    saved () {
      savedForQuit = true
      exit()
    },
  }
}
