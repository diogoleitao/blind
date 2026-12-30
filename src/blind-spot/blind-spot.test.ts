import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ShellOnQuit } from '../core/config'
import type { Build, SavedScrollback, ShellEvent } from '../core/ports'
import { createBlindSpotShellHost } from '../main/blind-spot-shell-host'
import {
  type BlindSpot,
  createBlindSpot,
  type EndReason,
  type KeptForNextApp,
  type Pty,
  type ShellStartFailure,
} from './blind-spot'
import type { Signal } from './log'
import { protocolVersion, receiveMessages, sendMessage } from './protocol'
import { serveBlindSpot } from './server'

// A pseudo-terminal whose Shell's output, exit and process the test decides.
interface FakePty extends Pty {
  shell: string;
  written: string[];
  killed: boolean;
  // As last resized, absent until it is.
  size?: { cols: number; rows: number };
  output(data: string): void;
  exit(): void;
}

function createFakePty (shell: string, pid: number): FakePty {
  const dataListeners: ((data: string) => void)[] = []
  const exitListeners: (() => void)[] = []
  let exited = false
  const pty: FakePty = {
    pid,
    shell,
    written: [],
    killed: false,
    write: (data) => pty.written.push(data),
    resize: (cols, rows) => {
      pty.size = { cols, rows }
    },
    kill: () => {
      pty.killed = true
      pty.exit()
    },
    pause: () => {},
    resume: () => {},
    onData: (listener) => dataListeners.push(listener),
    onExit: (listener) => exitListeners.push(listener),
    output: (data) => dataListeners.forEach((listener) => listener(data)),
    exit: () => {
      if (exited) return
      exited = true
      exitListeners.forEach((listener) => listener())
    },
  }
  return pty
}

const directories: string[] = []
const servers: Server[] = []

afterEach(() => {
  for (const server of servers.splice(0)) server.close()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

// A place for Blind Spot's socket, and what launching Blind Spot there starts: one in this process, with fake ptys
// whose working directory and running program the test sets. Each Blind Spot launched is listed, with what it saved and
// why it ended, if it has. Each waits `firstConnectionWaitMilliseconds` for its first app, if given.
function createWorld ({ firstConnectionWaitMilliseconds }: { firstConnectionWaitMilliseconds?: number } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'blind-spot-'))
  directories.push(directory)
  const socketPath = join(directory, 'blind-spot.sock')
  const ptys: FakePty[] = []
  const inspected = new Map<number, { workingDirectory?: string; runningProgram?: string }>()
  const launched: {
    blindSpot: BlindSpot;
    endedFor?: EndReason;
    saved: Record<string, SavedScrollback>[];
    sockets: Socket[];
    server?: Server;
  }[] = []
  let keptOnDisk: KeptForNextApp | undefined
  // How many launches from now start nothing, as though Blind Spot failed to start.
  let launchesFailing = 0
  // What starting each of these shells throws, as node-pty does when it can't start one.
  const failingShells = new Map<string, unknown>()
  // Each failure to start a Shell Blind Spot logged.
  const failures: ShellStartFailure[] = []

  function launch () {
    if (launchesFailing > 0) {
      launchesFailing -= 1
      return
    }
    const saved: Record<string, SavedScrollback>[] = []
    const blindSpot = createBlindSpot({
      spawnShell: ({ shell }) => {
        if (failingShells.has(shell)) throw failingShells.get(shell)
        const pty = createFakePty(shell, ptys.length + 1)
        ptys.push(pty)
        return pty
      },
      workingDirectoryOf: async (pid) => {
        world.inspections += 1
        return inspected.get(pid)?.workingDirectory
      },
      runningProgramOf: async (pid) => inspected.get(pid)?.runningProgram,
      shellFailedToStart: (failure) => failures.push(failure),
      save: (kept) => {
        saved.push(kept.scrollback)
        keptOnDisk = kept
      },
      kept: keptOnDisk,
      now: () => 5_000,
      build: world.build,
      end: (reason) => {
        instance.endedFor = reason
        instance.server?.close()
      },
      inspectionDelayMilliseconds: 1,
      reportDelayMilliseconds: 1,
      firstConnectionWaitMilliseconds,
    })
    const instance: (typeof launched)[number] = { blindSpot, saved, sockets: [] }
    launched.push(instance)
    serveBlindSpot(blindSpot, socketPath).then((server) => {
      if (!server) return
      instance.server = server
      servers.push(server)
      server.on('connection', (socket) => instance.sockets.push(socket))
    })
  }

  // An app's ShellHost, with what it heard, and how many Shells each Blind Spot it lost ran. `restored` is each restored
  // Pane's saved output; `quitting` whether the app has begun quitting, which it hasn't unless given.
  function app ({
    onQuit = 'keepRunning',
    restored = {},
    quitting = () => false,
  }: { onQuit?: ShellOnQuit; restored?: Record<string, string>; quitting?: () => boolean } = {}) {
    const events: ShellEvent[] = []
    const lost: number[] = []
    const host = createBlindSpotShellHost({
      blindSpotLost: (shells) => lost.push(shells),
      quitting,
      socketPath,
      launch,
      loginShell: '/bin/zsh',
      scrollbackLines: () => 1_000,
      onQuit: () => onQuit,
      restoredOutput: (paneId) => restored[paneId],
      lostShellsMarker: () => '-- lost --',
      failedToStartBlock: ({ shell, workingDirectory, reason }) => `[${shell} in ${workingDirectory}: ${reason}]`,
      launchTimeoutMilliseconds: 200,
    })
    host.subscribe((event) => events.push(event))
    // What the Pane's terminal read, as the host reported it, leaving out its output.
    const reported = (paneId: string) =>
      events.filter((event) => event.type !== 'output' && 'paneId' in event && event.paneId === paneId)
    return { host, events, reported, lost }
  }

  // Ends Blind Spot as though it crashed: its connections close with no word.
  function crash () {
    const instance = launched.at(-1)!
    for (const socket of instance.sockets) socket.destroy()
    instance.server?.close()
  }

  // Ends Blind Spot as a signal does: it tells its app why, then its connections close as it exits.
  async function signal (received: Signal) {
    await launched.at(-1)!.blindSpot.endingOn(received)
    crash()
  }

  const failLaunches = (count: number) => {
    launchesFailing = count
  }

  // Starting the shell throws what's given from now.
  const failToStart = (shell: string, thrown: unknown) => {
    failingShells.set(shell, thrown)
  }
  // Starting the shell works again from now.
  const letStart = (shell: string) => {
    failingShells.delete(shell)
  }

  const world = {
    socketPath,
    ptys,
    failures,
    failToStart,
    letStart,
    inspected,
    inspections: 0,
    // The Build each Blind Spot launched from now runs.
    build: { version: '1.0.0', commit: '45e9d74b1c0a8f3e2d6b9a7c5e4f3d2c1b0a9e8f' } as Build,
    launched,
    launch,
    app,
    crash,
    signal,
    failLaunches,
  }
  return world
}

