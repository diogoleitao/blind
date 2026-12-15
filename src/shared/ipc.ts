import type { ProgramStatusReport } from '../core/attention'
import type { ActivitySound, MenuBarIcon } from '../core/config'
import type { Effect, PaletteResult, SessionSwitcherView, ShownWorkflowImport } from '../core/core'
import type { PaneId } from '../core/state'
import type { ThemeImport } from '../core/theme-import'
import type { CoreWindowMessage } from '../core/window-messages'
import type { QuitPrompt } from './quit-prompt'

export interface TerminalSize {
  cols: number;
  rows: number;
}

// What a Session's window is told on its one channel.
export type WindowMessage = CoreWindowMessage

// What the Command Palette asks for in place of a search: a Session's name, a Tab's title, a value for a Workflow
// starting, or a new Workflow's name.
export type PalettePrompt = Extract<
  Effect,
  { type: 'askSessionName' | 'askTabTitle' | 'askWorkflowValue' | 'askWorkflowName' }
>

export const channels = {
  windowMessage: 'window:message',
  showSessionBanner: 'session:banner',
  showSessionSwitcher: 'sessionSwitcher:show',
  hideSessionSwitcher: 'sessionSwitcher:hide',
  cmdReleased: 'sessionSwitcher:cmdReleased',
  closePalette: 'palette:close',
  focusPane: 'pane:focus',
  attachPane: 'pane:attach',
  writeToPane: 'pane:write',
  resizePane: 'pane:resize',
  paneData: 'pane:data',
  reportScrollback: 'pane:scrollback',
  reportNotification: 'pane:notification',
  reportProgramStatus: 'pane:status',
  reportTitle: 'pane:title',
  flushScrollback: 'scrollback:flush',
  scrollbackFlushed: 'scrollback:flushed',
  openPalette: 'palette:open',
  dismissPalette: 'palette:dismiss',
  searchPalette: 'palette:search',
  choosePaletteResult: 'palette:choose',
  promptPalette: 'palette:prompt',
  answerPalettePrompt: 'palette:answer',
  movePalette: 'palette:move',
  toggleActivitySidebar: 'activitySidebar:toggle',
  chooseActivitySidebarPane: 'activitySidebar:choose',
  pickTheme: 'theme:pick',
  searchThemes: 'theme:search',
  previewTheme: 'theme:preview',
  pickMenuBarIcon: 'menuBarIcon:pick',
  searchMenuBarIcons: 'menuBarIcon:search',
  previewMenuBarIcon: 'menuBarIcon:preview',
  pickActivitySound: 'activitySound:pick',
  searchActivitySounds: 'activitySound:search',
  previewActivitySound: 'activitySound:preview',
  pickBuild: 'build:pick',
  searchBuild: 'build:search',
  pickWorkflow: 'workflow:pick',
  searchWorkflows: 'workflow:search',
  pickSetting: 'setting:pick',
  searchSettings: 'setting:search',
  searchSettingValues: 'settingValue:search',
  showBanner: 'banner:show',
  showThemeImport: 'themeImport:show',
  saveThemeImport: 'themeImport:save',
  showWorkflowImport: 'workflowImport:show',
  saveWorkflowImport: 'workflowImport:save',
  findInPane: 'pane:find',
  clearScreen: 'pane:clear',
  copy: 'clipboard:copy',
  copyText: 'clipboard:write',
  showCopyBanner: 'clipboard:banner',
  paste: 'clipboard:paste',
  openableLinks: 'link:openable',
  openLink: 'link:open',
  askQuit: 'quit:ask',
  answerQuit: 'quit:answer',
} as const

