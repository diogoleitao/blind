import type { ProgramStatusReport } from '../core/attention'
import type { ActivitySound, MenuBarIcon } from '../core/config'
import type { PaletteResult } from '../core/core'
import type { PaneId } from '../core/state'
import type { CoreWindowMessage, PalettePrompt } from '../core/window-messages'
import type { QuitPrompt } from './quit-prompt'

export interface TerminalSize {
  cols: number;
  rows: number;
}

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

export const channels = {
  windowMessage: 'window:message',
  cmdReleased: 'sessionSwitcher:cmdReleased',
  focusPane: 'pane:focus',
  attachPane: 'pane:attach',
  writeToPane: 'pane:write',
  resizePane: 'pane:resize',
  reportScrollback: 'pane:scrollback',
  reportNotification: 'pane:notification',
  reportProgramStatus: 'pane:status',
  reportTitle: 'pane:title',
  scrollbackFlushed: 'scrollback:flushed',
  dismissPalette: 'palette:dismiss',
  searchPalette: 'palette:search',
  choosePaletteResult: 'palette:choose',
  answerPalettePrompt: 'palette:answer',
  movePalette: 'palette:move',
  chooseActivitySidebarPane: 'activitySidebar:choose',
  searchThemes: 'theme:search',
  previewTheme: 'theme:preview',
  searchMenuBarIcons: 'menuBarIcon:search',
  previewMenuBarIcon: 'menuBarIcon:preview',
  searchActivitySounds: 'activitySound:search',
  previewActivitySound: 'activitySound:preview',
  searchBuild: 'build:search',
  searchWorkflows: 'workflow:search',
  searchSettings: 'setting:search',
  searchSettingValues: 'settingValue:search',
  saveThemeImport: 'themeImport:save',
  saveWorkflowImport: 'workflowImport:save',
  copyText: 'clipboard:write',
  openableLinks: 'link:openable',
  openLink: 'link:open',
  answerQuit: 'quit:answer',
} as const

// What the preload script exposes to the renderer as `window.blind`.
export interface BlindApi {
  // Called with each message for this window.
  listen(listener: (message: WindowMessage) => void): void;
  // The mouse moved without Cmd held while the Session Switcher showed, so Cmd was let go unseen.
  cmdReleased(): void;
  focusPane(paneId: PaneId): void;
  attachPane(paneId: PaneId, size: TerminalSize): Promise<void>;
  writeToPane(paneId: PaneId, data: string): void;
  resizePane(paneId: PaneId, size: TerminalSize): void;
  // Sends a Pane's serialized terminal, for Restore.
  reportScrollback(paneId: PaneId, scrollback: string): void;
  // A program in the Pane sent a desktop notification.
  reportNotification(paneId: PaneId): void;
  // A program in the Pane reported one of its status records.
  reportProgramStatus(paneId: PaneId, report: ProgramStatusReport): void;
  // The Pane's program, or its Shell, set a title with OSC 0 or 2.
  reportTitle(paneId: PaneId, title: string): void;
  // Every Pane's scrollback has been reported, as `flushScrollback` asked.
  scrollbackFlushed(): void;
  // The Command Palette closed without a choice.
  dismissPalette(): void;
  searchPalette(query: string): Promise<PaletteResult[]>;
  choosePaletteResult(result: PaletteResult): void;
  answerPalettePrompt(prompt: PalettePrompt, answer: string): void;
  // The user dragged the Command Palette to the position.
  movePalette(position: number): void;
  // A row of the Activity Sidebar was chosen, standing for the Pane.
  chooseActivitySidebarPane(paneId: PaneId): void;
  searchThemes(query: string): Promise<PaletteResult[]>;
  // The Theme the Command Palette's selection moved to.
  previewTheme(name: string): void;
  searchMenuBarIcons(query: string): Promise<PaletteResult[]>;
  // The menu bar icon the Command Palette's selection moved to.
  previewMenuBarIcon(icon: MenuBarIcon): void;
  searchActivitySounds(query: string): Promise<PaletteResult[]>;
  // The Activity sound the Command Palette's selection moved to.
  previewActivitySound(sound: ActivitySound): void;
  searchBuild(query: string): Promise<PaletteResult[]>;
  searchWorkflows(query: string): Promise<PaletteResult[]>;
  searchSettings(query: string): Promise<PaletteResult[]>;
  // The values the Command Palette lists for the setting, as it's named in the settings list.
  searchSettingValues(setting: string, query: string): Promise<PaletteResult[]>;
  // Saves the Theme file the Command Palette showed.
  saveThemeImport(): void;
  // Saves the Workflow file the Command Palette showed.
  saveWorkflowImport(): void;
  // Puts the text on the clipboard.
  copyText(text: string): void;
  // Answers, for each link found in the Pane's terminal, whether Cmd+clicking it opens something: a URL, or a path to a
  // file or folder that exists.
  openableLinks(paneId: PaneId, texts: string[]): Promise<boolean[]>;
  // Opens a URL in the default browser, or a path with its default app.
  openLink(paneId: PaneId, text: string): void;
  answerQuit(confirmed: boolean): void;
}
