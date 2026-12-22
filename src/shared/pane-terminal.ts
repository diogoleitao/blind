import { SerializeAddon } from '@xterm/addon-serialize'
import type { Terminal as HeadlessTerminal } from '@xterm/headless'
import type { Terminal as WindowTerminal } from '@xterm/xterm'
import {
  isNotification,
  notificationOscs,
  programStatus,
  programStatusSupported,
  type ProgramStatusReport,
} from '../core/attention'
import { clearScreen } from '../core/clear-screen'
import { type ScrollRegion, watchScrollRegion } from '../core/scroll-region'

// What a Pane's terminal reports, each as it happens.
export interface PaneTerminalReports {
  // Everything the terminal sends the Shell: what's typed into it, and its answers to the program's queries.
  onInput(data: string): void;
  onNotification(): void;
  onProgramStatus(report: ProgramStatusReport): void;
  onTitle(title: string): void;
}

export interface PaneTerminal {
  // Clears the screen into the scrollback, once everything written so far is in, as Clear Screen does. Calls `done`
  // once it's through.
  clearScreen(done?: () => void): void;
  // The scroll region the program has set, or undefined while it is the whole screen.
  scrollRegion(): ScrollRegion | undefined;
  // The scrollback saved for Restore, once everything written so far is in: without a full-screen program's screen or
  // the modes, which belong to a process that won't be there after Restore.
  scrollback(): Promise<string>;
  // Once everything written so far is in, its screen and scrollback with the modes xterm.js itself keeps track of. A
  // program's other modes, scroll region and character set are left out.
  serialized(): Promise<string>;
}

// The rules every Pane's xterm.js terminal follows, a window's or Blind Spot's headless one. It passes on what asks for
// the user's attention: a program's OSC 7501 status reports, its query answered so it sends them, and its desktop
// notifications, neither of which the terminal shows. It passes on the titles the program sets too, and clears its
// screen and serializes it as a Pane's terminal does.
export function watchPaneTerminal (
  terminal: WindowTerminal | HeadlessTerminal,
  reports: PaneTerminalReports
): PaneTerminal {
  const serialize = new SerializeAddon()
  // The two packages type their addons apart, though the serialize addon reads either terminal.
  terminal.loadAddon(serialize as never)
  const scrollRegion = watchScrollRegion(terminal)
  terminal.onData((data) => reports.onInput(data))
  terminal.onTitleChange((title) => reports.onTitle(title))
  terminal.parser.registerOscHandler(7501, (payload) => {
    const status = programStatus(payload)
    if (status?.type === 'query') reports.onInput(programStatusSupported)
    if (status?.type === 'report') reports.onProgramStatus({ id: status.id, state: status.state })
    return true
  })
  for (const osc of notificationOscs) {
    terminal.parser.registerOscHandler(osc, (payload) => {
      if (isNotification(osc, payload)) reports.onNotification()
      return true
    })
  }

  // Resolves once the terminal has taken in everything written to it so far.
  function parsed () {
    return new Promise<void>((resolve) => terminal.write('', resolve))
  }

  return {
    clearScreen (done) {
      clearScreen(terminal, scrollRegion, done)
    },
    scrollRegion,
    async scrollback () {
      await parsed()
      return serialize.serialize({ scrollback: terminal.options.scrollback, excludeAltBuffer: true, excludeModes: true })
    },
    async serialized () {
      await parsed()
      return serialize.serialize({ scrollback: terminal.options.scrollback })
    },
  }
}