// What the preload script exposes to the renderer as `window.blind`.
export interface BlindApi {
  // Called with each message for this window.
  listen(listener: (message: WindowMessage) => void): void;
  // Called with the Session's label when cycling has just swapped this window in, to show the Session Banner.
  onShowSessionBanner(listener: (label: string) => void): void;
  // Called to draw the Session Switcher over this window, or redraw it with the highlight moved.
  onShowSessionSwitcher(listener: (view: SessionSwitcherView) => void): void;
  // Called to take the Session Switcher away from over this window.
  onHideSessionSwitcher(listener: () => void): void;
  // The mouse moved without Cmd held while the Session Switcher showed, so Cmd was let go unseen.
  cmdReleased(): void;
  // Called to close the Command Palette, if it's open, as closing it without a choice does.
  onClosePalette(listener: () => void): void;
  focusPane(paneId: PaneId): void;
  attachPane(paneId: PaneId, size: TerminalSize): Promise<void>;
  writeToPane(paneId: PaneId, data: string): void;
  resizePane(paneId: PaneId, size: TerminalSize): void;
  onPaneData(listener: (paneId: PaneId, data: string) => void): void;
  // Sends a Pane's serialized terminal, for Restore.
  reportScrollback(paneId: PaneId, scrollback: string): void;
  // A program in the Pane sent a desktop notification.
  reportNotification(paneId: PaneId): void;
  // A program in the Pane reported one of its status records.
  reportProgramStatus(paneId: PaneId, report: ProgramStatusReport): void;
  // The Pane's program, or its Shell, set a title with OSC 0 or 2.
  reportTitle(paneId: PaneId, title: string): void;
  // Called before the app quits. The listener reports every Pane's scrollback before it returns.
  onFlushScrollback(listener: () => void): void;
  // Called when the Command Palette's shortcut asks for it.
  onOpenPalette(listener: () => void): void;
  // The Command Palette closed without a choice.
  dismissPalette(): void;
  searchPalette(query: string): Promise<PaletteResult[]>;
  choosePaletteResult(result: PaletteResult): void;
  // Called when an App Action needs a name or title typed into the Command Palette.
  onPalettePrompt(listener: (prompt: PalettePrompt) => void): void;
  answerPalettePrompt(prompt: PalettePrompt, answer: string): void;
  // The user dragged the Command Palette to the position.
  movePalette(position: number): void;
  // Called when the Activity Sidebar's shortcut, or its Command Palette action, asks for it to open or close.
  onToggleActivitySidebar(listener: () => void): void;
  // A row of the Activity Sidebar was chosen, standing for the Pane.
  chooseActivitySidebarPane(paneId: PaneId): void;
  // Called when the Command Palette should list the Themes instead of searching.
  onPickTheme(listener: () => void): void;
  searchThemes(query: string): Promise<PaletteResult[]>;
  // The Theme the Command Palette's selection moved to.
  previewTheme(name: string): void;
  // Called with the icon in effect when the Command Palette should list the menu bar icons instead of searching.
  onPickMenuBarIcon(listener: (icon: MenuBarIcon) => void): void;
  searchMenuBarIcons(query: string): Promise<PaletteResult[]>;
  // The menu bar icon the Command Palette's selection moved to.
  previewMenuBarIcon(icon: MenuBarIcon): void;
  // Called with the sound the activity.sound setting names when the Command Palette should list the Activity sounds
  // instead of searching.
  onPickActivitySound(listener: (sound: ActivitySound) => void): void;
  searchActivitySounds(query: string): Promise<PaletteResult[]>;
  // The Activity sound the Command Palette's selection moved to.
  previewActivitySound(sound: ActivitySound): void;
  // Called when the Command Palette should list the Build instead of searching.
  onPickBuild(listener: () => void): void;
  searchBuild(query: string): Promise<PaletteResult[]>;
  // Called when the Command Palette should list the Workflows instead of searching.
  onPickWorkflow(listener: () => void): void;
  searchWorkflows(query: string): Promise<PaletteResult[]>;
  // Called when the Command Palette should list the settings instead of searching.
  onPickSetting(listener: () => void): void;
  searchSettings(query: string): Promise<PaletteResult[]>;
  // The values the Command Palette lists for the setting, as it's named in the settings list.
  searchSettingValues(setting: string, query: string): Promise<PaletteResult[]>;
  // Called with the text of a Banner to show, e.g. naming a Workflow that stopped.
  onShowBanner(listener: (text: string) => void): void;
  // Called when the Command Palette should show the Theme file an Import makes, to be saved, or why it was refused.
  onShowThemeImport(listener: (themeImport: ThemeImport) => void): void;
  // Saves the Theme file the Command Palette showed.
  saveThemeImport(): void;
  // Called when the Command Palette should show the Workflow an Import makes, to be saved, or why it was refused.
  onShowWorkflowImport(listener: (workflowImport: ShownWorkflowImport) => void): void;
  // Saves the Workflow file the Command Palette showed.
  saveWorkflowImport(): void;
  // Called when the Pane's scrollback should be searched.
  onFindInPane(listener: (paneId: PaneId) => void): void;
  // Called when the Pane's screen should be cleared into its scrollback.
  onClearScreen(listener: (paneId: PaneId) => void): void;
  // Called when what is selected should be copied, which the listener sends to `copyText`.
  onCopy(listener: () => void): void;
  // Puts the text on the clipboard.
  copyText(text: string): void;
  // Called when the Command Palette has copied something, to show the Copy Banner.
  onShowCopyBanner(listener: () => void): void;
  // Called with the clipboard's text when it should be pasted.
  onPaste(listener: (text: string) => void): void;
  // Answers, for each link found in the Pane's terminal, whether Cmd+clicking it opens something: a URL, or a path to a
  // file or folder that exists.
  openableLinks(paneId: PaneId, texts: string[]): Promise<boolean[]>;
  // Opens a URL in the default browser, or a path with its default app.
  openLink(paneId: PaneId, text: string): void;
  // Called when the window should ask whether to quit, which the listener answers with `answerQuit`.
  onAskQuit(listener: (asked: QuitPrompt) => void): void;
  answerQuit(confirmed: boolean): void;
}