type World = ReturnType<typeof createWorld>

type Host = ReturnType<World['app']>['host']

// A window's page, with what it was sent for each Pane.
function createWindow () {
  const sent = new Map<string, string[]>()
  return {
    paneData (paneId: string, data: string) {
      sent.set(paneId, [...(sent.get(paneId) ?? []), data])
    },
    received: (paneId: string) => sent.get(paneId) ?? [],
  }
}

// Attaches a window, a new one unless given, to the Pane, answering it once it has everything before the live output.
async function attachWindow (host: Host, paneId: string, window = createWindow()) {
  await host.attach(window, paneId, { cols: 80, rows: 24 })
  return window
}

// What a terminal shows after being written the data, line by line, trailing spaces trimmed.
async function screenOf (data: string) {
  const terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true })
  await new Promise<void>((resolve) => terminal.write(data, resolve))
  const lines = []
  for (let y = 0; y < terminal.buffer.active.length; y++) {
    lines.push(terminal.buffer.active.getLine(y)!.translateToString(true))
  }
  terminal.dispose()
  return lines.join('\n').trimEnd()
}

describe('Blind Spot', () => {
  it('is started by the first app, which then runs its Shells there', async () => {
    const world = createWorld()
    const { host } = world.app()

    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/bash' })

    await vi.waitFor(() => expect(world.ptys.map((pty) => pty.shell)).toEqual(['/bin/bash']))
    expect(world.launched).toHaveLength(1)
    expect(host.shellsFromBefore()).toEqual([])
  })

  it("holds a Shell's output until a window shows its Pane, then passes it on live", async () => {
    const world = createWorld()
    const { host } = world.app()
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.ptys[0].output('$ ')

    const window = await attachWindow(host, 'pane-1')
    world.ptys[0].output('ls')

    await vi.waitFor(() => expect(window.received('pane-1')).toEqual(['$ ', 'ls']))
    host.write('pane-1', 'x')
    await vi.waitFor(() => expect(world.ptys[0].written).toEqual(['x']))
  })

  it('keeps the Shells running after the app goes, for the next app to find, each Pane shown as it was', async () => {
    const world = createWorld()
    const first = world.app()
    await first.host.connect()
    first.host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    await attachWindow(first.host, 'pane-1')
    world.ptys[0].output('$ vim\r\n\x1b[?1049h\x1b[?1hediting')

    first.host.close()
    const next = world.app({ restored: { 'pane-1': 'saved before' } })
    await next.host.connect()

    expect(world.launched).toHaveLength(1)
    expect(world.ptys[0].killed).toBe(false)
    expect(next.host.shellsFromBefore()).toEqual([{ paneId: 'pane-1', missed: [] }])
    const window = await attachWindow(next.host, 'pane-1')
    const replay = window.received('pane-1').join('')
    expect(replay).not.toContain('saved before')
    expect(replay).toContain('\x1b[?1049h')
    expect(replay).toContain('\x1b[?1h')
    // The alternate screen keeps the cursor's row, below the prompt.
    expect(await screenOf(replay)).toBe('\nediting')
  })

  it('shows the next app a Pane whose screen was cleared as it was left, the prompt on top and the output above it', async () => {
    const world = createWorld()
    const first = world.app()
    await first.host.connect()
    first.host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    await attachWindow(first.host, 'pane-1')
    world.ptys[0].output('$ ls\r\nsrc\r\n$ ')

    first.host.clearScreen('pane-1')
    first.host.close()
    const next = world.app()
    await next.host.connect()

    const window = await attachWindow(next.host, 'pane-1')
    const terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true })
    await new Promise<void>((resolve) => terminal.write(window.received('pane-1').join(''), resolve))
    const buffer = terminal.buffer.active
    expect([buffer.baseY, buffer.cursorY, buffer.cursorX]).toEqual([2, 0, 2])
    expect(buffer.getLine(buffer.baseY)!.translateToString(true)).toBe('$ ')
    expect(buffer.getLine(0)!.translateToString(true)).toBe('$ ls')
    terminal.dispose()
  })

  it('hands the next app what each Pane reported while no app was there, in order', async () => {
    const world = createWorld()
    const first = world.app()
    await first.host.connect()
    first.host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    first.host.close()
    await vi.waitFor(() => expect(world.launched[0].saved.at(-1)).toHaveProperty('pane-1'))

    world.inspected.set(1, { workingDirectory: '/Users/me/api', runningProgram: 'claude' })
    world.ptys[0].output('\x1b]9;Done\x07')
    await vi.waitFor(() => expect(world.inspections).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 20))
    const next = world.app()
    await next.host.connect()

    expect(next.host.shellsFromBefore()).toEqual([
      {
        paneId: 'pane-1',
        missed: [
          { type: 'notification', paneId: 'pane-1' },
          { type: 'workingDirectoryChanged', paneId: 'pane-1', workingDirectory: '/Users/me/api' },
          { type: 'runningProgramChanged', paneId: 'pane-1', runningProgram: 'claude' },
        ],
      },
    ])
  })

  it('saves scrollback while no app is there, handing it to the next app, and saving it no longer', async () => {
    const world = createWorld()
    const first = world.app()
    await first.host.connect()
    first.host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    first.host.close()

    world.ptys[0].output('built in 3s')
    await vi.waitFor(() => expect(world.launched[0].saved.at(-1)?.['pane-1']?.text).toContain('built in 3s'))
    const next = world.app()
    await next.host.connect()

    expect(next.host.savedScrollback()['pane-1']).toEqual({ text: expect.stringContaining('built in 3s'), savedAt: 5_000 })
    expect(world.launched[0].saved.at(-1)).toEqual({})
  })

  it('hands the next app what a Shell that exited while no app was there reported, its last scrollback saved, and ends with none left', async () => {
    const world = createWorld()
    const first = world.app()
    await first.host.connect()
    first.host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    first.host.close()
    await vi.waitFor(() => expect(world.launched[0].saved.at(-1)).toHaveProperty('pane-1'))
    world.inspected.set(1, { workingDirectory: '/Users/me/api' })
    world.ptys[0].output('last words')
    await vi.waitFor(() => expect(world.inspections).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 20))

    world.ptys[0].exit()

    await vi.waitFor(() => expect(world.launched[0].endedFor).toBe('idle'))
    await vi.waitFor(() => expect(world.launched[0].saved.at(-1)?.['pane-1']?.text).toContain('last words'))
    const next = world.app({ restored: { 'pane-1': 'last words' } })
    await next.host.connect()
    expect(world.launched).toHaveLength(2)
    expect(next.host.shellsFromBefore()).toEqual([
      {
        paneId: 'pane-1',
        missed: [{ type: 'workingDirectoryChanged', paneId: 'pane-1', workingDirectory: '/Users/me/api' }],
        exited: true,
      },
    ])
    expect(next.host.savedScrollback()['pane-1']?.text).toContain('last words')
    // Its Pane has no Shell left to replay, so a window shows its saved output above a fresh Shell's.
    next.host.start('pane-1', { workingDirectory: '/Users/me/api' })
    const window = await attachWindow(next.host, 'pane-1')
    expect(window.received('pane-1')[0]).toBe('last words')
  })

  it('ends the Shells as the app goes, however it goes, while the app would end them on quitting', async () => {
    const world = createWorld()
    const { host } = world.app({ onQuit: 'end' })
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))

    host.close()

    await vi.waitFor(() => expect(world.ptys[0].killed).toBe(true))
    await vi.waitFor(() => expect(world.launched[0].endedFor).toBe('idle'))
  })

  it("isn't lost to the app that goes, which asked for it", async () => {
    const world = createWorld()
    const { host, events, lost } = world.app({ onQuit: 'end' })
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))

    host.close()
    await vi.waitFor(() => expect(world.launched[0].endedFor).toBe('idle'))

    expect(lost).toEqual([])
    expect(events).not.toContainEqual({ type: 'shellsLost' })
  })

  it('ends when an app asks it to shut down', async () => {
    const world = createWorld()
    world.launch()
    await vi.waitFor(() => expect(world.launched[0].server).toBeDefined())

    const socket = connect(world.socketPath)
    await new Promise((resolve) => socket.once('connect', resolve))
    sendMessage(socket, { type: 'shutdown' })

    await vi.waitFor(() => expect(world.launched[0].endedFor).toBe('shutdown'))
  })

  it('ends when the app that started it does not connect in time', async () => {
    const world = createWorld({ firstConnectionWaitMilliseconds: 1 })

    world.launch()

    await vi.waitFor(() => expect(world.launched[0].endedFor).toBe('no app connected in time'))
  })

  it("reports every Pane's Activity and scrollback from its headless terminal once their window closed", async () => {
    const world = createWorld()
    const { host, reported } = world.app()
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    host.start('pane-2', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
    const window = await attachWindow(host, 'pane-1')
    await attachWindow(host, 'pane-2', window)

    host.windowClosed(window)
    // Each headless terminal reports the Pane's scrollback as it takes over.
    await vi.waitFor(() => expect(reported('pane-1').map(({ type }) => type)).toEqual(['scrollback']))
    await vi.waitFor(() => expect(reported('pane-2').map(({ type }) => type)).toEqual(['scrollback']))
    world.ptys[0].output('tests passed\x1b]9;Done\x07')
    world.ptys[1].output('\x1b]9;Done\x07')

    await vi.waitFor(() => expect(reported('pane-1')).toContainEqual({ type: 'notification', paneId: 'pane-1' }))
    await vi.waitFor(() => expect(reported('pane-2')).toContainEqual({ type: 'notification', paneId: 'pane-2' }))
    await vi.waitFor(() =>
      expect(reported('pane-1')).toContainEqual({
        type: 'scrollback',
        paneId: 'pane-1',
        scrollback: expect.stringContaining('tests passed'),
      })
    )
    expect(window.received('pane-1')).toEqual([])
  })

  it("reports what a window's terminal read for a Pane it shows, and drops what a window not showing it reports", async () => {
    const world = createWorld()
    const { host, reported } = world.app()
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    const window = await attachWindow(host, 'pane-1')
    const other = createWindow()

    host.report(other, { type: 'notification', paneId: 'pane-1' })
    host.report(window, { type: 'notification', paneId: 'pane-1' })
    host.report(window, { type: 'programStatus', paneId: 'pane-1', report: { id: 'a', state: 'done' } })
    host.report(window, { type: 'scrollback', paneId: 'pane-1', scrollback: '$ ls' })
    host.report(window, { type: 'title', paneId: 'pane-1', title: 'vim' })
    host.report(other, { type: 'title', paneId: 'pane-1', title: 'other' })

    await vi.waitFor(() => expect(reported('pane-1')).toHaveLength(4))
    expect(reported('pane-1')).toEqual([
      { type: 'notification', paneId: 'pane-1' },
      { type: 'programStatus', paneId: 'pane-1', report: { id: 'a', state: 'done' } },
      { type: 'scrollback', paneId: 'pane-1', scrollback: '$ ls' },
      { type: 'titleChanged', paneId: 'pane-1', title: 'vim' },
    ])
  })

  it('drops what a window reports for a Pane once it has closed, its scrollback coming from the headless terminal', async () => {
    const world = createWorld()
    const { host, reported } = world.app()
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.ptys[0].output('$ ')
    const window = await attachWindow(host, 'pane-1')

    host.windowClosed(window)
    host.report(window, { type: 'scrollback', paneId: 'pane-1', scrollback: 'late' })
    host.report(window, { type: 'notification', paneId: 'pane-1' })

    await vi.waitFor(() => expect(reported('pane-1')).toHaveLength(1))
    expect(reported('pane-1')).toEqual([{ type: 'scrollback', paneId: 'pane-1', scrollback: expect.stringContaining('$') }])
  })

  it("sends a restored Pane's window its restored output, then the output its fresh Shell held for it", async () => {
    const world = createWorld()
    const { host } = world.app({ restored: { 'pane-1': 'saved before\r\n' } })
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.ptys[0].output('$ ')

    const window = await attachWindow(host, 'pane-1')

    expect(window.received('pane-1')).toEqual(['saved before\r\n', '$ '])
  })

  it('tells the app when it is lost, and is started again for the fresh Shells, until one is reached', async () => {
    const world = createWorld()
    const { host, events } = world.app()
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.failLaunches(2)

    world.crash()
    await vi.waitFor(() => expect(events).toEqual([{ type: 'shellsLost' }]))
    host.start('pane-1', { workingDirectory: '/Users/me' })

    await vi.waitFor(() => expect(world.ptys).toHaveLength(2), { timeout: 5_000 })
    expect(world.launched).toHaveLength(2)
  })

  it('tells the app how many Shells it ran when it is lost, as the app hears it is', async () => {
    const world = createWorld()
    const { host, events, lost } = world.app()
    const heardFirst: string[] = []
    // As the core does, a fresh Shell for each Pane once the Shells are lost, so the Blind Spot started in its place has
    // Shells to run and doesn't end.
    host.subscribe((event) => {
      if (event.type !== 'shellsLost') return
      heardFirst.push(lost.length === 1 ? 'count' : 'event')
      host.start('pane-1', { workingDirectory: '/Users/me' })
      host.start('pane-2', { workingDirectory: '/Users/me' })
    })
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    host.start('pane-2', { workingDirectory: '/Users/me' })
    host.start('pane-3', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(3))
    world.ptys[2].exit()
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'shellExited', paneId: 'pane-3' }))

    world.crash()

    await vi.waitFor(() => expect(lost).toEqual([2]))
    expect(heardFirst).toEqual(['count'])
    await vi.waitFor(() => expect(world.ptys).toHaveLength(5))
  })

  it("marks each window's Panes when the Shells are lost, then shows it the fresh Shells' output", async () => {
    const world = createWorld()
    const { host } = world.app()
    await host.connect()
    // As the core does, a fresh Shell for each Pane once the Shells are lost.
    host.subscribe((event) => {
      if (event.type !== 'shellsLost') return
      host.start('pane-1', { workingDirectory: '/Users/me' })
      host.start('pane-2', { workingDirectory: '/Users/me' })
    })
    host.start('pane-1', { workingDirectory: '/Users/me' })
    host.start('pane-2', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
    const first = await attachWindow(host, 'pane-1')
    const second = await attachWindow(host, 'pane-2')
    world.ptys[0].output('one')
    world.ptys[1].output('two')
    await vi.waitFor(() => expect(second.received('pane-2')).toEqual(['two']))

    world.crash()
    await vi.waitFor(() => expect(world.ptys).toHaveLength(4))
    world.ptys[2].output('fresh one')
    world.ptys[3].output('fresh two')

    await vi.waitFor(() => expect(first.received('pane-1')).toEqual(['one', '-- lost --', 'fresh one']))
    await vi.waitFor(() => expect(second.received('pane-2')).toEqual(['two', '-- lost --', 'fresh two']))
  })

  it("starts each fresh Shell at its window's size when the Shells are lost", async () => {
    const world = createWorld()
    const { host } = world.app()
    await host.connect()
    // As the core does, a fresh Shell for each Pane once the Shells are lost.
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
    })
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    await host.attach(createWindow(), 'pane-1', { cols: 180, rows: 50 })

    world.crash()

    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
    await vi.waitFor(() => expect(world.ptys[1].size).toEqual({ cols: 180, rows: 50 }))
  })

  it("starts a fresh Shell at its window's size in a Pane kept from before the app started, when the Shells are lost", async () => {
    const world = createWorld()
    const first = world.app()
    await first.host.connect()
    first.host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    first.host.close()
    const { host } = world.app()
    await host.connect()
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
    })
    await host.attach(createWindow(), 'pane-1', { cols: 180, rows: 50 })

    world.crash()

    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
    await vi.waitFor(() => expect(world.ptys[1].size).toEqual({ cols: 180, rows: 50 }))
  })

  it("starts a fresh Shell at the size its window last gave, when the Shells are lost after the window's terminal resized", async () => {
    const world = createWorld()
    const { host } = world.app()
    await host.connect()
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
    })
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    await host.attach(createWindow(), 'pane-1', { cols: 180, rows: 50 })
    host.resize('pane-1', { cols: 120, rows: 40 })

    world.crash()

    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
    await vi.waitFor(() => expect(world.ptys[1].size).toEqual({ cols: 120, rows: 40 }))
  })

  it('starts a fresh Shell at the size its window gave while no Blind Spot was reached, when the Shells are lost', async () => {
    const world = createWorld()
    const { host, events } = world.app()
    await host.connect()
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
    })
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    await host.attach(createWindow(), 'pane-1', { cols: 180, rows: 50 })
    world.failLaunches(2)

    world.crash()
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'shellsLost' }))
    host.resize('pane-1', { cols: 120, rows: 40 })

    await vi.waitFor(() => expect(world.ptys).toHaveLength(2), { timeout: 5_000 })
    await vi.waitFor(() => expect(world.ptys[1].size).toEqual({ cols: 120, rows: 40 }))
  })

  it("leaves a windowless Pane's fresh Shell for the window that shows it later, at that window's size, when the Shells are lost", async () => {
    const world = createWorld()
    const { host } = world.app()
    await host.connect()
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
    })
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    const closed = createWindow()
    await host.attach(closed, 'pane-1', { cols: 180, rows: 50 })
    host.windowClosed(closed)

    world.crash()
    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
    world.ptys[1].output('fresh')
    const later = createWindow()
    await host.attach(later, 'pane-1', { cols: 100, rows: 30 })

    expect(closed.received('pane-1')).toEqual([])
    expect(world.ptys[1].size).toEqual({ cols: 100, rows: 30 })
    expect(await screenOf(later.received('pane-1').join(''))).toBe('fresh')
  })

  it('tries again when a Blind Spot closes before it welcomes, e.g. as it ends, rather than taking it for another version', async () => {
    const world = createWorld()
    // A Blind Spot just ending: it takes one connection, closes it, and goes.
    const ending = createServer((socket) => {
      socket.destroy()
      ending.close()
    })
    await new Promise<void>((resolve) => ending.listen(world.socketPath, resolve))
    const { host } = world.app()

    const { endedOtherVersion } = await host.connect()

    expect(endedOtherVersion).toBe(false)
    expect(world.launched).toHaveLength(1)
  })

  it('is ended, with its Shells, by an app from another version, which starts its own', async () => {
    const world = createWorld()
    const shutdowns: string[] = []
    // A Blind Spot from another version: it answers hello with its own version, and ends on shutdown.
    const older = createServer((socket) => {
      receiveMessages<{ type: string }>(socket, (message) => {
        if (message.type === 'hello') sendMessage(socket, { type: 'welcome', version: 0 })
        if (message.type === 'shutdown') {
          shutdowns.push('shutdown')
          socket.destroy()
          older.close()
        }
      })
    })
    await new Promise<void>((resolve) => older.listen(world.socketPath, resolve))
    const { host, events, lost } = world.app()

    const { endedOtherVersion } = await host.connect()

    expect(endedOtherVersion).toBe(true)
    expect(shutdowns).toEqual(['shutdown'])
    expect(world.launched).toHaveLength(1)
    expect(host.shellsFromBefore()).toEqual([])
    // The app asked for it to end, so it isn't lost.
    expect(lost).toEqual([])
    expect(events).not.toContainEqual({ type: 'shellsLost' })
  })
})

