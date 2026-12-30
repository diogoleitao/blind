import { connect as connectSocket, type Socket } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { type AppMessage, type BlindSpotMessage, protocolVersion, receiveMessages, sendMessage } from '../blind-spot/protocol'
import type { ShellOnQuit } from '../core/config'
import type { Build, SavedScrollback, ShellEvent, ShellFromBefore, ShellHost } from '../core/ports'
import type { PaneId } from '../core/state'
import type { PaneWindowReport, TerminalSize } from '../shared/ipc'

// A window's page, one for each, through which the host sends it the output of the Panes it shows.
export interface ShellWindow {
  paneData(paneId: PaneId, data: string): void;
}

export interface BlindSpotShellHost extends ShellHost {
  // Connects to Blind Spot before the core starts, starting it when none runs. Answers whether a Blind Spot from another
  // version had to be ended first, its Shells with it, e.g. after an update. Rejects when none can be reached.
  connect(): Promise<{ endedOtherVersion: boolean }>;
  // The window shows the Pane from now, at the size. A restored Pane's window is sent its restored output first, and
  // then the output held since its Shell started; a windowless Pane's is sent its headless terminal's replay instead.
  // Settles once the window has everything before the live output.
  attach(window: ShellWindow, paneId: PaneId, size: TerminalSize): Promise<void>;
  // What the window's terminal read for a Pane it shows; one from a window that doesn't show the Pane, e.g. a closing
  // window's late report, is dropped. A title goes to Blind Spot, to be reported once the running program is read
  // after it; the rest are reported at once.
  report(window: ShellWindow, report: PaneWindowReport): void;
  // The window is closing, or gone: each Pane it showed is windowless from now, its Shell running on, watched and
  // reported by its headless terminal.
  windowClosed(window: ShellWindow): void;
  // Reports every windowless Pane's scrollback, for a save before quitting.
  reportWindowlessScrollback(): Promise<void>;
  // As a window's terminals take a change to the scrollback lines setting.
  setScrollbackLines(lines: number): void;
  // What Blind Spot does with the Shells should the app go without ending them.
  setOnQuit(onQuit: ShellOnQuit): void;
  resize(paneId: PaneId, size: TerminalSize): void;
  // The app is going: Blind Spot keeps the Shells, unless told to end them, and is not started again.
  close(): void;
}

// A Shell that failed to start, as its Pane's window tells of it: the shell and working directory it was started with,
// and why it failed.
export interface FailedShellStart {
  shell: string;
  workingDirectory: string;
  reason: string;
}

export interface BlindSpotShellHostOptions {
  socketPath: string;
  // Starts Blind Spot, which listens on the socket shortly after.
  launch(): void;
  loginShell: string;
  scrollbackLines(): number;
  onQuit(): ShellOnQuit;
  // What a restored Pane shows before its fresh Shell's output.
  restoredOutput(paneId: PaneId): string | undefined;
  // What a window showing a Pane is sent when the Shells are lost, before the fresh Shell's output.
  lostShellsMarker(): string;
  // What a Pane's window shows when its Shell fails to start, below what it showed before.
  failedToStartBlock(failure: FailedShellStart): string;
  // Blind Spot ended without being asked, with the Shells it ran then; told before `shellsLost` is emitted. The app
  // closing, ending a Blind Spot of another version, a signal Blind Spot says it is ending on, and anything once the app
  // has begun quitting, are asked for.
  blindSpotLost(shells: number): void;
  // Whether the app has begun quitting, from which losing Blind Spot is as though the app had closed first.
  quitting(): boolean;
  // How long connecting waits for a Blind Spot just started to listen.
  launchTimeoutMilliseconds?: number;
}

// Where the app sends a Pane's output: nowhere yet, before a window shows it; to that window; or nowhere, its window
// closed, or the Pane kept from before the app started. A Pane whose Shell failed to start has no output, only the
// window showing it, if any, which follows a fresh Shell started in it.
type PaneWindow =
  | { state: 'awaited' }
  | { state: 'attached'; window: ShellWindow }
  | { state: 'windowless' }
  | { state: 'failed'; window?: ShellWindow }

// What the app last started a Pane's Shell with; and what its window shows before the Shell's output: a restored Pane's
// saved output, then a block for each time its Shell failed to start since.
interface PaneStart {
  shell: string;
  workingDirectory: string;
  shownBefore?: string;
}

const retryMilliseconds = 50

