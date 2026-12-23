import type { ProgramStatusReport } from './attention'
import type { KeyPress } from './key-bindings'
import type { Build, Clock, SavedScrollback, ShellEvent, ShellFromBefore, ShellHost } from './ports'
import type { PaneId } from './state'

// A key pressed as the keyboard reports it: the key it produces, the physical key, and the modifiers held, e.g.
// `press("}", "BracketRight", "meta", "shift")`.
export function press (key: string, code: string, ...modifiers: ('meta' | 'shift' | 'alt' | 'control')[]): KeyPress {
  return {
    key,
    code,
    meta: modifiers.includes('meta'),
    shift: modifiers.includes('shift'),
    alt: modifiers.includes('alt'),
    control: modifiers.includes('control'),
  }
}

// `fromBefore` and `saved` are what the app finds as it starts: the Shells from before it last quit that ran on, and the
// scrollback saved meanwhile. `blindSpotBuild` is the Build Blind Spot reports, none without one.
export function createFakeShellHost ({ fromBefore = [], saved = {}, blindSpotBuild }: {
  fromBefore?: ShellFromBefore[];
  saved?: Record<PaneId, SavedScrollback>;
  blindSpotBuild?: Build;
} = {}) {
  const started: { paneId: PaneId; workingDirectory: string; shell?: string }[] = []
  const stopped: PaneId[] = []
  const written: { paneId: PaneId; data: string }[] = []
  const cleared: PaneId[] = []
  const listeners: ((event: ShellEvent) => void)[] = []
  const host: ShellHost = {
    start: (paneId, { workingDirectory, shell }) => {
      started.push({ paneId, workingDirectory, shell })
    },
    stop: (paneId) => {
      stopped.push(paneId)
    },
    write: (paneId, data) => {
      written.push({ paneId, data })
    },
    clearScreen: (paneId) => {
      cleared.push(paneId)
    },
    subscribe: (listener) => {
      listeners.push(listener)
    },
    shellsFromBefore: () => fromBefore,
    savedScrollback: () => saved,
    blindSpotBuild: () => blindSpotBuild,
  }
  const emit = (event: ShellEvent) => {
    for (const listener of listeners) listener(event)
  }
  return {
    ...host,
    started,
    stopped,
    written,
    cleared,
    print: (paneId: PaneId) => emit({ type: 'output', paneId }),
    notify: (paneId: PaneId) => emit({ type: 'notification', paneId }),
    reportProgramStatus: (paneId: PaneId, report: ProgramStatusReport) =>
      emit({ type: 'programStatus', paneId, report }),
    reportScrollback: (paneId: PaneId, scrollback: string) => emit({ type: 'scrollback', paneId, scrollback }),
    exit: (paneId: PaneId) => emit({ type: 'shellExited', paneId }),
    failToStart: (paneId: PaneId, reason = 'posix_openpt failed: Device not configured') =>
      emit({ type: 'shellFailedToStart', paneId, reason }),
    changeWorkingDirectory: (paneId: PaneId, workingDirectory: string) =>
      emit({ type: 'workingDirectoryChanged', paneId, workingDirectory }),
    changeRunningProgram: (paneId: PaneId, runningProgram: string | undefined) =>
      emit({ type: 'runningProgramChanged', paneId, runningProgram }),
    setTitle: (paneId: PaneId, title: string) => emit({ type: 'titleChanged', paneId, title }),
    lose: () => emit({ type: 'shellsLost' }),
  }
}

// A clock whose time moves only when told to, firing each timer due on the way at its own time, in order.
export function createControllableClock (start: number) {
  let current = start
  let timers: { due: number; callback: () => void }[] = []
  const clock: Clock = {
    now: () => current,
    after: (milliseconds, callback) => {
      const timer = { due: current + milliseconds, callback }
      timers.push(timer)
      return () => {
        timers = timers.filter((other) => other !== timer)
      }
    },
  }
  return {
    ...clock,
    advance: (milliseconds: number) => {
      const end = current + milliseconds
      for (;;) {
        const next = timers.filter((timer) => timer.due <= end).toSorted((a, b) => a.due - b.due)[0]
        if (!next) break
        timers = timers.filter((timer) => timer !== next)
        current = next.due
        next.callback()
      }
      current = end
    },
  }
}