describe('Blind Spot ending on a signal', () => {
  it.each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)(
    "isn't lost to the app on %s, which marks each window's Panes and starts fresh Shells in a fresh Blind Spot",
    async (received) => {
      const world = createWorld()
      const { host, events, lost } = world.app()
      // As the core does, a fresh Shell for each Pane once the Shells are lost.
      host.subscribe((event) => {
        if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
      })
      await host.connect()
      host.start('pane-1', { workingDirectory: '/Users/me' })
      await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
      const window = await attachWindow(host, 'pane-1')
      world.ptys[0].output('one')
      await vi.waitFor(() => expect(window.received('pane-1')).toEqual(['one']))

      await world.signal(received)
      await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
      world.ptys[1].output('fresh one')

      await vi.waitFor(() => expect(window.received('pane-1')).toEqual(['one', '-- lost --', 'fresh one']))
      expect(events).toContainEqual({ type: 'shellsLost' })
      expect(world.launched).toHaveLength(2)
      expect(lost).toEqual([])
    }
  )

  it("isn't lost to an app that reaches it again while it is still ending", async () => {
    const world = createWorld()
    const { host, lost } = world.app()
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
    })
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))

    // Told, but yet to exit, so the app reaching for a fresh Blind Spot finds this one still listening.
    await world.launched[0].blindSpot.endingOn('SIGTERM')
    await new Promise((resolve) => setTimeout(resolve, 100))
    world.crash()

    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))
    expect(world.launched).toHaveLength(2)
    expect(lost).toEqual([])
  })

  it('leaves the fresh Blind Spot lost to the app when it then ends with no word', async () => {
    const world = createWorld()
    const { host, lost } = world.app()
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me' })
    })
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    await world.signal('SIGTERM')
    await vi.waitFor(() => expect(world.ptys).toHaveLength(2))

    world.crash()

    await vi.waitFor(() => expect(lost).toEqual([1]))
    await vi.waitFor(() => expect(world.ptys).toHaveLength(3))
  })
})