// Reaches the Blind Spot listening on the socket, or starts one and waits for it to listen. A connection that breaks
// once reached closes, which is all its callers need to hear of it.
async function reach (socketPath: string, launch: () => void, timeoutMilliseconds: number) {
  let launched = false
  const deadline = Date.now() + timeoutMilliseconds
  for (;;) {
    try {
      return await new Promise<Socket>((resolve, reject) => {
        const socket = connectSocket(socketPath)
        socket.once('connect', () => {
          socket.off('error', reject)
          socket.on('error', () => {})
          resolve(socket)
        })
        socket.once('error', reject)
      })
    } catch (error) {
      if (Date.now() > deadline) throw error
      if (!launched) launch()
      launched = true
      await delay(retryMilliseconds)
    }
  }
}

// The Shells run in Blind Spot, so they outlive the app. Messages wait while no Blind Spot is reached, e.g. after it has
// gone, which ends every Shell; another Blind Spot is started then, to run fresh ones.
export function createBlindSpotShellHost (options: BlindSpotShellHostOptions): BlindSpotShellHost {
  const { socketPath, launch, launchTimeoutMilliseconds = 5_000 } = options
  const listeners: ((event: ShellEvent) => void)[] = []
  const panes = new Map<PaneId, PaneWindow>()
  const starts = new Map<PaneId, PaneStart>()
  // The size the window showing each Pane last gave, for a fresh Shell started in it while the window shows it.
  const sizes = new Map<PaneId, TerminalSize>()
  const attaching = new Map<PaneId, () => void>()
  const scrollbackReports = new Map<number, () => void>()
  let lastRequestId = 0
  let socket: Socket | undefined
  // Messages sent while no Blind Spot is reached, sent once one is.
  let waiting: AppMessage[] = []
  let fromBefore: ShellFromBefore[] = []
  let saved: Record<PaneId, SavedScrollback> = {}
  // What the Blind Spot reached last welcomed with.
  let blindSpotBuild: Build | undefined
  // Set once the Blind Spot reached says it is ending on a signal, until it's lost.
  let endingOnSignal = false

  function emit (event: ShellEvent) {
    for (const listener of listeners) listener(event)
  }

  function send (message: AppMessage) {
    if (socket) sendMessage(socket, message)
    else waiting.push(message)
  }

  function received (message: BlindSpotMessage) {
    if (message.type === 'data') {
      const pane = panes.get(message.paneId)
      if (pane?.state !== 'attached') return
      pane.window.paneData(message.paneId, message.data)
      emit({ type: 'output', paneId: message.paneId })
    }
    if (message.type === 'attached') {
      attaching.get(message.paneId)?.()
      attaching.delete(message.paneId)
    }
    if (message.type === 'scrollback') emit({ type: 'scrollback', paneId: message.paneId, scrollback: message.scrollback })
    if (message.type === 'windowlessScrollbackReported') {
      scrollbackReports.get(message.requestId)?.()
      scrollbackReports.delete(message.requestId)
    }
    if (message.type === 'ending') endingOnSignal = true
    if (message.type === 'report') {
      if (message.report.type === 'shellExited') forget(message.report.paneId)
      if (message.report.type === 'shellFailedToStart') failedToStart(message.report.paneId, message.report.reason)
      emit(message.report)
    }
  }

  function forget (paneId: PaneId) {
    panes.delete(paneId)
    starts.delete(paneId)
    sizes.delete(paneId)
  }

  // A fresh Shell starts at Blind Spot's starting size; it takes the size of the window showing its Pane before the
  // window sees its output.
  function resizeToWindow (paneId: PaneId) {
    const size = sizes.get(paneId)
    if (size) send({ type: 'resize', paneId, ...size })
  }

  // The Pane has no Shell. The window showing it, if any, shows why below what it showed, as a window that shows it
  // later does.
  function failedToStart (paneId: PaneId, reason: string) {
    const start = starts.get(paneId)
    if (!start) return
    const block = options.failedToStartBlock({ shell: start.shell, workingDirectory: start.workingDirectory, reason })
    start.shownBefore = `${start.shownBefore ?? ''}${block}`
    const pane = panes.get(paneId)
    const window = pane?.state === 'attached' ? pane.window : undefined
    window?.paneData(paneId, block)
    panes.set(paneId, { state: 'failed', window })
  }

  // The window shows the Pane from now: Blind Spot sends its output here, held or replayed output first.
  function attachTo (window: ShellWindow, paneId: PaneId) {
    if (!panes.has(paneId)) return Promise.resolve()
    panes.set(paneId, { state: 'attached', window })
    return new Promise<void>((resolve) => {
      attaching.get(paneId)?.()
      attaching.set(paneId, resolve)
      send({ type: 'attach', paneId })
    })
  }

  function shows (window: ShellWindow, paneId: PaneId) {
    const pane = panes.get(paneId)
    return pane?.state === 'attached' && pane.window === window
  }

  // Says hello, answering with Blind Spot's welcome, or undefined when it closes, or doesn't answer in time, before it
  // welcomes. Every message after the welcome goes to `received`.
  function greet (reached: Socket) {
    return new Promise<Extract<BlindSpotMessage, { type: 'welcome' }> | undefined>((resolve) => {
      const timer = setTimeout(() => reached.destroy(), launchTimeoutMilliseconds)
      let welcomed = false
      receiveMessages<BlindSpotMessage>(reached, (message) => {
        if (welcomed) return received(message)
        if (message.type !== 'welcome') return
        welcomed = true
        clearTimeout(timer)
        resolve(message)
      })
      reached.once('close', () => {
        clearTimeout(timer)
        resolve(undefined)
      })
      sendMessage(reached, { type: 'hello', version: protocolVersion, onQuit: options.onQuit() })
    })
  }

  // Ends the Blind Spot reached, from another version, and waits for it to go, or for a while at most.
  function shutdown (reached: Socket) {
    return new Promise<void>((resolve) => {
      if (reached.destroyed) return resolve()
      const timer = setTimeout(() => reached.destroy(), launchTimeoutMilliseconds)
      reached.once('close', () => {
        clearTimeout(timer)
        resolve()
      })
      sendMessage(reached, { type: 'shutdown' })
    })
  }

  // Reaches a Blind Spot of this version and answers with its welcome, ending one of another version first, which it
  // says it did, its Build kept as the last reached until another welcomes. One that closes before it welcomes, e.g. as it ends, or that can't be reached in time, is tried again,
  // up to `attempts` times in all.
  async function establish (attempts: number) {
    let endedOtherVersion = false
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const reached = await reach(socketPath, launch, launchTimeoutMilliseconds)
        const welcome = await greet(reached)
        if (welcome?.version === protocolVersion) return { reached, welcome, endedOtherVersion }
        if (welcome) {
          blindSpotBuild = welcome.build
          endedOtherVersion = true
          await shutdown(reached)
        } else {
          reached.destroy()
        }
      } catch {
        // Not reached in time; tried again below.
      }
      await delay(retryMilliseconds)
    }
    throw new Error(`Blind Spot couldn't be reached at ${socketPath}`)
  }

  // From here messages go to the Blind Spot reached, those that waited first, and its Build is the one its welcome
  // reported, if any. Losing it ends every Shell.
  function connected (reached: Socket, welcome: Extract<BlindSpotMessage, { type: 'welcome' }>) {
    socket = reached
    blindSpotBuild = welcome.build
    reached.once('close', lost)
    for (const message of waiting) sendMessage(reached, message)
    waiting = []
  }

  // A window waiting on Blind Spot, or a scrollback report, has all it will get from the one lost.
  function settleWaiting () {
    for (const settle of [...attaching.values(), ...scrollbackReports.values()]) settle()
    attaching.clear()
    scrollbackReports.clear()
  }

  // The Shells went with Blind Spot. A window waiting on one has all it will get, and another Blind Spot is started for
  // the fresh Shells, tried until one is reached; the fresh Shells' messages wait for it. Each window keeps what the lost
  // Shells printed, marked off as a restored Pane's output is, and follows the fresh Shell the core starts in each Pane
  // it showed. Should the connection alone have broken, the Blind Spot reached again ends each Shell a fresh one takes
  // the place of. A Pane whose Shell failed to start had none to lose, and stays as it is. Blind Spot ending on a signal
  // isn't a failure, so the app isn't told of it, though the Shells are lost all the same. Once the app has begun
  // quitting, it's as though the app had closed first: nothing is marked or started again, and what waited on Blind Spot
  // is let go, so saving for the quit doesn't wait on it.
  async function lost () {
    socket = undefined
    const signalled = endingOnSignal
    endingOnSignal = false
    if (options.quitting()) return settleWaiting()
    const failed = [...panes].filter(([, pane]) => pane.state === 'failed')
    if (!signalled) options.blindSpotLost(panes.size - failed.length)
    const attached = [...panes].flatMap(([paneId, pane]) =>
      pane.state === 'attached' ? [{ paneId, window: pane.window }] : []
    )
    panes.clear()
    for (const [paneId, pane] of failed) panes.set(paneId, pane)
    settleWaiting()
    const marker = options.lostShellsMarker()
    for (const { paneId, window } of attached) window.paneData(paneId, marker)
    emit({ type: 'shellsLost' })
    for (const { paneId, window } of attached) {
      resizeToWindow(paneId)
      attachTo(window, paneId)
    }
    const { reached, welcome } = await establish(Infinity)
    connected(reached, welcome)
  }

  return {
    async connect () {
      const { reached, welcome, endedOtherVersion } = await establish(3)
      fromBefore = welcome.shells ?? []
      saved = welcome.scrollback ?? {}
      for (const { paneId, exited } of fromBefore) if (!exited) panes.set(paneId, { state: 'windowless' })
      connected(reached, welcome)
      return { endedOtherVersion }
    },
    shellsFromBefore: () => fromBefore,
    savedScrollback: () => saved,
    blindSpotBuild: () => blindSpotBuild,
    // A Pane whose Shell failed to start keeps what its window showed, the fresh Shell's output following it there, at
    // the window's size.
    start (paneId, { workingDirectory, shell = options.loginShell }) {
      const pane = panes.get(paneId)
      const failed = pane?.state === 'failed' ? pane : undefined
      const restoredOutput = failed ? starts.get(paneId)?.shownBefore : options.restoredOutput(paneId)
      starts.set(paneId, { shell, workingDirectory, shownBefore: restoredOutput })
      panes.set(paneId, { state: 'awaited' })
      send({ type: 'start', paneId, workingDirectory, shell, scrollbackLines: options.scrollbackLines(), restoredOutput })
      if (!failed?.window) return
      resizeToWindow(paneId)
      attachTo(failed.window, paneId)
    },
    // A Pane whose Shell failed to start has none to stop.
    stop (paneId) {
      if (panes.get(paneId)?.state === 'failed') return forget(paneId)
      send({ type: 'stop', paneId })
    },
    subscribe (listener) {
      listeners.push(listener)
    },
    // A Pane whose Shell failed to start has nothing more to show.
    attach (window, paneId, size) {
      const pane = panes.get(paneId)
      const start = starts.get(paneId)
      sizes.set(paneId, size)
      const shownBefore = start ? start.shownBefore : options.restoredOutput(paneId)
      if (pane?.state !== 'windowless' && shownBefore !== undefined) window.paneData(paneId, shownBefore)
      if (pane?.state === 'failed') {
        panes.set(paneId, { state: 'failed', window })
        return Promise.resolve()
      }
      send({ type: 'resize', paneId, ...size })
      return attachTo(window, paneId)
    },
    report (window, report) {
      if (!shows(window, report.paneId)) return
      if (report.type === 'title') send({ type: 'reportTitle', paneId: report.paneId, title: report.title })
      else emit(report)
    },
    windowClosed (window) {
      for (const [paneId, pane] of panes) {
        if (pane.state === 'failed' && pane.window === window) panes.set(paneId, { state: 'failed' })
        if (!shows(window, paneId)) continue
        panes.set(paneId, { state: 'windowless' })
        send({ type: 'windowClosed', paneId })
      }
    },
    reportWindowlessScrollback () {
      if (!socket) return Promise.resolve()
      lastRequestId += 1
      const requestId = lastRequestId
      return new Promise<void>((resolve) => {
        scrollbackReports.set(requestId, resolve)
        send({ type: 'reportWindowlessScrollback', requestId })
      })
    },
    setScrollbackLines (lines) {
      send({ type: 'setScrollbackLines', lines })
    },
    setOnQuit (onQuit) {
      send({ type: 'onQuit', onQuit })
    },
    write (paneId, data) {
      send({ type: 'write', paneId, data })
    },
    resize (paneId, size) {
      sizes.set(paneId, size)
      send({ type: 'resize', paneId, ...size })
    },
    clearScreen (paneId) {
      send({ type: 'clearScreen', paneId })
    },
    close () {
      socket?.off('close', lost)
      socket?.end()
      socket = undefined
    },
  }
}
