import { Terminal } from '@xterm/headless'
import { describe, expect, it } from 'vitest'
import { programStatusSupported, type ProgramStatusReport } from '../core/attention'
import { type PaneTerminal, watchPaneTerminal } from './pane-terminal'

// A Pane's terminal, headless as in tests, written to as the Shell's output arrives.
function startTerminal () {
  const terminal = new Terminal({ cols: 40, rows: 10, scrollback: 100, allowProposedApi: true })
  const inputs: string[] = []
  const notifications: number[] = []
  const reports: ProgramStatusReport[] = []
  const titles: string[] = []
  const pane = watchPaneTerminal(terminal, {
    onInput: (data) => inputs.push(data),
    onNotification: () => notifications.push(1),
    onProgramStatus: (report) => reports.push(report),
    onTitle: (title) => titles.push(title),
  })
  const write = (data: string) => new Promise<void>((resolve) => terminal.write(data, resolve))
  return { terminal, pane, write, inputs, notifications, reports, titles }
}

describe("a Pane's terminal", () => {
  it("passes on the program's notifications, status reports and titles", async () => {
    const { write, notifications, reports, titles } = startTerminal()

    await write('\x1b]9;Build done\x07\x1b]9;4;1;50\x07\x1b]7501;id=a:state=done\x1b\\\x1b]2;✳ Claude Code\x07')

    expect(notifications).toEqual([1])
    expect(reports).toEqual([{ id: 'a', state: 'done' }])
    expect(titles).toEqual(['✳ Claude Code'])
  })

  it("sends the Shell what's typed and its answers to the program's queries, the Program Status query's included", async () => {
    const { terminal, write, inputs } = startTerminal()

    terminal.input('ls\r')
    await write('\x1b[6n\x1b]7501;?\x1b\\')

    expect(inputs).toEqual(['ls\r', '\x1b[1;1R', programStatusSupported])
  })

  it("saves scrollback without a full-screen program's screen or modes, everything written so far included", async () => {
    const { terminal, pane } = startTerminal()
    terminal.write('$ ls\r\nsrc\r\n$ vim\r\n\x1b[?1049h\x1b[?2004hEDITING')

    const scrollback = await pane.scrollback()

    expect(scrollback).toContain('src')
    expect(scrollback).not.toContain('EDITING')
    expect(scrollback).not.toContain('\x1b[?2004h')
  })

  describe('on Clear Screen', () => {
    it("clears the screen into the scrollback, the cursor's line and those below it moving to the top", async () => {
      const { terminal, pane } = startTerminal()
      terminal.write('one\r\ntwo\r\n$ \r\n  completion\x1b[3;3H')

      await clearScreen(pane)

      expect(screenText(terminal)).toBe('$ \n  completion')
      expect(cursor(terminal)).toEqual([0, 2])
      expect(await pane.scrollback()).toMatch(/^one\r\ntwo\r\n\$ \r\n {2}completion/)
    })

    it("leaves a full-screen program's screen as it is", async () => {
      const { terminal, pane } = startTerminal()
      terminal.write('$ vim\r\n\x1b[?1049h\x1b[H~\r\n~\r\n~\x1b[3;1H')

      await clearScreen(pane)

      expect(screenText(terminal)).toBe('~\n~\n~')
      expect(cursor(terminal)).toEqual([2, 0])
    })

    it('leaves the screen as it is while a program has set a scroll region', async () => {
      const { terminal, pane } = startTerminal()
      terminal.write('one\r\ntwo\r\n\x1b[2;8r\x1b[3;1H$ ')

      await clearScreen(pane)

      expect(screenText(terminal)).toBe('one\ntwo\n$')
      expect(cursor(terminal)).toEqual([2, 2])
    })

    it('clears the screen again once the scroll region is the whole screen', async () => {
      const { terminal, pane } = startTerminal()
      terminal.write('one\r\n\x1b[2;8r\x1b[r\x1b[2;1H$ ')

      await clearScreen(pane)

      expect(cursor(terminal)).toEqual([0, 2])
    })
  })
})

function clearScreen (pane: PaneTerminal) {
  return new Promise<void>((resolve) => pane.clearScreen(resolve))
}

function screenText (terminal: Terminal) {
  const buffer = terminal.buffer.active
  const lines: string[] = []
  for (let y = 0; y < terminal.rows; y += 1) lines.push(buffer.getLine(buffer.viewportY + y)!.translateToString(true))
  return lines.join('\n').trimEnd()
}

// The cursor's row and column on the screen, counted from 0.
function cursor (terminal: Terminal) {
  return [terminal.buffer.active.cursorY, terminal.buffer.active.cursorX]
}