describe('Blind Spot ending once the app has begun quitting', () => {
  it.each([
    ['with no word', (world: World) => world.crash()],
    ['on a signal', (world: World) => world.signal('SIGTERM')],
  ])("isn't lost to the app %s, which marks nothing and starts no Blind Spot", async (_, end) => {
    const world = createWorld()
    let quitting = false
    const { host, events, lost } = world.app({ quitting: () => quitting })
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    const window = await attachWindow(host, 'pane-1')
    world.ptys[0].output('one')
    await vi.waitFor(() => expect(window.received('pane-1')).toEqual(['one']))
    quitting = true

    await end(world)
    // Time enough for the app, were it to look for a fresh Blind Spot, to retry reaching one and launch it.
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(lost).toEqual([])
    expect(events).not.toContainEqual({ type: 'shellsLost' })
    expect(window.received('pane-1')).toEqual(['one'])
    expect(world.launched).toHaveLength(1)
  })

  // So that saving for the quit doesn't wait on a report that won't come.
  it('lets go of a windowless scrollback report under way', async () => {
    const world = createWorld()
    const { host } = world.app({ quitting: () => true })
    await host.connect()

    const reported = host.reportWindowlessScrollback()
    world.crash()

    await expect(reported).resolves.toBeUndefined()
  })
})

