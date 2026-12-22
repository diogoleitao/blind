import type { ShellEvent } from '../core/ports'
import type { PaneId } from '../core/state'
import type { CoreWindowMessage, CoreWindowRequest } from '../core/window-messages'
import type { QuitPrompt } from './quit-prompt'

export interface TerminalSize {
  cols: number;
  rows: number;
}

// What a window's terminal reads from a Pane's output, or makes of it, for the Pane's ShellHost: the reports it passes
// on as they are, and a title the Pane's program, or its Shell, set with OSC 0 or 2.
export type PaneWindowReport =
  | Extract<ShellEvent, { type: 'notification' | 'programStatus' | 'scrollback' }>
  | { type: 'title'; paneId: PaneId; title: string }

// What the main process tells a Session's window on its own, beside what the core tells it.
export type MainWindowMessage =
  // What the Pane's Shell printed, or the saved scrollback a restored Pane's terminal starts from.
  | { type: 'paneData'; paneId: PaneId; data: string }
  // The clipboard's text, to paste where the window takes typing.
  | { type: 'paste'; text: string }
  // Asked before the app quits: the window reports every Pane's scrollback, then says it has with `scrollbackFlushed`.
  | { type: 'flushScrollback' }
  // Asks whether to quit, answered with `answerQuit`.
  | { type: 'askQuit'; asked: QuitPrompt }
  // Shows the Session Banner with the Session's label, cycling having just swapped this window in.
  | { type: 'showSessionBanner'; label: string }

// What a Session's window is told on its one channel.
export type WindowMessage = CoreWindowMessage | MainWindowMessage

// What a Session's window asks of the main process on its own, beside what it asks of the core.
export type MainWindowRequest =
  // What was typed into the Pane's terminal, for its Shell.
  | { type: 'writeToPane'; paneId: PaneId; data: string }
  | { type: 'resizePane'; paneId: PaneId; size: TerminalSize }
  // What the Pane's terminal read from its output, or its serialized scrollback.
  | { type: 'reportPane'; report: PaneWindowReport }
  // Puts the text on the clipboard.
  | { type: 'copyText'; text: string }
  // Opens a URL in the default browser, or a path with its default app.
  | { type: 'openLink'; paneId: PaneId; text: string }
  // Every Pane's scrollback has been reported, as `flushScrollback` asked.
  | { type: 'scrollbackFlushed' }
  // The answer to `askQuit`.
  | { type: 'answerQuit'; confirmed: boolean }

// What a Session's window asks on its one channel, always for its own Session.
export type WindowRequest = CoreWindowRequest | MainWindowRequest

// Every type of request the main process takes itself; one missing fails the typecheck.
const mainWindowRequestTypes: Record<MainWindowRequest['type'], true> = {
  writeToPane: true,
  resizePane: true,
  reportPane: true,
  copyText: true,
  openLink: true,
  scrollbackFlushed: true,
  answerQuit: true,
}

// Whether the main process takes the request itself, rather than handing it to the core.
export function isMainWindowRequest (request: WindowRequest): request is MainWindowRequest {
  return Object.hasOwn(mainWindowRequestTypes, request.type)
}

// What a Session's window asks of the main process and waits for, on its one query channel.
export type WindowQuery =
  // For each link found in the Pane's terminal, whether Cmd+clicking it opens something: a URL, or a path to a file or
  // folder that exists.
  | { type: 'openableLinks'; paneId: PaneId; texts: string[] }
  // Connects the Pane's terminal to its Shell at the terminal's size, answered once it is.
  | { type: 'attachPane'; paneId: PaneId; size: TerminalSize }

// What the main process answers each query with.
type WindowAnswers = {
  openableLinks: boolean[];
  attachPane: void;
}

// What each query is answered with.
export type WindowAnswer<Query extends WindowQuery> = WindowAnswers[Query['type']]

export const channels = {
  windowMessage: 'window:message',
  windowRequest: 'window:request',
  windowQuery: 'window:query',
} as const

// What the preload script exposes to the renderer as `window.blind`.
export interface BlindApi {
  // Called with each message for this window.
  listen(listener: (message: WindowMessage) => void): void;
  // Every request from this window that waits for no answer.
  send(request: WindowRequest): void;
  // Every query from this window, each answered as its type says.
  ask<Query extends WindowQuery>(query: Query): Promise<WindowAnswer<Query>>;
}