describe('A Shell that fails to start', () => {
  it("leaves Blind Spot and its other Shells running, telling the app why and logging it with Blind Spot's Shells", async () => {
    const world = createWorld()
    const { host, events } = world.app()
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.failToStart('/bin/fish', new Error('posix_openpt failed: Device not configured'))

    host.start('pane-2', { workingDirectory: '/Users/me/api', shell: '/bin/fish' })

    await vi.waitFor(() =>
      expect(events).toContainEqual({
        type: 'shellFailedToStart',
        paneId: 'pane-2',
        reason: 'posix_openpt failed: Device not configured',
      })
    )
    expect(world.failures).toEqual([
      {
        paneId: 'pane-2',
        shell: '/bin/fish',
        workingDirectory: '/Users/me/api',
        runningShells: 1,
        reason: 'posix_openpt failed: Device not configured',
      },
    ])
    const window = await attachWindow(host, 'pane-1')
    world.ptys[0].output('still running')
    await vi.waitFor(() => expect(window.received('pane-1')).toEqual(['still running']))
    expect(world.launched).toHaveLength(1)
    expect(world.launched[0].endedFor).toBeUndefined()
  })

  it('leaves a Shell it was to replace ended, and tells the app the Pane has none, giving what was thrown as why', async () => {
    const world = createWorld()
    const { host, events, reported } = world.app()
    await host.connect()
    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.failToStart('/bin/fish', 'out of ptys')

    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })

    await vi.waitFor(() => expect(reported('pane-1')).toHaveLength(1))
    expect(world.ptys[0].killed).toBe(true)
    expect(reported('pane-1')).toEqual([{ type: 'shellFailedToStart', paneId: 'pane-1', reason: 'out of ptys' }])
    expect(world.failures).toEqual([expect.objectContaining({ paneId: 'pane-1', runningShells: 0, reason: 'out of ptys' })])
    expect(events).not.toContainEqual({ type: 'shellExited', paneId: 'pane-1' })
  })

  it("shows the Pane's window why, after what it showed before, as it does a window that shows the Pane later", async () => {
    const world = createWorld()
    const { host, reported } = world.app({ restored: { 'pane-1': 'saved before\r\n' } })
    await host.connect()
    world.failToStart('/bin/fish', new Error('posix_spawnp failed: No such file or directory'))

    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })
    const window = await attachWindow(host, 'pane-1')
    await vi.waitFor(() => expect(reported('pane-1')).toHaveLength(1))

    const failed = '[/bin/fish in /Users/me: posix_spawnp failed: No such file or directory]'
    expect(window.received('pane-1')).toEqual(['saved before\r\n', failed])
    host.windowClosed(window)
    const later = await attachWindow(host, 'pane-1')
    expect(later.received('pane-1')).toEqual([`saved before\r\n${failed}`])
  })

  it("adds a block for each retry that fails, and follows a fresh Shell below them in the Pane's window, at its size", async () => {
    const world = createWorld()
    const { host, reported } = world.app()
    await host.connect()
    world.failToStart('/bin/fish', new Error('one'))
    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })
    const window = await attachWindow(host, 'pane-1')
    host.resize('pane-1', { cols: 120, rows: 40 })
    await vi.waitFor(() => expect(reported('pane-1')).toHaveLength(1))

    world.failToStart('/bin/fish', new Error('two'))
    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })
    await vi.waitFor(() => expect(reported('pane-1')).toHaveLength(2))
    world.letStart('/bin/fish')
    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.ptys[0].output('$ ')

    const blocks = ['[/bin/fish in /Users/me: one]', '[/bin/fish in /Users/me: two]']
    await vi.waitFor(() => expect(window.received('pane-1')).toEqual([...blocks, '$ ']))
    expect(world.ptys[0].size).toEqual({ cols: 120, rows: 40 })
    // Its headless terminal starts from the blocks, for a window that shows the Pane later.
    host.windowClosed(window)
    const later = await attachWindow(host, 'pane-1')
    expect(await screenOf(later.received('pane-1').join(''))).toBe(`${blocks.join('')}$`)
  })

  it("keeps what its window shows when the Shells are lost, and follows the fresh Shell there at the window's size", async () => {
    const world = createWorld()
    const { host, reported } = world.app()
    await host.connect()
    host.subscribe((event) => {
      if (event.type === 'shellsLost') host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })
    })
    world.failToStart('/bin/fish', new Error('one'))
    host.start('pane-1', { workingDirectory: '/Users/me', shell: '/bin/fish' })
    const window = createWindow()
    await host.attach(window, 'pane-1', { cols: 120, rows: 40 })
    await vi.waitFor(() => expect(reported('pane-1')).toHaveLength(1))
    world.letStart('/bin/fish')

    world.crash()
    await vi.waitFor(() => expect(world.ptys).toHaveLength(1))
    world.ptys[0].output('$ ')

    await vi.waitFor(() => expect(window.received('pane-1')).toEqual(['[/bin/fish in /Users/me: one]', '$ ']))
    expect(world.ptys[0].size).toEqual({ cols: 120, rows: 40 })
  })
})

describe("Blind Spot's Build", () => {
  // Reporting Blind Spot not being reached after an update names the Build it had.
  it('is the Build of the Blind Spot last reached when the app ends one of another version and reaches none after', async () => {
    const world = createWorld()
    const older = createServer((socket) => {
      receiveMessages<{ type: string }>(socket, (message) => {
        if (message.type === 'hello') sendMessage(socket, { type: 'welcome', version: 0, build: { version: '0.9.0', commit: 'abc' } })
        if (message.type === 'shutdown') {
          socket.destroy()
          older.close()
        }
      })
    })
    await new Promise<void>((resolve) => older.listen(world.socketPath, resolve))
    world.failLaunches(Infinity)
    const { host } = world.app()

    await expect(host.connect()).rejects.toThrow()

    expect(host.blindSpotBuild()).toEqual({ version: '0.9.0', commit: 'abc' })
  })

  it('is what Blind Spot welcomes the app with', async () => {
    const world = createWorld()
    world.build = { version: '0.1.0', commit: 'b6c7143a9e8f7d6c5b4a3f2e1d0c9b8a7f6e5d4c' }
    const { host } = world.app()

    await host.connect()

    expect(host.blindSpotBuild()).toEqual({ version: '0.1.0', commit: 'b6c7143a9e8f7d6c5b4a3f2e1d0c9b8a7f6e5d4c' })
  })

  it('is none from a Blind Spot of this version that welcomes without one, which the app keeps, not ending it', async () => {
    const world = createWorld()
    const received: string[] = []
    // A Blind Spot from before Builds were reported: it welcomes as one of this version did then.
    const older = createServer((socket) => {
      receiveMessages<{ type: string }>(socket, (message) => {
        received.push(message.type)
        if (message.type === 'hello') sendMessage(socket, { type: 'welcome', version: protocolVersion, shells: [] })
      })
    })
    servers.push(older)
    await new Promise<void>((resolve) => older.listen(world.socketPath, resolve))
    const { host } = world.app()

    const { endedOtherVersion } = await host.connect()

    expect(endedOtherVersion).toBe(false)
    expect(host.blindSpotBuild()).toBeUndefined()
    expect(received).toEqual(['hello'])
    expect(world.launched).toHaveLength(0)
  })
})
