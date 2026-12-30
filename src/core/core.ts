import type { ActivitySidebarRow } from './activity-sidebar'
import {
  type ActionStepAction,
  type AppAction,
  type BoundAction,
  type MenuBarAction,
  menuBarActions,
  needsTab,
  type PaletteAction,
  paletteActionLabels,
  type TabAction,
  type TabNumber,
  tabNumbers,
  takesText,
  type TextAction,
} from './app-actions'
import { type ProgramStatusReport, replaces, wantsTheUser } from './attention'
import {
  closedView,
  type CommandPalette,
  type CommandPaletteAction,
  isPaletteWindowInput,
  kindMarkers,
  type PaletteInput,
  type PaletteLevel,
  paletteAfter,
  type PaletteResult,
  type PaletteSearch,
  paletteShown,
  type PaletteSource,
  previewedMenuBarIcon,
  previewedTheme,
} from './command-palette'
import { type FocusDirection, neighbourOf, removePane, replacePane, successorOf } from './layout'
import {
  type ActivitySound,
  activitySounds,
  defaultKeyBindingShortcuts,
  defaultSettings,
  type KeyBindings,
  type MenuBarIcon,
  menuBarIcons,
  type PaneSearchScope,
  type ParsedSettings,
  parseKeyboardShortcuts,
  parseSettings,
  type Settings,
  type StartDirectory,
  starterSettings,
  type TabSearchScope,
} from './config'
import {
  choicesOf,
  descriptionOf,
  editableSettings,
  isRejected,
  propertyOf,
  settingIn,
  shownValueOf,
  typedValue,
  unreadableSettings,
  wordsOf,
} from './editable-settings'
import { fuzzyScore } from './fuzzy'
import { setJsoncProperty } from './jsonc'
import {
  activitySidebarShortcut,
  isSessionCycleKey,
  type KeyPress,
  matchesShortcut,
  overviewShortcut,
} from './key-bindings'
import { type LinkTarget, linkTarget } from './links'
import { compareInOverviewOrder, type OverviewRow } from './overview'
import type {
  Build,
  Clock,
  SavedScrollback,
  ShellEvent,
  ShellFromBefore,
  ShellHost,
  Snapshot,
  StateStore,
} from './ports'
import { defaultPalettePosition } from './palette-position'
import { capScrollback } from './scrollback'
import {
  importTheme,
  type ThemeImportTarget,
  themeImportTargetFor,
  type ThemeSource,
} from './theme-import'
import { builtInThemes, defaultTheme, loadThemes, type Theme, type ThemeFile } from './themes'
import {
  type CoreWindowMessage,
  type CoreWindowRequest,
  type SessionSwitcherRow,
  sessionViewOf,
  windowSettingsOf,
} from './window-messages'
import {
  noRunningWorkflows,
  type RunningWorkflowAction,
  type RunningWorkflowInput,
  runningWorkflowsAfter,
  type RunningWorkflowSource,
} from './running-workflows'
import {
  importWorkflow,
  loadWorkflows,
  newWorkflowFileFor,
  newWorkflowRefusalBannerText,
  placeholdersOf,
  type Workflow,
  type WorkflowFile,
  type WorkflowSource,
  workflowStoppedBannerText,
} from './workflows'
import {
  type CoreState,
  idsIn,
  type Pane,
  panesIn,
  type PaneId,
  type Session,
  type SessionId,
  sessionWithPane,
  type SplitDirection,
  type Tab,
  type TabId,
} from './state'

// A program running in a Session's Panes, by the name it gives itself, and how many of the Panes it runs in.
export interface RunningProgram {
  program: string;
  count: number;
}

// A Session the quit confirmation names, by its label, with the programs quitting ends in it.
export interface QuitSession {
  label: string;
  programs: RunningProgram[];
}

// How long Cmd is held after a press of the Session Switcher's shortcut before it's drawn, about as long as macOS's
// Cmd+Tab waits; letting go sooner switches with nothing drawn.
export const sessionSwitcherDelayMilliseconds = 200

export type Effect =
  | { type: 'closeWindow'; sessionId: SessionId }
  // Fades the app in with the Session visible.
  | { type: 'showApp'; sessionId: SessionId }
  | { type: 'hideApp' }
  // Makes the Session the visible one in place of the Session shown before, without a fade.
  | { type: 'showSession'; sessionId: SessionId }
  // Shows the Session Banner with the Session's label, as its Tab bar shows it, over the Session's window, which cycling
  // has just swapped in.
  | { type: 'showSessionBanner'; sessionId: SessionId; label: string }
  // Asks the user whether to quit, or to restart, which quits and starts Blind again, over the Current Session's window,
  // shown first; answered with `quitConfirmed`, passing `endShells` on. It names, each by its label with the programs
  // quitting ends in it, the Sessions quitting deletes; while quitting ends the Shells, the Closed Sessions running
  // programs; and for Quit and End Shells, every Session running programs. Each list is left out when it names none.
  | {
    type: 'confirmQuit';
    restart?: true;
    endShells?: true;
    deleted?: QuitSession[];
    runningClosed?: QuitSession[];
    running?: QuitSession[];
  }
  // Quitting needs no confirmation: the terminals' scrollback is taken first, then `quitConfirmed` is called, passing
  // `endShells` on.
  | { type: 'saveForQuit'; endShells?: true }
  // Asks the user whether to delete the Session, answered with `deleteConfirmed`, naming the programs deleting ends, if
  // any.
  | { type: 'confirmDelete'; sessionId: SessionId; programs?: RunningProgram[] }
  // Asks the user whether to close the Pane, naming the program closing it ends, answered with `closePaneConfirmed`.
  | { type: 'confirmClosePane'; paneId: PaneId; program: string }
  // Opens the settings file for editing.
  | { type: 'openSettingsFile' }
  // Opens the keyboard shortcuts file for editing, as `openSettingsFile` opens the settings file.
  | { type: 'openKeyboardShortcutsFile' }
  // Everything is saved; the app can exit.
  | { type: 'quit' }
  // Tells the user the settings file's settings that were rejected and fell back to their defaults.
  | { type: 'settingsRejected'; settings: string[] }
  // Tells the user the settings file couldn't be read as a JSON object, comments allowed, so the settings stay as they
  // were.
  | { type: 'settingsUnreadable' }
  // Tells the user the keyboard shortcuts file's actions whose shortcuts were rejected and fell back to their defaults.
  | { type: 'keyboardShortcutsRejected'; actions: string[] }
  // Tells the user the keyboard shortcuts file couldn't be read as a JSON object, comments allowed, so the shortcuts stay
  // as they were.
  | { type: 'keyboardShortcutsUnreadable' }
  // The menu bar icon in effect changed.
  | { type: 'applyMenuBarIcon'; icon: MenuBarIcon }
  // Plays the sound, for a Pane gaining Activity or for the Command Palette's selection moving to it.
  | { type: 'playActivitySound'; sound: ActivitySound }
  // Replaces the settings file's text, e.g. to set the theme setting to the Theme chosen in the Command Palette.
  | { type: 'writeSettings'; text: string }
  // Asks for the file to Import a Theme from, over the Session's window.
  | { type: 'pickThemeImport'; sessionId: SessionId }
  // Writes a new Theme file to the themes folder, never over one already there.
  | { type: 'writeThemeFile'; fileName: string; text: string }
  // Tells the user the Theme files, or their fields, that were rejected, as `loadThemes` names them.
  | { type: 'themesRejected'; rejected: string[] }
  // Pastes the clipboard's text where the Session's window takes typing.
  | { type: 'paste'; sessionId: SessionId }
  // Puts the text on the clipboard.
  | { type: 'copyToClipboard'; text: string }
  // Saves where the user dragged the Command Palette, for the app's next launch.
  | { type: 'savePalettePosition'; position: number }
  // Forgets where the user dragged the Command Palette, so the app's next launch shows it where it starts.
  | { type: 'clearPalettePosition' }
  // Asks the user whether to run the Workflow in the Current Tab, naming the program running in its Current Pane,
  // answered with `workflowConfirmed`.
  | { type: 'confirmWorkflow'; workflow: string; program: string }
  // Tells the user the Workflow files that were skipped.
  | { type: 'workflowsRejected'; rejected: string[] }
  // Writes a new Workflow file to the workflows folder, never over one already there, then opens it for editing as
  // `openSettingsFile` opens the settings file. Failing to write it is told with why.
  | { type: 'createWorkflowFile'; fileName: string; text: string }
  // Opens the Workflow file in the workflows folder for editing, as `openSettingsFile` opens the settings file.
  | { type: 'openWorkflowFile'; fileName: string }
  // Asks for the file to Import a Workflow from, over the Session's window.
  | { type: 'pickWorkflowImport'; sessionId: SessionId }
  // Writes an imported Workflow file to the workflows folder, never over one already there. Failing to write it is told
  // with why.
  | { type: 'writeWorkflowFile'; fileName: string; text: string }
  // Asks GitHub whether an Update is available, then answers with `upToDate`, or tells the user the check failed, or
  // offers to install the Update, answered with `installUpdate`. It names, each by its label with its programs, every
  // Session running programs, which an Update with another Blind Spot protocol version ends; left out when it names
  // none.
  | { type: 'checkForUpdates'; running?: QuitSession[] }

const menuBarIconLabels: Record<MenuBarIcon, string> = {
  monochrome: 'Monochrome',
  colour: 'Colour',
}

// What fixes a settings file the settings list can't edit, or removes a setting it can't empty.
const settingsFileFix = paletteActionLabels.openSettingsJson

// A Session the menu bar icon's menu lists, under its label.
export interface MenuBarSession {
  sessionId: SessionId;
  label: string;
}

// What the Menu Bar Icon's menu lists: the Open Sessions and the Closed Sessions apart, each in cycle order, then the
// App Actions under their Command Palette labels.
export interface MenuBar {
  open: MenuBarSession[];
  closed: MenuBarSession[];
  actions: { action: MenuBarAction; label: string }[];
}

// Why a Pane has Activity: a notification, or its program's status records in a state that wants the user, by id; and
// where its gaining Activity falls among every Pane's, counting up.
interface PaneActivity {
  notified: boolean;
  records: string[];
  gainOrder: number;
}

// The running program Claude Code shows as: it names its process `claude`, unless told not to set titles at all.
const claudeCodeProgram = 'claude'

// Claude Code starts its title with `✳`, or with `◐` and `◑` in turn while it works, which say nothing of the title.
function withoutStatusGlyph (title: string) {
  return title.replace(/^[✳◐◑] /u, '')
}

// Whether Claude Code's title says it's Thinking: it starts with `◐` or `◑` then, and with `✳` once it waits for the user.
function saysThinking (title: string) {
  return /^[◐◑]/u.test(title)
}

// A commit's SHA as git abbreviates it, e.g. `45e9d74`.
export function shortSha (commit: string) {
  return commit.slice(0, 7)
}

// What the dialog says once GitHub says the running Build is the latest commit on `main`.
const upToDateNotice = 'Blind is up to date'

// What the dialog says when Check for Updates finds the update Tab still open.
const alreadyInstallingNotice = 'An Update is already being installed'

// What the Banner names the update Tab's typing by, should its Shell not reach its prompt in time, as it names a
// Workflow that stopped.
const installUpdateWorkflowName = 'Install Update'

// How each App Action runs: on a Tab when it needs one, with the text it's given when it takes text.
type AppActionRunners = {
  [Action in AppAction]: Action extends TextAction
    ? (tab: Tab, text?: string) => void
    : Action extends TabAction
      ? (tab: Tab) => void
      : () => void
}

// How the core takes each request from a Session's window, given the Session.
type WindowRequestHandlers = {
  [Type in CoreWindowRequest['type']]: (sessionId: SessionId, request: Extract<CoreWindowRequest, { type: Type }>) => void
}

// How the core lists each of the Command Palette's searches, for the text typed.
type PaletteSearches = {
  [Type in PaletteSearch['type']]: (search: Extract<PaletteSearch, { type: Type }>, text: string) => PaletteResult[]
}

export interface CoreDependencies {
  shellHost: ShellHost;
  stateStore: StateStore;
  clock: Clock;
  homeDirectory: string;
  // The app's own Build.
  build: Build;
  // The path of the script, carried in the app, that the update Tab runs to install an Update.
  updateScript: string;
  // Where the user last dragged the Command Palette, as saved; absent when none was saved.
  palettePosition?: number;
}

export interface Core {
  // The Login Launch starts hidden or shown as the loginLaunch.start setting says; started hidden, the app stays off
  // screen until the Hotkey shows it. Answers whether the app started shown.
  start(options: { atLogin: boolean }): { shown: boolean };
  state(): CoreState;
  // With no Open Sessions, opens a new Session and shows it.
  hotkeyPressed(): void;
  // Blind was launched again while it runs: shows the app if it's hidden, opening a new Session first with no Open
  // Sessions, as the Hotkey does.
  launchedAgain(): void;
  // The Session's window asked something of the core, as it does only for its own Session.
  windowRequested(sessionId: SessionId, request: CoreWindowRequest): void;
  // Blind stopped being the active app, e.g. because another app was clicked.
  focusLost(): void;
  // Quitting asks for confirmation first when it deletes Sessions, or, while it ends the Shells, when Closed Sessions run
  // programs.
  quitRequested(): void;
  // Asked from outside, e.g. after a new copy of Blind is installed, so always confirmed, as quitting is.
  restartRequested(): void;
  // GitHub says the running Build is the latest commit on `main`: says Blind is up to date in a dialog over the Current
  // Session, showing the app first as the Hotkey does.
  upToDate(): void;
  // The user chose to install the Update GitHub has: opens the update Tab in the Current Session as the Current Tab,
  // showing the app first as the Hotkey does, and runs the install script in it once its Shell is idle at its prompt.
  installUpdate(): void;
  // Deletes the Sessions quitting deletes and saves. The Shells run on unless `endShells` says, which defaults to what
  // the shell.onQuit setting says, e.g. when the app is told to stop.
  quitConfirmed(options?: { endShells?: boolean }): void;
  // The settings file's text, or undefined without a file. Settings start at their defaults, as without a file. Text
  // that isn't a JSON object, e.g. a save caught halfway through an edit, leaves the settings as they were.
  settingsChanged(text: string | undefined): void;
  // The settings file exists but couldn't be opened; the settings stay as they were.
  settingsUnreadable(): void;
  // The settings file's text the core last wrote couldn't be saved; the settings go back to the file's text as it is,
  // or undefined without a file, without telling of the settings it rejects again.
  settingsNotSaved(text: string | undefined): void;
  // The keyboard shortcuts file's text, or undefined without a file, read as `settingsChanged` reads the settings
  // file's; the settings are left alone.
  keyboardShortcutsChanged(text: string | undefined): void;
  // The keyboard shortcuts file exists but couldn't be opened; the shortcuts stay as they were.
  keyboardShortcutsUnreadable(): void;
  settings(): Settings;
  // The Theme in effect.
  theme(): Theme;
  // The menu bar icon in effect.
  menuBarIcon(): MenuBarIcon;
  // Every Theme file in the themes folder, read again whenever one changes.
  themeFilesChanged(files: ThemeFile[]): void;
  // The file picked to Import a Theme from, over the Session's window.
  themeImportPicked(sessionId: SessionId, source: ThemeSource): void;
  // Every Workflow file in the workflows folder, read again whenever one changes.
  workflowFilesChanged(files: WorkflowFile[]): void;
  // Runs the Workflow that asked whether to run in the Current Tab while its Current Pane runs a program.
  workflowConfirmed(): void;
  // The file picked to Import a Workflow from, over the Session's window. Shows its Workflow, to be saved, or why the
  // Import was refused.
  workflowImportPicked(sessionId: SessionId, source: WorkflowSource): void;
  // Shows the app with the Session chosen from the menu bar icon's menu as the Current Session, reopening a Closed
  // Session first.
  menuBarSessionChosen(sessionId: SessionId): void;
  // Runs an App Action chosen from the Menu Bar Icon's menu; a new Session is shown even while the app is hidden.
  menuBarActionChosen(action: MenuBarAction): void;
  // Removes the Session, Open or Closed, for good, with its scrollback, stopping its Shells.
  deleteConfirmed(sessionId: SessionId): void;
  // Closes the Pane and stops its Shell, as Close Pane does without asking.
  closePaneConfirmed(paneId: PaneId): void;
  // The user typed into the Pane's terminal, which goes to its Shell. In a Failed Pane, typing that holds Enter starts
  // its Shell again, in its working directory with the shell setting's program, and anything else is dropped.
  paneTyped(paneId: PaneId, data: string): void;
  // Runs the action the key is bound to on the Session whose window it was pressed in, answering whether one was, so
  // the Pane's terminal gets the key only when none was. Cmd and the key left of 1 always work the Session Switcher.
  keyPressed(sessionId: SessionId, keyPress: KeyPress): boolean;
  // Cmd and the key left of 1 were pressed, `backwards` with Shift, as keyPressed takes them, for a press caught before
  // it reached a window's key events. It works the Session Switcher on the Current Session.
  sessionCycleKeyPressed(options: { backwards: boolean }): void;
  // The Session's name, or for an Unnamed Session `Session N (<dir>)` with the focused Pane's working directory.
  sessionLabel(sessionId: SessionId): string | undefined;
  menuBar(): MenuBar;
  // The Pane's saved scrollback, for its terminal to replay when it opens.
  scrollback(paneId: PaneId): SavedScrollback | undefined;
  // What Cmd+clicking a link in the Pane's terminal opens: a relative path is taken from the Pane's working directory.
  // Absent for an unknown Pane.
  linkTarget(paneId: PaneId, text: string): LinkTarget | undefined;
  // The Session's window finished loading its page: it gets its window settings, the Theme, the Command Palette's
  // position and its Session view, in that order.
  windowLoaded(sessionId: SessionId): void;
  onEffect(listener: (effect: Effect) => void): void;
  onStateChange(listener: (state: CoreState) => void): void;
  // Each message is for one Session's window. Every Open Session is sent to, whether or not it has a window yet.
  onWindowMessage(listener: (sessionId: SessionId, message: CoreWindowMessage) => void): void;
}

export function createCore ({
  shellHost,
  stateStore,
  clock,
  homeDirectory,
  build,
  updateScript,
  palettePosition: savedPalettePosition,
}: CoreDependencies): Core {
  let state: CoreState = { sessions: [] }
  // Kept out of the state: terminals report it far more often than anything else changes.
  let scrollback: Record<PaneId, SavedScrollback> = {}
  // Whether the app is on screen. Not part of the snapshot: it says nothing about Sessions.
  let appShown = true
  // The Panes with Activity. Not part of the snapshot: Restore brings back none.
  let activity: Record<PaneId, PaneActivity> = {}
  // How many times a Pane has gained Activity, which orders the Activity Sidebar: a count rather than the clock's time,
  // so two gains never tie.
  let activityGains = 0
  // The Panes where Claude Code is Thinking. Not part of the snapshot: its titles say so again once they arrive.
  let thinking: ReadonlySet<PaneId> = new Set()
  // The Panes whose Shell is running: started, or kept running from before the app last quit, and neither stopped nor
  // exited. Not part of the snapshot: the ShellHost says which Shells outlived the app.
  const runningShells = new Set<PaneId>()
  // The Failed Panes: those whose Shell failed to start and hasn't been started since. Not part of the snapshot: Restore
  // starts a fresh Shell in every Pane.
  const failedPanes = new Set<PaneId>()
  // Set while the app, launching, takes what its Panes reported while it was gone.
  let takingMissedReports = false
  let settings: Settings = defaultSettings
  // The settings file's text the settings were last read from, read again when the Themes change.
  let settingsText: string | undefined
  // Whether the settings file read as it is now, so that it's written only over text the settings came from.
  let settingsReadable = true
  // Whether the theme setting names no Theme loaded, so the user hears of it once.
  let themeSettingRejected = false
  // The settings, or groups, the settings file got wrong when last read, which take their defaults.
  let rejectedSettings: string[] = []
  // Each action's shortcut, from the keyboard shortcuts file as last read.
  let keyBindings: KeyBindings = defaultKeyBindingShortcuts
  let themes: Theme[] = builtInThemes
  // What an Import checks a new Theme file against: the Themes, and the themes folder's files as last read.
  let themeImportTarget: ThemeImportTarget = {
    themeNames: builtInThemes.map((theme) => theme.name),
    fileNamesByTheme: {},
    fileNames: [],
  }
  // The Theme the windows were last told to follow.
  let appliedTheme = defaultTheme
  // The Command Palette, in the one Session's window it shows in, if any, with the Theme and menu bar icon it previews.
  let palette: CommandPalette = { entry: 0 }
  // The Session whose window the last palette view showing the palette went to; absent while it shows nowhere.
  let paletteShownIn: SessionId | undefined
  // How many palette changes are being carried out, one inside another's actions, e.g. an App Action chosen that opens a
  // picker; only the outermost builds the rows and sends the view.
  let paletteChangeDepth = 0
  // The icon the menu bar was last told to show.
  let appliedMenuBarIcon = defaultSettings.menuBarIcon
  // The Workflows the workflows folder holds, by name, as last read.
  let workflows: Workflow[] = []
  // Each Workflow's Workflow file's name, by the Workflow's name, as last read.
  let workflowFileNames: Record<string, string> = {}
  // Every file the workflows folder holds, valid or not, as last read, which a new Workflow file is checked against.
  let workflowFiles: WorkflowFile[] = []
  // The Workflows running, each in its own Tab.
  let runningWorkflows = noRunningWorkflows
  // Cancels the timer that feeds the running Workflows `timePassed` at their wake time; absent while none is set.
  let cancelRunningWorkflowsWake: (() => void) | undefined
  // What the running Workflows read: a Tab of an Open Session, and a Pane with what Rename Tab would suggest from it.
  const runningWorkflowSource: RunningWorkflowSource = {
    now: () => clock.now(),
    tab (tabId) {
      const tab = findTab(tabId)
      return tab && sessionOfTab(tabId)?.status === 'open' ? { focusedPaneId: tab.focusedPaneId } : undefined
    },
    pane (paneId) {
      const pane = findPane(paneId)
      return (
        pane && {
          runningProgram: pane.runningProgram,
          suggestedProgramTitle: programTitleSuggestedFrom(pane),
          ...(failedPanes.has(paneId) ? { failed: true as const } : {}),
        }
      )
    },
  }
  // The Workflow waiting for the user to confirm it runs in the Current Tab, in that Tab, with its values; absent
  // otherwise.
  let workflowToConfirm: { workflow: Workflow; tabId: TabId; values: Record<string, string> } | undefined
  // The Session order taken at the first of a run of consecutive cycle presses; absent outside one.
  let cycleStreak: SessionId[] | undefined
  // While Cmd is held after a press of the Session Switcher's shortcut: the Open Sessions in cycle order as they were at
  // that first press, the position of the one highlighted, whether it's drawn yet, and what stops the wait to draw it.
  // Absent otherwise.
  let sessionSwitcher:
    | { order: SessionId[]; highlighted: number; drawn: boolean; cancelDraw: () => void }
    | undefined
  // Where every Session's window shows the Command Palette.
  let palettePosition = savedPalettePosition ?? defaultPalettePosition
  const effectListeners: ((effect: Effect) => void)[] = []
  const stateListeners: ((state: CoreState) => void)[] = []
  const windowMessageListeners: ((sessionId: SessionId, message: CoreWindowMessage) => void)[] = []
  let lastId = 0

  function nextId (kind: 'session' | 'tab' | 'pane') {
    lastId += 1
    return `${kind}-${lastId}`
  }

  function emit (effect: Effect) {
    for (const listener of effectListeners) listener(effect)
  }

  function sendToWindow (sessionId: SessionId, message: CoreWindowMessage) {
    for (const listener of windowMessageListeners) listener(sessionId, message)
  }

  // Sends every Open Session's window the message `messageFor` makes for the Session.
  function sendToOpenSessions (messageFor: (session: Session) => CoreWindowMessage) {
    for (const session of state.sessions) {
      if (session.status === 'open') sendToWindow(session.id, messageFor(session))
    }
  }

  // Every Session's window shows the Command Palette at the same position.
  function movePalette (position: number) {
    palettePosition = position
    sendToOpenSessions(palettePositionMessage)
  }

  // Each message as the core's state has it now; every Session's window gets the same one but for its Session view.
  function windowSettingsMessage (): CoreWindowMessage {
    return { type: 'windowSettings', settings: windowSettingsOf(settings) }
  }

  function themeMessage (): CoreWindowMessage {
    return { type: 'theme', theme: appliedTheme }
  }

  function palettePositionMessage (): CoreWindowMessage {
    return { type: 'palettePosition', position: palettePosition }
  }

  function sessionViewMessage (session: Session): CoreWindowMessage {
    const source = {
      sessionsInCycleOrder: sessionsInCycleOrder(),
      shortLabelOf,
      titleOf,
      tabHasActivity,
      sessionShowsActivity,
      activitySidebar: activitySidebarRows(),
      overview: overviewRows(),
    }
    return { type: 'sessionView', view: sessionViewOf(session, source) }
  }

  // Absent for no name.
  function findTheme (name: string | undefined) {
    return themes.find((theme) => theme.name === name)
  }

  // The Theme the Command Palette previews, or else the one the theme setting puts in effect. A previewed Theme whose
  // file went is passed over.
  function themeInEffect () {
    return findTheme(previewedTheme(palette)) ?? themeOfSetting()
  }

  // The Theme the theme setting names, or the Default Theme when none goes by that name.
  function themeOfSetting () {
    return findTheme(settings.theme) ?? defaultTheme
  }

  // Sets the setting, or the setting in a group, in the settings file too, unless the file can't be read as it is now. The
  // settings are taken from the text written, so a value the file got wrong before is no longer marked.
  function writeSetting<Group extends keyof Settings> (
    name: keyof Settings | readonly [group: Group, name: keyof Settings[Group] & string],
    value: unknown
  ) {
    if (!settingsReadable) return emit({ type: 'settingsUnreadable' })
    settingsText = setJsoncProperty(settingsText ?? starterSettings, name, value)
    takeSettings(parseSettings(settingsText, themeNames())!)
    emit({ type: 'writeSettings', text: settingsText })
  }

  // Sets the theme setting to the Theme chosen, the Command Palette's preview having ended. A Theme whose file went since
  // it was listed leaves the setting as it was.
  function chooseTheme (name: string) {
    if (!findTheme(name)) return applyThemeInEffect()
    settings = { ...settings, theme: name }
    themeSettingRejected = false
    applyThemeInEffect()
    writeSetting('theme', name)
  }

  // Sets the menuBarIcon setting to the icon chosen, the Command Palette's preview having ended.
  function chooseMenuBarIcon (icon: MenuBarIcon) {
    settings = { ...settings, menuBarIcon: icon }
    applyMenuBarIconInEffect()
    writeSetting('menuBarIcon', icon)
  }

  // Sets the activity.sound setting to the sound chosen.
  function chooseActivitySound (sound: ActivitySound) {
    settings = { ...settings, activity: { ...settings.activity, sound } }
    writeSetting(['activity', 'sound'], sound)
  }

  // Sets the setting, as the settings list names it, to the value chosen, and puts it in effect. A setting no longer in
  // the schema is left alone.
  function chooseSetting (name: string, value: unknown) {
    if (!editableSettings.includes(name)) return
    writeSetting(propertyOf(name) as Parameters<typeof writeSetting>[0], value)
    applyChoicesInEffect()
  }

  // The values offered a setting whose value is typed: until something's typed, the value in effect and what the setting
  // takes; then the value typed, or why it can't be set. The words it takes besides, such as pane.scrollbackLines'
  // unlimited, are offered while the query starts them, in place of saying why the query can't be set.
  function typedSettingResults (setting: string, query: string): PaletteResult[] {
    const shown = shownValueOf(settings, setting)
    const words = wordsOf(setting)
      .filter((word) => word.startsWith(query.trim()))
      .map((word): PaletteResult => ({ type: 'settingValue', setting, value: word, label: word, inEffect: word === shown }))
    const typed = typedValue(setting, query, settingsFileFix)
    if (query === '') {
      const takes = 'refusal' in typed ? [{ type: 'settingNotice', label: typed.refusal } as const] : []
      return [{ type: 'settingNotice', label: shown, inEffect: true }, ...takes, ...words]
    }
    if ('refusal' in typed) return words.length > 0 ? words : [{ type: 'settingNotice', label: typed.refusal }]
    if (words.some((word) => word.type === 'settingValue' && word.value === typed.value)) return words
    return [{ type: 'settingValue', setting, value: typed.value, label: String(typed.value), inEffect: false }, ...words]
  }

  // Noting the settings the file got wrong, and whether the theme setting names no Theme loaded. Every Open Session's
  // window gets the settings it follows.
  function takeSettings (parsed: ParsedSettings) {
    settings = parsed.settings
    rejectedSettings = parsed.rejected
    themeSettingRejected = parsed.rejected.includes('theme')
    sendToOpenSessions(windowSettingsMessage)
  }

  // Takes the settings from the settings file's text, or undefined without a file, answering what it read; undefined
  // for text that isn't a JSON object, which leaves the settings as they were.
  function takeSettingsText (text: string | undefined) {
    const parsed = parseSettings(text, themeNames())
    settingsReadable = parsed !== undefined
    if (!parsed) return undefined
    settingsText = text
    takeSettings(parsed)
    return parsed
  }

  // Puts the Theme and the menu bar icon in effect, as previewed or else as the settings name them.
  function applyChoicesInEffect () {
    applyThemeInEffect()
    applyMenuBarIconInEffect()
  }

  function themeNames () {
    return themes.map((theme) => theme.name)
  }

  // Every Open Session's window follows the Theme in effect. Compared by value: reading the Theme files again makes new
  // Themes of unchanged ones.
  function applyThemeInEffect () {
    const theme = themeInEffect()
    if (JSON.stringify(theme) === JSON.stringify(appliedTheme)) return
    appliedTheme = theme
    sendToOpenSessions(themeMessage)
  }

  // The icon the Command Palette previews, or else the one the menuBarIcon setting names.
  function applyMenuBarIconInEffect () {
    const icon = previewedMenuBarIcon(palette) ?? settings.menuBarIcon
    if (icon === appliedMenuBarIcon) return
    appliedMenuBarIcon = icon
    emit({ type: 'applyMenuBarIcon', icon })
  }

  function save () {
    stateStore.save({ state, scrollback })
  }

  function setState (next: CoreState) {
    state = next
    dropSettledActivity()
    changeRunningWorkflows({ type: 'stateChanged' })
    save()
    announceState()
  }

  // Tells the state listeners, as a change of state does, without saving: Activity isn't part of the snapshot.
  function setActivity (next: Record<PaneId, PaneActivity>) {
    activity = next
    announceState()
  }

  // Tells the state listeners, and every Open Session's window gets its Session view anew.
  function announceState () {
    for (const listener of stateListeners) listener(state)
    sendToOpenSessions(sessionViewMessage)
  }

  // Marks the Pane as Thinking or not, telling the state listeners, as a change of Activity does, without saving.
  function setThinking (paneId: PaneId, isThinking: boolean) {
    if (thinking.has(paneId) === isThinking) return
    if (isThinking) thinking = new Set([...thinking, paneId])
    else forgetThinking((other) => other === paneId)
    announceState()
  }

  // The Panes `forgotten` picks are no longer Thinking, without telling anyone: the change that ends it does.
  function forgetThinking (forgotten: (paneId: PaneId) => boolean) {
    if ([...thinking].some(forgotten)) thinking = new Set([...thinking].filter((paneId) => !forgotten(paneId)))
  }

  function tabHasActivity (tab: Tab) {
    return tab.panes.some((pane) => pane.id in activity)
  }

  // A Closed Session's Activity shows only in the Activity Sidebar, so nothing marks the Session itself.
  function sessionShowsActivity (session: Session) {
    return session.status === 'open' && session.tabs.some(tabHasActivity)
  }

  // The Sessions with Activity among `sessions`, each with its Tabs with Activity and their Panes with it, each list
  // ordered by when its Panes gained Activity, latest first.
  function sessionsByActivity (sessions: Session[]) {
    const latestFirst = <Item extends { gainOrder: number }>(items: Item[]) =>
      items.toSorted((a, b) => b.gainOrder - a.gainOrder)
    const withTabs = sessions.map((session) => {
      const tabs = session.tabs.map((tab) => {
        const panes = latestFirst(
          tab.panes.filter((pane) => pane.id in activity).map((pane) => ({ pane, gainOrder: activity[pane.id].gainOrder }))
        )
        return { tab, panes: panes.map(({ pane }) => pane), gainOrder: panes[0]?.gainOrder ?? 0 }
      })
      const withActivity = latestFirst(tabs.filter(({ panes }) => panes.length > 0))
      return { session, tabs: withActivity, gainOrder: withActivity[0]?.gainOrder ?? 0 }
    })
    return latestFirst(withTabs.filter(({ tabs }) => tabs.length > 0))
  }

  // The Open Sessions with Activity under one group heading, then the Closed Sessions with Activity under another, each
  // heading left out while its group has no Session.
  function activitySidebarRows (): ActivitySidebarRow[] {
    const groups = [
      { label: 'Open Sessions', status: 'open' },
      { label: 'Closed Sessions', status: 'closed' },
    ] as const
    return groups.flatMap(({ label, status }) => {
      const rows = sessionRowsByActivity(sessionsInCycleOrder().filter((session) => session.status === status))
      return rows.length === 0 ? [] : [{ label, level: 0, group: true } as const, ...rows]
    })
  }

  // A Session with Activity is a heading, its Tabs with Activity under it only while there are two or more, and a Tab's
  // Panes with Activity under it only while there are two or more. A Tab with one such Pane stands for it, under the
  // Tab's title, as does a Session's only row.
  function sessionRowsByActivity (sessions: Session[]): ActivitySidebarRow[] {
    return sessionsByActivity(sessions).flatMap(({ session, tabs }) => {
      const tabLevel = tabs.length > 1
      return [
        { label: labelOf(session), level: 0 } as const,
        ...tabs.flatMap(({ tab, panes }): ActivitySidebarRow[] => {
          const mark = hiddenTabMark(tab)
          if (panes.length === 1) return [{ label: titleOf(tab), level: 1, paneId: panes[0].id, ...mark }]
          const paneRows = panes.map(
            (pane) => ({ label: paneTitle(pane), level: tabLevel ? 2 : 1, paneId: pane.id, ...mark }) as const
          )
          return tabLevel ? [{ label: titleOf(tab), level: 1, ...mark }, ...paneRows] : paneRows
        }),
      ]
    })
  }

  // Every Open Session's heading, in the Overview's order, each followed by its shown Tabs in Tab bar order, then its
  // Hidden Tabs in theirs.
  function overviewRows (): OverviewRow[] {
    const open = state.sessions.filter((session) => session.status === 'open')
    return open.toSorted(compareInOverviewOrder).flatMap((session): OverviewRow[] => [
      { label: labelOf(session), level: 0 },
      ...[...shownTabs(session.tabs), ...session.tabs.filter((tab) => tab.hidden)].map(
        (tab): OverviewRow => ({ label: titleOf(tab), level: 1, ...hiddenTabMark(tab), ...thinkingMark(tab) })
      ),
    ])
  }

  // A Tab's mark, as an Overview row's `thinking`, while any of its Panes is Thinking; else nothing.
  function thinkingMark (tab: Tab) {
    return tab.panes.some((pane) => thinking.has(pane.id)) ? { thinking: true as const } : {}
  }

  // Only a Pane whose Shell is running, in an Open or a Closed Session, and that isn't the Current Pane gets Activity
  // from what its Shell reports: a stopped Shell can still report on its way out.
  function canRaiseActivity (paneId: PaneId) {
    return runningShells.has(paneId) && canHoldActivity(paneId)
  }

  // A Pane in an Open or a Closed Session that isn't the Current Pane, as a Failed Pane, which has no Shell, can be.
  function canHoldActivity (paneId: PaneId) {
    return findSessionWithPane(paneId) !== undefined && paneId !== currentPaneId()
  }

  // A Pane left with no reason for Activity has none. A Pane gaining Activity plays the Activity sound.
  function updatePaneActivity (paneId: PaneId, update: (pane: PaneActivity) => PaneActivity) {
    const current = activity[paneId] ?? { notified: false, records: [], gainOrder: 0 }
    const updated = update(current)
    if (updated === current) return
    const { [paneId]: _replaced, ...others } = activity
    const hasActivity = updated.notified || updated.records.length > 0
    const gained = hasActivity && !(paneId in activity)
    if (gained) activityGains += 1
    setActivity(hasActivity ? { ...others, [paneId]: gained ? { ...updated, gainOrder: activityGains } : updated } : others)
    if (gained && ringsNow()) emit({ type: 'playActivitySound', sound: settings.activity.sound })
  }

  // Whether the activity.ring setting lets a Pane gaining Activity play the Activity sound now. Activity gained while the
  // app was gone, taken as it launches, plays none.
  function ringsNow () {
    const { ring } = settings.activity
    return !takingMissedReports && (ring === 'always' || (ring === 'whileHidden' && !appShown))
  }

  // The Current Pane's Activity clears as it becomes the Current Pane, and a Pane's goes when it closes or its Session is
  // deleted. Closing its Session keeps it. A Pane stops Thinking as it closes or its Session is deleted too.
  function dropSettledActivity () {
    const currentPane = currentPaneId()
    const panes = new Set(state.sessions.flatMap(paneIdsOf))
    const kept = Object.entries(activity).filter(([paneId]) => paneId !== currentPane && panes.has(paneId))
    if (kept.length < Object.keys(activity).length) activity = Object.fromEntries(kept)
    forgetThinking((paneId) => !panes.has(paneId))
  }

  function findSession (sessionId: SessionId) {
    return state.sessions.find((session) => session.id === sessionId)
  }

  function findTab (tabId: TabId) {
    return state.sessions.flatMap((session) => session.tabs).find((tab) => tab.id === tabId)
  }

  // Leaves the state, and its listeners, alone when `update` returns the Session unchanged.
  function updateSession (sessionId: SessionId, update: (session: Session) => Session) {
    const session = findSession(sessionId)
    if (!session) return
    const updated = update(session)
    if (updated === session) return
    setState({ ...state, sessions: state.sessions.map((candidate) => (candidate === session ? updated : candidate)) })
  }

  function updatePane (paneId: PaneId, update: (pane: Pane) => Pane) {
    setState({
      ...state,
      sessions: state.sessions.map((session) => ({
        ...session,
        tabs: session.tabs.map((tab) => ({
          ...tab,
          panes: tab.panes.map((pane) => (pane.id === paneId ? update(pane) : pane)),
        })),
      })),
    })
  }

  function focusedTab (session: Session) {
    return session.tabs.find((tab) => tab.id === session.focusedTabId)
  }

  function focusedPane (tab: Tab) {
    return tab.panes.find((pane) => pane.id === tab.focusedPaneId)!
  }

  // Like `updateSession`, leaves the state alone when `update` returns the Tab unchanged.
  function updateTab (tabId: TabId, update: (tab: Tab) => Tab) {
    const session = state.sessions.find((candidate) => candidate.tabs.some((tab) => tab.id === tabId))
    if (!session) return
    updateSession(session.id, (session) => {
      const tab = session.tabs.find((candidate) => candidate.id === tabId)!
      const updated = update(tab)
      if (updated === tab) return session
      return { ...session, tabs: session.tabs.map((candidate) => (candidate === tab ? updated : candidate)) }
    })
  }

  // The Session's focused Tab; absent for an unknown Session or one without Tabs.
  function focusedTabOf (sessionId: SessionId) {
    const session = findSession(sessionId)
    return session && focusedTab(session)
  }

  function withFocusedPane (tab: Tab, paneId: PaneId): Tab {
    return paneId === tab.focusedPaneId ? tab : { ...tab, focusedPaneId: paneId }
  }

  function hasPane (tab: Tab, paneId: PaneId) {
    return tab.panes.some((pane) => pane.id === paneId)
  }

  function findSessionWithPane (paneId: PaneId) {
    return sessionWithPane(state, paneId)
  }

  function findPane (paneId: PaneId) {
    return panesIn(state).find((pane) => pane.id === paneId)
  }

  function sessionOfTab (tabId: TabId) {
    return state.sessions.find((session) => session.tabs.some((tab) => tab.id === tabId))
  }

  // Moves through the Tab's Panes in layout order, wrapping around between the first and last.
  function focusPaneBy (tab: Tab, offset: number) {
    updateTab(tab.id, (tab) => {
      const count = tab.panes.length
      const position = tab.panes.findIndex((pane) => pane.id === tab.focusedPaneId)
      return withFocusedPane(tab, tab.panes[(position + offset + count) % count].id)
    })
  }

  // Moves to the Pane across the focused Pane's edge, if there is one.
  function focusPaneTowards (tab: Tab, direction: FocusDirection) {
    updateTab(tab.id, (tab) => {
      const neighbour = neighbourOf(tab.layout, tab.focusedPaneId, direction)
      return neighbour ? withFocusedPane(tab, neighbour) : tab
    })
  }

  // Splits the Tab's focused Pane, focusing the new Pane, which starts where the pane.startDirectory setting says.
  function splitPaneIn (tab: Tab, direction: SplitDirection) {
    const rootDirectory = sessionOfTab(tab.id)?.rootDirectory
    updateTab(tab.id, (tab) => {
      const current = focusedPane(tab)
      const pane = openPane(resolveStartDirectory(settings.pane.startDirectory, rootDirectory, current.workingDirectory))
      return {
        ...tab,
        panes: tab.panes.flatMap((candidate) => (candidate === current ? [current, pane] : [candidate])),
        layout: replacePane(tab.layout, current.id, {
          type: 'split',
          direction,
          first: { type: 'pane', paneId: current.id },
          second: { type: 'pane', paneId: pane.id },
        }),
        focusedPaneId: pane.id,
      }
    })
  }

  // Closes the Tab's focused Pane, following the same chain as its Shell exiting, asking first when it runs a program.
  function closeFocusedPaneOf (tab: Tab) {
    const program = programRunningIn(focusedPane(tab))
    if (program !== undefined) return emit({ type: 'confirmClosePane', paneId: tab.focusedPaneId, program })
    closePaneNow(tab.focusedPaneId)
  }

  // Hides the Tab, unless it's hidden already or its Session's last shown Tab. A focused Tab hidden gives the focus to
  // the shown Tab taking its place.
  function hideTabNow (tab: Tab) {
    const session = sessionOfTab(tab.id)
    if (!session) return
    updateSession(session.id, (session) => {
      const hiding = session.tabs.find((candidate) => candidate.id === tab.id)!
      if (hiding.hidden || shownTabs(session.tabs).length < 2) return session
      const tabs = withTabReplaced(session.tabs, hiding, { ...hiding, hidden: true })
      if (hiding.id !== session.focusedTabId) return { ...session, tabs }
      return { ...session, tabs, focusedTabId: shownTabTakingPlace(session, tabs).id }
    })
  }

  // The Session takes the directory of the Tab's focused Pane as its Root directory, and an Unnamed Session that
  // directory's folder name as its name.
  function setSessionRootFrom (tab: Tab) {
    const session = sessionOfTab(tab.id)
    if (!session) return
    const rootDirectory = focusedPane(tab).workingDirectory
    updateSession(session.id, (session) => {
      if (session.name !== undefined) {
        return rootDirectory === session.rootDirectory ? session : { ...session, rootDirectory }
      }
      return withName({ ...session, rootDirectory }, folderName(rootDirectory))
    })
  }

  function clearSessionRootOf (sessionId: SessionId) {
    updateSession(sessionId, (session) => {
      if (session.rootDirectory === undefined) return session
      const { rootDirectory: _cleared, ...cleared } = session
      return cleared
    })
  }

  // Gives the Session a name, freeing its label number. A name another Session holds gets the smallest free number from
  // 2, e.g. `api 2`, so names stay unique; a blank name changes nothing.
  function renameSessionTo (sessionId: SessionId, name: string) {
    const trimmed = name.trim()
    if (trimmed === '') return
    updateSession(sessionId, (session) => withName(session, trimmed))
  }

  // What Rename Session offers: the folder name of the directory of the Tab's focused Pane, made unique.
  function sessionNameSuggestionOf (tab: Tab, sessionId: SessionId) {
    return uniqueName(folderName(focusedPane(tab).workingDirectory), sessionId)
  }

  // Fixes the Tab's title until it's cleared; a blank title clears it.
  function renameTabTo (tabId: TabId, title: string) {
    const trimmed = title.trim()
    updateTab(tabId, (tab) => {
      if (trimmed === '') return clearTitle(tab)
      return trimmed === tab.title ? tab : { ...tab, title: trimmed }
    })
  }

  // Clears the screen of the Tab's focused Pane into its scrollback, in its window's terminal and in its headless
  // terminal, so a window reopened onto the Shell shows it so. Its saved scrollback stays for Restore.
  function clearScreenOf (tab: Tab) {
    const session = sessionOfTab(tab.id)
    if (!session) return
    sendToWindow(session.id, { type: 'clearScreen', paneId: tab.focusedPaneId })
    shellHost.clearScreen(tab.focusedPaneId)
  }

  // The Tabs the Tab bar shows: every Tab but the Hidden Tabs, in order.
  function shownTabs (tabs: Tab[]) {
    return tabs.filter((tab) => !tab.hidden)
  }

  // The shown Tab among the Session's new `tabs` that takes the place of its focused Tab, which closed or was hidden: the
  // one at its position among the shown Tabs, or the new last shown Tab. Absent with no shown Tab left.
  function shownTabTakingPlace (session: Session, tabs: Tab[]) {
    const shown = shownTabs(tabs)
    const position = shownTabs(session.tabs).findIndex((tab) => tab.id === session.focusedTabId)
    return shown[Math.min(position, shown.length - 1)]
  }

  function withTabReplaced (tabs: Tab[], tab: Tab, replacement: Tab) {
    return tabs.map((candidate) => (candidate === tab ? replacement : candidate))
  }

  function focusedTabPosition (session: Session) {
    return session.tabs.findIndex((tab) => tab.id === session.focusedTabId)
  }

  // The last segment of a path, or "/" for the filesystem root.
  function folderName (directory: string) {
    return directory.split('/').filter(Boolean).at(-1) ?? '/'
  }

  // Runs the shell setting's program, so a change to it reaches only the Shells started after it. A Failed Pane is one
  // no longer.
  function startShell ({ id, workingDirectory }: Pane) {
    shellHost.start(id, { workingDirectory, shell: settings.shell.program })
    runningShells.add(id)
    failedPanes.delete(id)
  }

  // A Failed Pane has no Shell to stop, but the ShellHost forgets it.
  function stopShell (paneId: PaneId) {
    shellHost.stop(paneId)
    runningShells.delete(paneId)
    failedPanes.delete(paneId)
  }

  // Whether the Pane has a Shell running, or is a Failed Pane, either of which closing it stops.
  function hasShellToStop (paneId: PaneId) {
    return runningShells.has(paneId) || failedPanes.has(paneId)
  }

  // The Pane with no running program, nor the Program Title that program set.
  function withoutProgram ({ runningProgram: _stopped, programTitle: _gone, ...pane }: Pane): Pane {
    return pane
  }

  // A new Pane whose Shell starts in `workingDirectory`.
  function openPane (workingDirectory: string): Pane {
    const pane = { id: nextId('pane'), workingDirectory }
    startShell(pane)
    return pane
  }

  // The Session's Panes whose Shell isn't running with a fresh Shell each, in their working directories. Nothing that
  // ran before in them runs again; a Shell still running is left as it is.
  function restartShells (session: Session): Session {
    return {
      ...session,
      tabs: session.tabs.map((tab) => {
        const panes = tab.panes.map((pane) => {
          if (runningShells.has(pane.id)) return pane
          const fresh = withoutProgram(pane)
          startShell(fresh)
          return fresh
        })
        const restarted = panes.some((pane, index) => pane !== tab.panes[index])
        return restarted ? withoutUpdateMark({ ...tab, panes }) : { ...tab, panes }
      }),
    }
  }

  // A Tab given a fresh Shell is no longer the update Tab, as nothing installs in it any more: the install script ran
  // in the Shell that ended.
  function withoutUpdateMark ({ update: _ended, ...tab }: Tab): Tab {
    return tab
  }

  // Brings back the saved Sessions, starting Shells for the Open ones' Panes whose Shells didn't run on since the app
  // quit, once what the Shells from before reported meanwhile is taken, so a fresh Shell starts where the one before it
  // last was. New ids continue after the saved ones. A Pane's scrollback saved while the app was gone replaces an older
  // one the app saved.
  function restore (saved: Snapshot) {
    lastId = Math.max(lastId, ...idsIn(saved.state).map((id) => Number(id.split('-').at(-1))))
    scrollback = { ...saved.scrollback }
    for (const [paneId, savedMeanwhile] of Object.entries(shellHost.savedScrollback())) {
      if (savedMeanwhile.savedAt <= (scrollback[paneId]?.savedAt ?? -Infinity)) continue
      scrollback[paneId] = { ...savedMeanwhile, text: capScrollback(savedMeanwhile.text, settings.pane.scrollbackLines) }
    }
    setState(saved.state)
    const savedPanes = new Set(panesIn(saved.state).map((pane) => pane.id))
    const fromBefore = shellHost.shellsFromBefore().filter(({ paneId }) => savedPanes.has(paneId))
    for (const { paneId } of fromBefore) runningShells.add(paneId)
    takeMissedReports(fromBefore)
    for (const { paneId, exited } of fromBefore) if (exited) runningShells.delete(paneId)
    setState({
      ...state,
      sessions: state.sessions.map((session) => (session.status === 'open' ? restartShells(session) : session)),
    })
  }

  // In order, Activity raised with no sound.
  function takeMissedReports (fromBefore: ShellFromBefore[]) {
    takingMissedReports = true
    for (const { missed } of fromBefore) missed.forEach(shellEventReceived)
    takingMissedReports = false
  }

  // Shells still running from before the app quit that no saved Pane has are ended, having nowhere to show.
  function endShellsWithNoPane () {
    for (const { paneId, exited } of shellHost.shellsFromBefore()) {
      if (!exited && !runningShells.has(paneId)) shellHost.stop(paneId)
    }
  }

  // Whatever held the Shells is gone, and every Shell with it. Every Pane stays: the Open Sessions' get fresh Shells,
  // and the Closed Sessions' get theirs when they're opened again.
  function shellsLost () {
    runningShells.clear()
    forgetThinking(() => true)
    setState({
      ...state,
      sessions: state.sessions.map((session) => (session.status === 'open' ? restartShells(session) : session)),
    })
  }

  // The directory a new Tab or Pane starts in, given its Session's Root directory and the working directory of the Pane
  // it opens from.
  function resolveStartDirectory (setting: StartDirectory, rootDirectory: string | undefined, currentDirectory: string) {
    if (setting === 'home') return homeDirectory
    if (setting === 'root') return rootDirectory ?? currentDirectory
    return currentDirectory
  }

  function openTab (workingDirectory: string): Tab {
    const pane = openPane(workingDirectory)
    return { id: nextId('tab'), panes: [pane], layout: { type: 'pane', paneId: pane.id }, focusedPaneId: pane.id }
  }

  // Moves through the shown Tabs, passing over the Hidden Tabs and wrapping around between the first and last.
  function focusTabBy (sessionId: SessionId, offset: number) {
    updateSession(sessionId, (session) => {
      const shown = shownTabs(session.tabs)
      const count = shown.length
      if (count === 0) return session
      const position = shown.findIndex((tab) => tab.id === session.focusedTabId)
      return { ...session, focusedTabId: shown[(position + offset + count) % count].id }
    })
  }

  // Focuses the shown Tab at a zero-based position among the shown Tabs, if there is one.
  function focusTabAt (sessionId: SessionId, position: number) {
    updateSession(sessionId, (session) => {
      const tab = shownTabs(session.tabs)[position]
      return tab && tab.id !== session.focusedTabId ? { ...session, focusedTabId: tab.id } : session
    })
  }

  // Opens a Tab after the others and focuses it, in the directory the tab.startDirectory setting picks.
  function openNewTab (sessionId: SessionId) {
    const session = findSession(sessionId)
    const current = session && focusedTab(session)
    if (!current) return
    const tab = openTab(
      resolveStartDirectory(settings.tab.startDirectory, session.rootDirectory, focusedPane(current).workingDirectory)
    )
    updateSession(sessionId, (session) => ({ ...session, tabs: [...session.tabs, tab], focusedTabId: tab.id }))
  }

  // Makes an Open Session a Closed Session at once, stopping its Shells and keeping its Tabs and Panes for Restore.
  function closeSessionNow (sessionId: SessionId) {
    const session = findSession(sessionId)
    if (session?.status !== 'open') return
    if (deletesOnClose(session)) return deleteSession(session)
    updateSession(sessionId, (session) => ({ ...session, status: 'closed' }))
    closeWindow(sessionId)
  }

  // Deleting always asks for confirmation first, naming the programs the Session runs.
  function requestDelete (sessionId: SessionId) {
    const session = findSession(sessionId)
    if (!session) return
    const programs = programsOf(session)
    emit({ type: 'confirmDelete', sessionId, ...(programs.length > 0 ? { programs } : {}) })
  }

  // The Pane's sibling fills its space; closing the last Pane closes its Tab, and closing the last Tab closes the Session.
  // When the focused Pane closes, the Pane nearest to it in that sibling is focused. When the focused Tab closes, the
  // shown Tab that takes its place is focused, or the new last shown Tab; with only Hidden Tabs left, the one that takes
  // its place is shown again and focused.
  function removePaneFromSession (paneId: PaneId) {
    const session = findSessionWithPane(paneId)
    if (!session) return
    const { [paneId]: _dropped, ...kept } = scrollback
    scrollback = kept
    const tabs = session.tabs.flatMap((tab): Tab[] => {
      if (!hasPane(tab, paneId)) return [tab]
      const layout = removePane(tab.layout, paneId)
      if (!layout) return []
      const focusedPaneId = tab.focusedPaneId === paneId ? successorOf(tab.layout, paneId)! : tab.focusedPaneId
      return [{ ...tab, panes: tab.panes.filter((pane) => pane.id !== paneId), layout, focusedPaneId }]
    })
    // Without its last Pane the Session holds no Shell left to stop.
    if (tabs.length === 0 && deletesOnClose(session)) return deleteSession({ ...session, tabs })
    updateSession(session.id, (session) => {
      if (tabs.length === 0) return { ...session, status: 'closed', tabs, focusedTabId: undefined }
      if (tabs.some((tab) => tab.id === session.focusedTabId)) return { ...session, tabs }
      const next = shownTabTakingPlace(session, tabs)
      if (next) return { ...session, tabs, focusedTabId: next.id }
      const hidden = tabs[Math.min(focusedTabPosition(session), tabs.length - 1)]
      return { ...withTabShown({ ...session, tabs }, hidden.id), focusedTabId: hidden.id }
    })
    if (tabs.length > 0) return
    closeWindow(session.id)
  }

  // When the Session's window was the one on screen, another Open Session takes its place.
  function closeWindow (sessionId: SessionId) {
    emit({ type: 'closeWindow', sessionId })
    if (sessionId === state.currentSessionId) replaceCurrentSession()
  }

  function paneIdsOf (session: Session) {
    return session.tabs.flatMap((tab) => tab.panes.map((pane) => pane.id))
  }

  // The program the Pane's Shell runs, if its Shell is still running. A Shell idle at its prompt runs none.
  function programRunningIn (pane: Pane) {
    return runningShells.has(pane.id) ? pane.runningProgram : undefined
  }

  // The programs running in the Session's Panes, Hidden Tabs' included, each once in the order of the Panes it first runs
  // in.
  function programsOf (session: Session): RunningProgram[] {
    const counts = new Map<string, number>()
    for (const pane of session.tabs.flatMap((tab) => tab.panes)) {
      const program = programRunningIn(pane)
      if (program !== undefined) counts.set(program, (counts.get(program) ?? 0) + 1)
    }
    return [...counts].map(([program, count]) => ({ program, count }))
  }

  // Removes the Pane from its Tab and stops its Shell, following the same chain as the Shell exiting.
  function closePaneNow (paneId: PaneId) {
    removePaneFromSession(paneId)
    stopShell(paneId)
  }

  // Whether closing the Session deletes it rather than making it a Closed Session, as the setting says for Sessions with
  // neither a name nor a Root directory.
  function deletesOnClose (session: Session) {
    return (
      settings.session.withoutNameOrRootOnClose === 'delete' && session.name === undefined && session.rootDirectory === undefined
    )
  }

  // Drops the Sessions from the state with their scrollback, answering whether the Current Session was among them. The
  // Current Session goes with them, so no state names a Session that no longer exists.
  function removeSessions (removed: Session[]) {
    const sessionIds = removed.map((session) => session.id)
    const paneIds = removed.flatMap(paneIdsOf)
    scrollback = Object.fromEntries(Object.entries(scrollback).filter(([paneId]) => !paneIds.includes(paneId)))
    const wasCurrent = state.currentSessionId !== undefined && sessionIds.includes(state.currentSessionId)
    setState({
      sessions: state.sessions.filter((session) => !sessionIds.includes(session.id)),
      currentSessionId: wasCurrent ? undefined : state.currentSessionId,
    })
    return wasCurrent
  }

  // Removes the Session, Open or Closed, for good, with its scrollback, stopping its Shells.
  function deleteSession (session: Session) {
    const wasCurrent = removeSessions([session])
    for (const paneId of paneIdsOf(session)) {
      if (hasShellToStop(paneId)) stopShell(paneId)
    }
    if (session.status !== 'open') return
    emit({ type: 'closeWindow', sessionId: session.id })
    if (wasCurrent) replaceCurrentSession()
  }

  // Quitting closes every Open Session, so the ones closing deletes go, along with the Closed ones it would have deleted,
  // e.g. those closed before the setting said so.
  function sessionsDeletedOnQuit () {
    return state.sessions.filter(deletesOnClose)
  }

  // After the Current Session closes, the most recently used Open Session takes its place; with none left, the app
  // hides.
  function replaceCurrentSession () {
    const next = mostRecentlyUsedOpenSession()
    if (next) return makeCurrent(next.id)
    setState({ ...state, currentSessionId: undefined })
    if (!appShown) return
    appShown = false
    emit({ type: 'hideApp' })
  }

  // The Open Session used last; absent with no Open Session.
  function mostRecentlyUsedOpenSession () {
    const open = state.sessions.filter((session) => session.status === 'open')
    return open.toSorted((a, b) => b.lastUsedAt - a.lastUsedAt)[0]
  }

  // Their windows go with the app, and their Shells end; a Current Session among them passes on to the most recently
  // used Open Session left without being shown.
  function deleteSessionsOnQuit () {
    const deleted = sessionsDeletedOnQuit()
    const wasCurrent = removeSessions(deleted)
    for (const paneId of deleted.flatMap(paneIdsOf)) {
      if (hasShellToStop(paneId)) stopShell(paneId)
    }
    if (wasCurrent) setState({ ...state, currentSessionId: mostRecentlyUsedOpenSession()?.id })
  }

  // Asks whether to quit, or to restart, when there's something to tell first, naming each Session by its label in
  // cycle order with the programs quitting ends in it: the Sessions quitting deletes, and the Sessions running programs
  // whose Shells quitting ends besides, only the Closed ones on a plain quit, since the Open ones are on screen. A
  // restart, which anything can ask for, is always confirmed.
  function confirmQuit ({ restart, andEndShells }: { restart?: true; andEndShells?: true }) {
    const endShells = andEndShells || settings.shell.onQuit === 'end'
    const deleted = sessionsDeletedOnQuit()
    const running = labelledWithPrograms(
      state.sessions.filter(
        (session) => !deleted.includes(session) && (andEndShells || session.status === 'closed')
      )
    ).filter((session) => session.programs.length > 0)
    const lists = {
      ...(deleted.length > 0 ? { deleted: labelledWithPrograms(deleted) } : {}),
      ...(endShells && running.length > 0 ? { [andEndShells ? 'running' : 'runningClosed']: running } : {}),
    }
    const options = endShells ? { endShells: true as const } : {}
    if (!restart && Object.keys(lists).length === 0) return emit({ type: 'saveForQuit', ...options })
    if (state.currentSessionId !== undefined) showAppIfHidden()
    emit({ type: 'confirmQuit', ...(restart ? { restart } : {}), ...options, ...lists })
  }

  // The Sessions as the quit confirmation names them: each by its label with the programs running in it, in cycle order.
  function labelledWithPrograms (sessions: Session[]): QuitSession[] {
    return sessions.toSorted(compareInCycleOrder).map((session) => ({ label: labelOf(session), programs: programsOf(session) }))
  }

  // Shows the app as the Hotkey does, opening a new Session with no Open Session, then says the text in a dialog over
  // the Current Session's window, which stays until the user dismisses it.
  function showNoticeOverCurrentSession (text: string) {
    if (state.currentSessionId === undefined) addSession()
    showAppIfHidden()
    sendToWindow(state.currentSessionId!, { type: 'showNotice', text })
  }

  // Opens the update Tab as New Tab opens one, or with no Open Session, opens a new Session as the Hotkey does, whose
  // only Tab it is. Then types the install script into it as a Workflow in a new Tab types its first Step, once the Shell
  // is idle at its prompt, so typing that comes before is never lost. The script is given the running Build, and the
  // Shell exits once it succeeds, closing the Tab; a failure leaves the Tab open with its output.
  function installUpdate () {
    if (state.currentSessionId === undefined) addSession()
    else openNewTab(state.currentSessionId)
    showAppIfHidden()
    const sessionId = state.currentSessionId!
    const tab = focusedTabOf(sessionId)!
    updateTab(tab.id, (tab) => ({ ...tab, update: true }))
    const command = [updateScript, build.version, build.commit].map((word) => `'${word}'`).join(' ')
    const workflow: Workflow = { name: installUpdateWorkflowName, steps: [{ type: `/bin/bash ${command} && exit` }] }
    changeRunningWorkflows({ type: 'start', workflow, values: {}, tabId: tab.id, inNewTab: true })
  }

  // Asks for the check, naming every Session running programs, as Quit and End Shells does, since an Update with another
  // Blind Spot protocol version ends every Shell. A dev run, made from no commit on GitHub, checks nothing. While the
  // update Tab is open, nothing is checked: it becomes the Current Tab, its Session reopened first when closed, and a
  // dialog says an Update is already being installed.
  function checkForUpdates () {
    if (build.dev) return
    const session = state.sessions.find((candidate) => candidate.tabs.some((tab) => tab.update))
    if (session) {
      if (session.status === 'closed') reopenSession(session.id)
      jumpToTab(session.tabs.find((tab) => tab.update)!.id)
      return showNoticeOverCurrentSession(alreadyInstallingNotice)
    }
    const running = labelledWithPrograms(state.sessions).filter((session) => session.programs.length > 0)
    emit({ type: 'checkForUpdates', ...(running.length > 0 ? { running } : {}) })
  }

  // The smallest label number no Unnamed Session holds, starting at 1.
  function freeLabelNumber () {
    const taken = new Set(state.sessions.map((session) => session.labelNumber))
    let number = 1
    while (taken.has(number)) number += 1
    return number
  }

  // The name, or when another Session holds it, the name with the smallest free number from 2, e.g. `api 2`.
  function uniqueName (name: string, sessionId: SessionId) {
    const taken = new Set(state.sessions.filter((session) => session.id !== sessionId).map((session) => session.name))
    if (!taken.has(name)) return name
    let number = 2
    while (taken.has(`${name} ${number}`)) number += 1
    return `${name} ${number}`
  }

  // The Session given the name, kept unique, freeing its label number.
  function withName ({ labelNumber: _freed, ...session }: Session, name: string): Session {
    return { ...session, name: uniqueName(name, session.id) }
  }

  function openSession (): Session {
    const now = clock.now()
    const tab = openTab(homeDirectory)
    return {
      id: nextId('session'),
      labelNumber: freeLabelNumber(),
      status: 'open',
      createdAt: now,
      lastUsedAt: now,
      tabs: [tab],
      focusedTabId: tab.id,
    }
  }

  // Named Sessions before Unnamed Sessions, each group in the cycle order setting's order. Alphabetically, Unnamed
  // Sessions go by label number.
  function compareInCycleOrder (a: Session, b: Session) {
    if ((a.name === undefined) !== (b.name === undefined)) return a.name === undefined ? 1 : -1
    if (settings.session.cycleOrder === 'recent') return b.lastUsedAt - a.lastUsedAt
    if (settings.session.cycleOrder === 'created') return a.createdAt - b.createdAt
    if (a.name !== undefined) return a.name.localeCompare(b.name!, undefined, { numeric: true })
    return a.labelNumber! - b.labelNumber!
  }

  // Every Session, Open or Closed, in the order cycling follows: Unnamed Sessions after the named ones.
  function sessionsInCycleOrder () {
    return state.sessions.toSorted(compareInCycleOrder)
  }

  // Wraps a command so that it ends any run of cycle presses.
  function command<Args extends unknown[], Result> (run: (...args: Args) => Result) {
    return (...args: Args) => {
      cycleStreak = undefined
      return run(...args)
    }
  }

  // Makes the Session the Current Session, marking it as the most recently used, and swaps it in while the app is shown.
  function makeCurrent (sessionId: SessionId) {
    const now = clock.now()
    setState({
      ...state,
      currentSessionId: sessionId,
      sessions: state.sessions.map((session) => (session.id === sessionId ? { ...session, lastUsedAt: now } : session)),
    })
    if (appShown) emit({ type: 'showSession', sessionId })
  }

  // Moves the Current Session through the Open Sessions in cycle order, wrapping around. Consecutive presses keep the
  // order from the first one, so that marking each Session as used on the way doesn't re-sort the `recent` order under
  // them. Each Session swapped in shows the Session Banner in the banner cycle mode.
  function focusSessionBy (offset: number) {
    const order = cycleStreak ?? sessionsInCycleOrder().map((session) => session.id)
    const open = order.filter((sessionId) => findSession(sessionId)?.status === 'open')
    if (open.length < 2) return
    const position = open.indexOf(state.currentSessionId!)
    const sessionId = open[(position + offset + open.length) % open.length]
    makeCurrent(sessionId)
    if (appShown && settings.session.cycleMode === 'banner') {
      emit({ type: 'showSessionBanner', sessionId, label: shortLabelOf(findSession(sessionId)!) })
    }
    cycleStreak = order
  }

  // The first press closes the Command Palette, takes the Open Sessions in cycle order and highlights the one after the
  // Current Session, or before it for a negative step; each later press moves the highlight, wrapping around.
  function stepSessionSwitcher (step: number) {
    pruneSessionSwitcher()
    if (!sessionSwitcher) {
      const order = openSessionsInCycleOrder().map((session) => session.id)
      if (order.length < 2) return
      const cancelDraw = clock.after(sessionSwitcherDelayMilliseconds, () => {
        if (!sessionSwitcher) return
        sessionSwitcher = { ...sessionSwitcher, drawn: true }
        drawSessionSwitcher()
      })
      sessionSwitcher = { order, highlighted: order.indexOf(state.currentSessionId!), drawn: false, cancelDraw }
      changePalette({ type: 'close' })
    }
    const { order, highlighted } = sessionSwitcher
    sessionSwitcher = { ...sessionSwitcher, highlighted: (highlighted + step + order.length) % order.length }
    if (sessionSwitcher.drawn) drawSessionSwitcher()
  }

  // Drops the Sessions that stopped being open since the first press, keeping the highlighted Session highlighted, or
  // else the highlight's position, and closes the Session Switcher with fewer than two left.
  function pruneSessionSwitcher () {
    if (!sessionSwitcher) return
    const { order, highlighted } = sessionSwitcher
    const stillOpen = order.filter((sessionId) => findSession(sessionId)?.status === 'open')
    if (stillOpen.length === order.length) return
    if (stillOpen.length < 2) return closeSessionSwitcher()
    const kept = stillOpen.indexOf(order[highlighted])
    sessionSwitcher = {
      ...sessionSwitcher,
      order: stillOpen,
      highlighted: kept >= 0 ? kept : Math.min(highlighted, stillOpen.length - 1),
    }
  }

  function drawSessionSwitcher () {
    pruneSessionSwitcher()
    if (!sessionSwitcher) return
    const rows = sessionSwitcher.order.map((sessionId, index): SessionSwitcherRow => {
      const session = findSession(sessionId)!
      return {
        label: labelOf(session),
        activity: sessionShowsActivity(session),
        current: sessionId === state.currentSessionId,
        ...(index < 9 ? { number: index + 1 } : {}),
      }
    })
    const view = { rows, highlighted: sessionSwitcher.highlighted }
    sendToWindow(state.currentSessionId!, { type: 'showSessionSwitcher', view })
  }

  // While the Session Switcher is open, it takes every key: a digit switches at once to the Session on that row, if
  // there is one, Escape closes it without switching and Enter switches. Any other key pressed without Cmd means Cmd was
  // let go without the window seeing it.
  function sessionSwitcherKeyPressed (keyPress: KeyPress) {
    pruneSessionSwitcher()
    if (!sessionSwitcher) return
    const digit = /^Digit([1-9])$/.exec(keyPress.code)
    if (digit) {
      const row = Number(digit[1]) - 1
      if (row >= sessionSwitcher.order.length) return
      sessionSwitcher = { ...sessionSwitcher, highlighted: row }
      return commitSessionSwitcher()
    }
    if (keyPress.key === 'Escape') return closeSessionSwitcher()
    if (keyPress.key === 'Enter' || !keyPress.meta) return commitSessionSwitcher()
  }

  // Closes the Session Switcher, then makes the highlighted Session the Current Session.
  function commitSessionSwitcher () {
    pruneSessionSwitcher()
    if (!sessionSwitcher) return
    const sessionId = sessionSwitcher.order[sessionSwitcher.highlighted]
    closeSessionSwitcher()
    makeCurrent(sessionId)
  }

  function closeSessionSwitcher () {
    if (!sessionSwitcher) return
    const { drawn, cancelDraw } = sessionSwitcher
    cancelDraw()
    sessionSwitcher = undefined
    if (drawn) sendToWindow(state.currentSessionId!, { type: 'hideSessionSwitcher' })
  }

  // Opens a new Session as the Current Session.
  function addSession () {
    const session = openSession()
    setState({ sessions: [...state.sessions, session], currentSessionId: session.id })
  }

  // The directory with the home directory shown as `~`.
  function displayDirectory (directory: string) {
    if (directory === homeDirectory) return '~'
    return directory.startsWith(`${homeDirectory}/`) ? `~${directory.slice(homeDirectory.length)}` : directory
  }

  // The Session's name, or an Unnamed Session's numbered placeholder label, e.g. `Session 1`.
  function shortLabelOf (session: Session) {
    return session.name ?? `Session ${session.labelNumber}`
  }

  function labelOf (session: Session) {
    if (session.name !== undefined) return session.name
    const tab = focusedTab(session)
    const directory = tab ? focusedPane(tab).workingDirectory : homeDirectory
    return `${shortLabelOf(session)} (${displayDirectory(directory)})`
  }

  // The Pane's running program, or its working directory's folder name while the Shell is idle.
  function paneTitle (pane: Pane) {
    return pane.runningProgram ?? folderName(pane.workingDirectory)
  }

  // The title the Tab was renamed to, or else its focused Pane's title.
  function titleOf (tab: Tab) {
    return tab.title ?? paneTitle(focusedPane(tab))
  }

  // What Rename Tab offers: the focused Pane's Program Title when the tab.renameSuggestion setting takes it from the
  // running program, or else the Tab's title.
  function renameSuggestionOf (tab: Tab) {
    return programTitleSuggestedFrom(focusedPane(tab)) ?? titleOf(tab)
  }

  // The Pane's Program Title, when the tab.renameSuggestion setting has Rename Tab offer its running program's.
  function programTitleSuggestedFrom (pane: Pane) {
    const takesProgramTitle = settings.tab.renameSuggestion === 'all' || pane.runningProgram === claudeCodeProgram
    return takesProgramTitle ? pane.programTitle : undefined
  }

  function clearTitle (tab: Tab): Tab {
    if (tab.title === undefined) return tab
    const { title: _cleared, ...cleared } = tab
    return cleared
  }

  function sessionResults (): PaletteResult[] {
    return sessionsInCycleOrder().map(sessionResult)
  }

  function sessionResult (session: Session): PaletteResult {
    return {
      type: 'session',
      sessionId: session.id,
      label: labelOf(session),
      closed: session.status === 'closed',
      current: session.id === state.currentSessionId,
      activity: sessionShowsActivity(session),
      ...markerOf('session'),
    }
  }

  // Marked as the commandPalette.kindMarkers setting says, unless listed on their own, as Run Workflow and Edit Workflow
  // list them. Those Edit Workflow lists open their files for editing.
  function workflowResults ({ marked = true, edit }: { marked?: boolean; edit?: true } = {}): PaletteResult[] {
    return workflows.map((workflow) => ({
      type: 'workflow',
      name: workflow.name,
      label: workflow.name,
      ...(marked ? markerOf('workflow') : {}),
      ...(edit ? { edit } : {}),
    }))
  }

  // The kind's marker, as a result's `marker`, while the commandPalette.kindMarkers setting shows them and the
  // commandPalette.nesting setting isn't hidden, searches included; else nothing.
  function markerOf (type: keyof typeof kindMarkers) {
    const shown = settings.commandPalette.kindMarkers && settings.commandPalette.nesting !== 'hidden'
    return shown ? { marker: kindMarkers[type] } : {}
  }

  function openSessionsInCycleOrder () {
    return sessionsInCycleOrder().filter((session) => session.status === 'open')
  }

  // The Tabs a search scope covers, each with its Session, Session by Session in cycle order: every Open Session's, the
  // Current Session's, or the Current Tab alone.
  function tabsInScope (scope: TabSearchScope | PaneSearchScope) {
    return openSessionsInCycleOrder().flatMap((session) => {
      if (scope !== 'all' && session.id !== state.currentSessionId) return []
      const current = focusedTab(session)
      const tabs = scope === 'currentTab' ? (current ? [current] : []) : session.tabs
      return tabs.map((tab) => ({ session, tab }))
    })
  }

  // The Tabs the Command Palette's `tt ` and `hh ` list from, as the commandPalette.tabSearchScope setting scopes them.
  function tabsInTabSearchScope () {
    return tabsInScope(settings.commandPalette.tabSearchScope)
  }

  // Whether the Tab is the Current Tab: the focused Tab of the Current Session.
  function isCurrentTab (session: Session, tab: Tab) {
    return session.id === state.currentSessionId && tab.id === session.focusedTabId
  }

  // Whether the Pane is the Current Pane: the focused Pane of the Current Tab.
  function isCurrentPane (session: Session, tab: Tab, pane: Pane) {
    return isCurrentTab(session, tab) && pane.id === tab.focusedPaneId
  }

  // The Current Pane's id, whether or not the app is on screen; absent without a Current Session.
  function currentPaneId () {
    const tab = state.currentSessionId === undefined ? undefined : focusedTabOf(state.currentSessionId)
    return tab?.focusedPaneId
  }

  function tabResults (tabs = tabsInScope('all')): PaletteResult[] {
    return tabs.map(({ session, tab }) => ({
      type: 'tab' as const,
      tabId: tab.id,
      label: titleOf(tab),
      sessionLabel: labelOf(session),
      current: isCurrentTab(session, tab),
      activity: tabHasActivity(tab),
      ...hiddenTabMark(tab),
      ...markerOf('tab'),
    }))
  }

  // A Hidden Tab's mark, as a result's or row's `hiddenTab`, for the Tab and each of its Panes; else nothing.
  function hiddenTabMark (tab: Tab) {
    return tab.hidden ? { hiddenTab: true as const } : {}
  }

  function paneResults (tabs = tabsInScope('all')): PaletteResult[] {
    return tabs.flatMap(({ session, tab }) =>
      tab.panes.map((pane) => ({
        type: 'pane' as const,
        paneId: pane.id,
        label: paneTitle(pane),
        workingDirectory: displayDirectory(pane.workingDirectory),
        sessionLabel: labelOf(session),
        current: isCurrentPane(session, tab, pane),
        activity: pane.id in activity,
        ...hiddenTabMark(tab),
        ...markerOf('pane'),
      }))
    )
  }

  // The Sessions that match the search, best first, the Open ones before the Closed ones unless the
  // commandPalette.sessionSearchOrder setting keeps them together.
  function searchSessions (search: string) {
    const found = searchResults(sessionResults(), search)
    if (settings.commandPalette.sessionSearchOrder === 'cycle') return found
    const isClosed = (result: PaletteResult) => result.type === 'session' && result.closed
    return [...found.filter((result) => !isClosed(result)), ...found.filter(isClosed)]
  }

  // What each prefix narrows the Command Palette to: the results that match the rest of the query, in the order they're
  // offered.
  const paletteScopes: Record<string, (search: string) => PaletteResult[]> = {
    'ss ': searchSessions,
    'tt ': (search) => searchResults(tabResults(tabsInTabSearchScope()), search),
    'hh ': (search) => searchResults(tabResults(tabsInTabSearchScope().filter(({ tab }) => tab.hidden)), search),
    'pp ': (search) => searchResults(paneResults(tabsInScope(settings.commandPalette.paneSearchScope)), search),
    'wf ': (search) => searchResults(workflowResults(), search),
  }

  // Every Session, each Open Session followed by its Tabs and each Tab by its Panes, then every App Action the
  // Command Palette offers, each at its level.
  function nestedResults (): PaletteResult[] {
    return [
      ...sessionsInCycleOrder().flatMap((session) => [
        ...atLevel([sessionResult(session)], 0),
        ...(session.status === 'open' ? nestedUnder(session) : []),
      ]),
      ...atLevel(actionResults(), 0),
    ]
  }

  // An Open Session's Tabs at level 1, each followed by its Panes at level 2. A Session's only Tab is left out, its Panes
  // taking its place at level 1, and a Tab's only Pane is left out.
  function nestedUnder (session: Session): PaletteResult[] {
    const panesAt = (tab: Tab, level: PaletteLevel) =>
      tab.panes.length > 1 ? atLevel(paneResults([{ session, tab }]), level) : []
    if (session.tabs.length === 1) return panesAt(session.tabs[0], 1)
    return session.tabs.flatMap((tab) => [...atLevel(tabResults([{ session, tab }]), 1), ...panesAt(tab, 2)])
  }

  function atLevel (results: PaletteResult[], level: PaletteLevel): PaletteResult[] {
    return results.map((result) => ({ ...result, level }))
  }

  // The results that match the search, in the order they're offered.
  function searchPalette (search: string) {
    if (search === '' && settings.commandPalette.nesting === 'nested') return nestedResults()
    if (search === '' && settings.commandPalette.nesting === 'hidden') return [...sessionResults(), ...actionResults()]
    const prefix = Object.keys(paletteScopes).find((candidate) => search.startsWith(candidate))
    if (prefix) return paletteScopes[prefix](search.slice(prefix.length))
    return searchResults(
      [...sessionResults(), ...tabResults(), ...paneResults(), ...workflowResults(), ...actionResults()],
      search
    )
  }

  // Opens the Closed Session again as the Current Session, restoring it as Restore does. One closed through its last Tab
  // gets a fresh Tab at the home directory when the tab.startDirectory setting is home, and otherwise at its Root
  // directory, or the home directory without one.
  function reopenSession (sessionId: SessionId) {
    updateSession(sessionId, (session) => {
      if (session.tabs.length > 0) return { ...restartShells(session), status: 'open' }
      // With no Pane to open from, a Tab that would start in its working directory starts at the Root directory or home.
      const { rootDirectory } = session
      const tab = openTab(resolveStartDirectory(settings.tab.startDirectory, rootDirectory, rootDirectory ?? homeDirectory))
      return { ...session, status: 'open', tabs: [tab], focusedTabId: tab.id }
    })
    makeCurrent(sessionId)
  }

  // Makes the Session the Current Session, reopening it first when it's closed.
  function jumpToSession (sessionId: SessionId) {
    const session = findSession(sessionId)
    if (session?.status === 'closed') reopenSession(sessionId)
    else if (session) makeCurrent(sessionId)
  }

  // Fades the app in with the Current Session visible; while shown, making it current has already swapped it in.
  function showAppIfHidden () {
    if (appShown) return
    appShown = true
    emit({ type: 'showApp', sessionId: state.currentSessionId! })
  }

  // Makes the Tab's Session, when open, the Current Session with the Tab focused, showing it again if it's a Hidden Tab.
  function jumpToTab (tabId: TabId) {
    const session = state.sessions.find((candidate) => candidate.tabs.some((tab) => tab.id === tabId))
    if (session?.status !== 'open') return
    updateSession(session.id, (session) => {
      const updated = withTabShown(session, tabId)
      return updated.focusedTabId === tabId ? updated : { ...updated, focusedTabId: tabId }
    })
    makeCurrent(session.id)
  }

  // A Hidden Tab shown again goes where the hiddenTab.returnPosition setting says: after the other Tabs, as a new Tab
  // does, or back at its place.
  function withTabShown (session: Session, tabId: TabId): Session {
    const tab = session.tabs.find((candidate) => candidate.id === tabId)
    if (!tab?.hidden) return session
    const { hidden: _hidden, ...shownTab } = tab
    if (settings.hiddenTab.returnPosition === 'original') {
      return { ...session, tabs: withTabReplaced(session.tabs, tab, shownTab) }
    }
    return { ...session, tabs: [...session.tabs.filter((candidate) => candidate !== tab), shownTab] }
  }

  // Makes the Pane's Session, when open, the Current Session with the Pane and its Tab focused.
  function jumpToPane (paneId: PaneId) {
    const session = findSessionWithPane(paneId)
    if (session?.status !== 'open') return
    focusPaneInSession(session, paneId)
  }

  // As jumpToPane, reopening the Pane's Session first when it's closed.
  function jumpToPaneReopening (paneId: PaneId) {
    const closed = findSessionWithPane(paneId)
    if (closed?.status === 'closed') reopenSession(closed.id)
    jumpToPane(paneId)
  }

  function focusPaneInSession (session: Session, paneId: PaneId) {
    const tab = session.tabs.find((candidate) => hasPane(candidate, paneId))!
    updateSession(session.id, (session) => ({
      ...session,
      tabs: withTabReplaced(session.tabs, tab, withFocusedPane(tab, paneId)),
    }))
    jumpToTab(tab.id)
  }

  // A result's label and, for a Tab or Pane, what places it: the Pane's working directory and the Session's label.
  function searchedText (result: PaletteResult) {
    if (result.type === 'tab') return `${result.label} ${result.sessionLabel}`
    if (result.type === 'pane') return `${result.label} ${result.workingDirectory} ${result.sessionLabel}`
    return result.label
  }

  // The results that match the search, best first, keeping their order on ties.
  function searchResults (results: PaletteResult[], search: string) {
    return results
      .map((result) => ({ result, score: fuzzyScore(search, searchedText(result)) }))
      .filter((scored) => scored.score !== undefined)
      .toSorted((a, b) => b.score! - a.score!)
      .map(({ result }) => result)
  }

  function actionResults (): PaletteResult[] {
    return offeredActions(Object.keys(paletteActionLabels) as PaletteAction[]).map((action) => ({
      type: 'action',
      action,
      label: paletteActionLabels[action],
    }))
  }

  // Quit and End Shells is left out while quitting ends the Shells anyway, Run Workflow and Edit Workflow while there's
  // no Workflow, and Check for Updates in a dev run, which isn't made from a commit on GitHub.
  function offeredActions<Action extends PaletteAction> (actions: readonly Action[]) {
    return actions.filter((action) => {
      if (action === 'quitAndEndShells') return settings.shell.onQuit === 'keepRunning'
      if (action === 'checkForUpdates') return !build.dev
      if (action === 'runWorkflow' || action === 'editWorkflow') return workflows.length > 0
      return true
    })
  }

  // A Closed Session's layout never changes while it's closed: a Pane whose Shell exits stays, for a fresh Shell when
  // it's reopened. A stopped Shell's Pane has already gone.
  function shellExited (paneId: PaneId) {
    forgetThinking((other) => other === paneId)
    const wasRunning = runningShells.delete(paneId)
    if (wasRunning && findSessionWithPane(paneId)?.status === 'open') removePaneFromSession(paneId)
  }

  // The Pane becomes a Failed Pane, in an Open Session as in a Closed one: it stays where it is, running nothing, until
  // the user's Enter in it starts its Shell again. It raises Activity as a notification does, and a Workflow waiting on
  // it stops. A Pane whose Shell was stopped meanwhile, e.g. as it closed, is left alone.
  function shellFailedToStart (paneId: PaneId) {
    if (!runningShells.delete(paneId)) return
    failedPanes.add(paneId)
    forgetThinking((other) => other === paneId)
    const pane = findPane(paneId)
    if (pane && (pane.runningProgram !== undefined || pane.programTitle !== undefined)) updatePane(paneId, withoutProgram)
    if (canHoldActivity(paneId)) updatePaneActivity(paneId, (activity) => ({ ...activity, notified: true }))
    changeRunningWorkflows({ type: 'shellFailedToStart', paneId })
  }

  // A Closed Session's Shells keep running and reporting as an Open Session's do. A stopped Shell can still report on
  // its way out, which changes nothing.
  function shellEventReceived (event: ShellEvent) {
    if (event.type === 'shellsLost') return shellsLost()
    if (event.type === 'shellExited') return shellExited(event.paneId)
    if (event.type === 'shellFailedToStart') return shellFailedToStart(event.paneId)
    if (event.type === 'notification') return notificationReceived(event.paneId)
    if (event.type === 'programStatus') return programStatusReported(event.paneId, event.report)
    if (event.type === 'scrollback') return scrollbackReported(event.paneId, event.scrollback)
    if (!runningShells.has(event.paneId)) return
    if (event.type === 'output') return changeRunningWorkflows({ type: 'output', paneId: event.paneId })
    if (event.type === 'workingDirectoryChanged') {
      updatePane(event.paneId, (pane) => ({ ...pane, workingDirectory: event.workingDirectory }))
    }
    // The Program Title belongs to the program that set it.
    if (event.type === 'runningProgramChanged') {
      forgetThinking((paneId) => paneId === event.paneId)
      updatePane(event.paneId, ({ programTitle: _stopped, ...pane }) => ({
        ...pane,
        runningProgram: event.runningProgram,
      }))
      changeRunningWorkflows({ type: 'programChanged', paneId: event.paneId })
    }
    // A title set while the Shell is idle is the Shell's own, such as a prompt theme's, not a program's. Claude Code
    // sets its title again each time its status glyph turns, which changes nothing here.
    if (event.type === 'titleChanged') {
      const pane = findPane(event.paneId)
      setThinking(event.paneId, pane?.runningProgram === claudeCodeProgram && saysThinking(event.title))
      const programTitle = withoutStatusGlyph(event.title) || undefined
      if (pane?.runningProgram === undefined || programTitle === pane.programTitle) return
      updatePane(event.paneId, ({ programTitle: _replaced, ...unchanged }) =>
        programTitle === undefined ? unchanged : { ...unchanged, programTitle }
      )
      changeRunningWorkflows({ type: 'programChanged', paneId: event.paneId })
    }
  }

  shellHost.subscribe(shellEventReceived)

  // A Workflow whose file went since it was listed opens nothing.
  function editWorkflow (name: string) {
    const fileName = workflowFileNames[name]
    if (fileName !== undefined) emit({ type: 'openWorkflowFile', fileName })
  }

  // The Command Palette asks for the Workflow's values in the Current Session's window, then runs it. A Workflow whose
  // file went since it was listed starts nothing.
  function startWorkflow (name: string) {
    const workflow = workflowNamed(name)
    const sessionId = state.currentSessionId
    if (!workflow || sessionId === undefined) return
    changePalette({ type: 'askWorkflowValues', sessionId, workflow: name, placeholders: placeholdersOf(workflow) })
  }

  // A Workflow whose file went while its values were asked for runs nothing.
  function runWorkflowNamed (name: string, values: Record<string, string>) {
    const workflow = workflowNamed(name)
    if (workflow) runWorkflow(workflow, values)
  }

  // The Workflow of the name, as the workflows folder was last read; absent once its file went.
  function workflowNamed (name: string) {
    return workflows.find((candidate) => candidate.name === name)
  }

  // Starts the Workflow with its values filled in: in a new Tab, opened as New Tab opens one, or in the Current Tab, as
  // the workflow.tab setting says, asking first when the Current Pane runs a program.
  function runWorkflow (workflow: Workflow, values: Record<string, string>) {
    const sessionId = state.currentSessionId
    if (sessionId === undefined) return
    const inNewTab = settings.workflow.tab === 'new'
    if (inNewTab) openNewTab(sessionId)
    const tab = focusedTabOf(sessionId)
    if (!tab) return
    const program = inNewTab ? undefined : programRunningIn(focusedPane(tab))
    if (program === undefined) return changeRunningWorkflows({ type: 'start', workflow, values, tabId: tab.id, inNewTab })
    workflowToConfirm = { workflow, tabId: tab.id, values }
    emit({ type: 'confirmWorkflow', workflow: workflow.name, program })
  }

  // Changes the running Workflows, keeps one timer for their wake time, then carries out what the change returns. The
  // change is stored first, so an input fed while its actions are carried out, such as `stateChanged`, sees it.
  function changeRunningWorkflows (input: RunningWorkflowInput) {
    const { workflows: changed, actions, wakeAt } = runningWorkflowsAfter(runningWorkflows, input, runningWorkflowSource)
    runningWorkflows = changed
    cancelRunningWorkflowsWake?.()
    cancelRunningWorkflowsWake =
      wakeAt === undefined
        ? undefined
        : clock.after(Math.max(0, wakeAt - clock.now()), () => {
          cancelRunningWorkflowsWake = undefined
          changeRunningWorkflows({ type: 'timePassed' })
        })
    actions.forEach(carryOutRunningWorkflowAction)
  }

  // Types into a Pane; runs an Action Step's App Action on the Workflow's own Tab, unless an earlier action closed it,
  // then tells the Workflow; or tells the user a Workflow stopped, over the window the user is looking at, wherever the
  // Workflow's Tab is.
  function carryOutRunningWorkflowAction (action: RunningWorkflowAction) {
    switch (action.type) {
      case 'typeText':
        return shellHost.write(action.paneId, action.text)
      case 'runActionStep': {
        const tab = findTab(action.tabId)
        if (tab) runActionStep(action.action, tab, action.text)
        return changeRunningWorkflows({ type: 'actionTaken', id: action.id })
      }
      case 'stopped': {
        const sessionId = state.currentSessionId
        if (sessionId === undefined) return
        return sendToWindow(sessionId, { type: 'showBanner', text: workflowStoppedBannerText(action.workflow, action.step) })
      }
    }
  }

  // The Session the Tab is in, which every Tab an App Action runs on has.
  function sessionIdOf (tab: Tab) {
    return sessionOfTab(tab.id)!.id
  }

  // The Current Session's focused Tab, which the Command Palette and the Menu Bar Icon run App Actions on.
  function currentTab () {
    return state.currentSessionId === undefined ? undefined : focusedTabOf(state.currentSessionId)
  }

  // What each App Action that takes text suggests: Rename Session and Rename Tab ask with it, and an Action Step that
  // gives no text takes it without asking.
  const appActionSuggestions: Record<TextAction, (tab: Tab) => string> = {
    renameSession: (tab) => sessionNameSuggestionOf(tab, sessionIdOf(tab)),
    renameTab: renameSuggestionOf,
  }

  // Focusing the Tab at each of the first nine shown positions.
  const focusTabRunners = Object.fromEntries(
    tabNumbers.map((number) => [`focusTab${number}`, (tab: Tab) => focusTabAt(sessionIdOf(tab), number - 1)])
  ) as Record<`focusTab${TabNumber}`, (tab: Tab) => void>

  // Each App Action, run on the Tab given as if it were the Current Tab. One that takes text asks for it unless it's
  // given some.
  const appActionRunners: AppActionRunners = {
    openCommandPalette: (tab) => changePalette({ type: 'toggle', sessionId: sessionIdOf(tab) }),
    // Opens an Unnamed Session with one Tab at the home directory as the Current Session, showing the app if it's hidden.
    newSession: () => {
      addSession()
      if (appShown) emit({ type: 'showSession', sessionId: state.currentSessionId! })
      else showAppIfHidden()
    },
    renameSession: (tab, text) => {
      const sessionId = sessionIdOf(tab)
      if (text !== undefined) return renameSessionTo(sessionId, text)
      changePalette({ type: 'askSessionName', sessionId, suggestion: appActionSuggestions.renameSession(tab) })
    },
    setSessionRoot: setSessionRootFrom,
    clearSessionRoot: (tab) => clearSessionRootOf(sessionIdOf(tab)),
    closeSession: (tab) => closeSessionNow(sessionIdOf(tab)),
    deleteSession: (tab) => requestDelete(sessionIdOf(tab)),
    newTab: (tab) => openNewTab(sessionIdOf(tab)),
    renameTab: (tab, text) => {
      if (text !== undefined) return renameTabTo(tab.id, text)
      changePalette({
        type: 'askTabTitle',
        sessionId: sessionIdOf(tab),
        tabId: tab.id,
        suggestion: appActionSuggestions.renameTab(tab),
      })
    },
    clearTabTitle: (tab) => updateTab(tab.id, clearTitle),
    hideTab: hideTabNow,
    splitPaneVertically: (tab) => splitPaneIn(tab, 'vertical'),
    splitPaneHorizontally: (tab) => splitPaneIn(tab, 'horizontal'),
    closePane: closeFocusedPaneOf,
    nextSession: () => focusSessionBy(1),
    previousSession: () => focusSessionBy(-1),
    nextTab: (tab) => focusTabBy(sessionIdOf(tab), 1),
    previousTab: (tab) => focusTabBy(sessionIdOf(tab), -1),
    nextPane: (tab) => focusPaneBy(tab, 1),
    previousPane: (tab) => focusPaneBy(tab, -1),
    focusPaneLeft: (tab) => focusPaneTowards(tab, 'left'),
    focusPaneRight: (tab) => focusPaneTowards(tab, 'right'),
    focusPaneUp: (tab) => focusPaneTowards(tab, 'up'),
    focusPaneDown: (tab) => focusPaneTowards(tab, 'down'),
    toggleActivitySidebar: (tab) => sendToWindow(sessionIdOf(tab), { type: 'toggleActivitySidebar' }),
    toggleOverview: (tab) => sendToWindow(sessionIdOf(tab), { type: 'toggleOverview' }),
    findInPane: (tab) => sendToWindow(sessionIdOf(tab), { type: 'findInPane', paneId: tab.focusedPaneId }),
    clearScreen: clearScreenOf,
    runWorkflow: (tab) => {
      if (workflows.length > 0) pickInPalette(tab, { type: 'workflows' })
    },
    editWorkflow: (tab) => {
      if (workflows.length > 0) pickInPalette(tab, { type: 'workflows', edit: true })
    },
    newWorkflow: (tab) => changePalette({ type: 'askWorkflowName', sessionId: sessionIdOf(tab) }),
    importWorkflow: (tab) => emit({ type: 'pickWorkflowImport', sessionId: sessionIdOf(tab) }),
    copy: (tab) => sendToWindow(sessionIdOf(tab), { type: 'copy' }),
    paste: (tab) => emit({ type: 'paste', sessionId: sessionIdOf(tab) }),
    ...focusTabRunners,
    changeTheme: (tab) => pickInPalette(tab, { type: 'themes' }),
    importTheme: (tab) => emit({ type: 'pickThemeImport', sessionId: sessionIdOf(tab) }),
    changeMenuBarIcon: (tab) => pickInPalette(tab, { type: 'menuBarIcons' }),
    changeActivitySound: (tab) => pickInPalette(tab, { type: 'activitySounds' }),
    resetCommandPalettePosition: () => {
      movePalette(defaultPalettePosition)
      emit({ type: 'clearPalettePosition' })
    },
    openSettings: (tab) => pickInPalette(tab, { type: 'settings' }),
    openSettingsJson: () => emit({ type: 'openSettingsFile' }),
    openKeyboardShortcutsJson: () => emit({ type: 'openKeyboardShortcutsFile' }),
    showBuild: (tab) => pickInPalette(tab, { type: 'build' }),
    checkForUpdates,
    quit: () => confirmQuit({}),
    quitAndEndShells: () => confirmQuit({ andEndShells: true }),
  }

  // Runs the App Action from a key, the Command Palette or the Menu Bar Icon on the Tab given; one that needs a Tab
  // doesn't run without one.
  function runAppAction (action: AppAction, tab: Tab | undefined) {
    if (needsTab(action) && !tab) return
    const run = appActionRunners[action] as (tab?: Tab) => void
    run(tab)
  }

  // A key ends any run of cycle presses, whichever App Action it runs, as the Command Palette and the Menu Bar Icon do.
  const runKeyAction = command(runAppAction)

  // Runs an Action Step's App Action on the Workflow's own Tab. One that takes text takes the text given, or else its
  // suggestion, without asking.
  function runActionStep (action: ActionStepAction, tab: Tab, text: string | undefined) {
    const run = appActionRunners[action] as (tab: Tab, text?: string) => void
    run(tab, takesText(action) ? (text ?? appActionSuggestions[action](tab)) : undefined)
  }

  // A Pane's terminal reported its serialized scrollback, which is kept up to its last lines, as many as the scrollback
  // lines setting says, and stamped with the clock's time.
  function scrollbackReported (paneId: PaneId, reported: string) {
    if (!findSessionWithPane(paneId)) return
    const text = capScrollback(reported, settings.pane.scrollbackLines)
    scrollback = { ...scrollback, [paneId]: { text, savedAt: clock.now() } }
    save()
  }

  // A program in the Pane sent a desktop notification, OSC 9, 99 or 777, raising Activity on it.
  function notificationReceived (paneId: PaneId) {
    if (!canRaiseActivity(paneId)) return
    updatePaneActivity(paneId, (pane) => ({ ...pane, notified: true }))
  }

  // A program in the Pane reported one of its status records, OSC 7501: one blocked, done or in error raises Activity on
  // the Pane. A report in a state that doesn't want the user drops the records it replaces.
  function programStatusReported (paneId: PaneId, report: ProgramStatusReport) {
    if (!wantsTheUser(report.state)) {
      const dropped = (record: string) => replaces(report, record)
      return updatePaneActivity(paneId, (pane) =>
        pane.records.some(dropped) ? { ...pane, records: pane.records.filter((record) => !dropped(record)) } : pane
      )
    }
    if (!canRaiseActivity(paneId)) return
    const { id } = report
    updatePaneActivity(paneId, (pane) => (pane.records.includes(id) ? pane : { ...pane, records: [...pane.records, id] }))
  }

  // The name typed for a new Workflow, over the Session's window. Creates its Workflow file, named after it in
  // snake_case, from an example, to be opened; a name that makes no file name, or clashes with a Workflow's name or a
  // file's, creates nothing and says why.
  function newWorkflowNamed (sessionId: SessionId, name: string) {
    const made = newWorkflowFileFor(name, workflowFiles)
    if (made.type === 'refused') {
      return sendToWindow(sessionId, { type: 'showBanner', text: newWorkflowRefusalBannerText(name, made) })
    }
    emit({ type: 'createWorkflowFile', fileName: made.fileName, text: made.text })
  }

  const windowRequestHandlers: WindowRequestHandlers = {
    // Focuses a Pane within its Tab.
    focusPane: command((_sessionId, { paneId }) => {
      const session = findSessionWithPane(paneId)
      if (!session) return
      updateSession(session.id, (session) => ({
        ...session,
        tabs: session.tabs.map((tab) => (hasPane(tab, paneId) ? withFocusedPane(tab, paneId) : tab)),
      }))
    }),
    // Makes the Session the Session Switcher highlights the Current Session. Not a command: it comes with every key let
    // go, which mustn't end a run of cycle presses.
    cmdReleased: () => commitSessionSwitcher(),
    paletteTyped: command((sessionId, { text }) => changePalette({ type: 'paletteTyped', sessionId, text })),
    paletteMoved: command((sessionId, { step }) => changePalette({ type: 'paletteMoved', sessionId, step })),
    paletteEntered: command((sessionId) => changePalette({ type: 'paletteEntered', sessionId })),
    paletteEscaped: command((sessionId) => changePalette({ type: 'paletteEscaped', sessionId })),
    paletteClosed: command((sessionId) => changePalette({ type: 'paletteClosed', sessionId })),
    paletteRowClicked: command((sessionId, { row }) => changePalette({ type: 'paletteRowClicked', sessionId, row })),
    // Jumps to the Pane, as the Command Palette does, clearing its Activity.
    chooseActivitySidebarPane: command((_sessionId, { paneId }) => jumpToPaneReopening(paneId)),
    // Every Open Session's window takes the position, which is saved.
    movePalette: (_sessionId, { position }) => {
      movePalette(position)
      emit({ type: 'savePalettePosition', position })
    },
  }

  // Changes the Command Palette, carries out what the change returns, then, unless it's one change inside another's
  // actions, builds its rows, puts the Theme and menu bar icon in effect, and sends its window the view. A window that
  // showed the palette before it opened elsewhere is told it closed. Every input from the window showing the palette is
  // answered with a view; any other input that changed nothing is not.
  function changePalette (input: PaletteInput) {
    const before = palette
    const { palette: changed, actions } = paletteAfter(palette, input)
    palette = changed
    paletteChangeDepth += 1
    try {
      actions.forEach(carryOutPaletteAction)
    } finally {
      paletteChangeDepth -= 1
    }
    if (paletteChangeDepth > 0) return
    const fromItsWindow = isPaletteWindowInput(input) && before.open !== undefined && input.sessionId === before.sessionId
    if (palette === before && !fromItsWindow) return
    const shown = paletteShown(palette, paletteSource)
    palette = shown.palette
    shown.actions.forEach(carryOutPaletteAction)
    applyChoicesInEffect()
    if (paletteShownIn !== undefined && paletteShownIn !== palette.sessionId) {
      sendToWindow(paletteShownIn, { type: 'paletteView', view: closedView(palette.entry) })
    }
    if (palette.sessionId !== undefined) sendToWindow(palette.sessionId, { type: 'paletteView', view: shown.view })
    paletteShownIn = shown.view.shown ? palette.sessionId : undefined
  }

  // Lists what the search offers in the Command Palette over the Tab's Session's window, the choice in effect selected.
  function pickInPalette (tab: Tab, search: PaletteSearch) {
    changePalette({ type: 'pick', sessionId: sessionIdOf(tab), search })
  }

  // Jumps to a Session, Tab or Pane, making its Session the Current Session with the Tab or Pane focused; runs an App
  // Action on the Current Session; chooses a Theme, menu bar icon, Activity sound or setting's value; starts a Workflow,
  // runs it with its values, or opens its file; copies what a part of the Build holds, telling the palette's window;
  // plays a sound the palette previews, whatever the activity.ring setting says; renames a Session or a Tab with the
  // answer typed; makes a new Workflow of the name typed; or saves the file an Import makes. A Theme file saved joins
  // the Themes once the themes folder is read again, and changes neither the Theme in effect nor the theme setting; a
  // Workflow file saved joins the Workflows once the workflows folder is.
  function carryOutPaletteAction (action: CommandPaletteAction) {
    switch (action.type) {
      case 'jumpToSession':
        return jumpToSession(action.sessionId)
      case 'jumpToTab':
        return jumpToTab(action.tabId)
      case 'jumpToPane':
        return jumpToPane(action.paneId)
      case 'runAppAction':
        return runAppAction(action.action, currentTab())
      case 'chooseTheme':
        return chooseTheme(action.name)
      case 'chooseMenuBarIcon':
        return chooseMenuBarIcon(action.icon)
      case 'chooseActivitySound':
        return chooseActivitySound(action.sound)
      case 'setSetting':
        return chooseSetting(action.setting, action.value)
      case 'startWorkflow':
        return startWorkflow(action.name)
      case 'editWorkflow':
        return editWorkflow(action.name)
      case 'copy':
        emit({ type: 'copyToClipboard', text: action.text })
        return sendToWindow(palette.sessionId!, { type: 'showCopyBanner' })
      case 'playActivitySound':
        return emit({ type: 'playActivitySound', sound: action.sound })
      case 'renameSession':
        return renameSessionTo(action.sessionId, action.name)
      case 'renameTab':
        return renameTabTo(action.tabId, action.title)
      case 'newWorkflow':
        return newWorkflowNamed(action.sessionId, action.name)
      case 'runWorkflow':
        return runWorkflowNamed(action.name, action.values)
      case 'saveFile': {
        const { fileName, text } = action
        return emit({ type: action.of === 'theme' ? 'writeThemeFile' : 'writeWorkflowFile', fileName, text })
      }
      default:
        return action satisfies never
    }
  }

  // Each lists the results that match the text, in the order they're offered.
  const paletteSearches: PaletteSearches = {
    // Every Session, Open and Closed, the Tabs and Panes of Open Sessions, and every App Action it offers. `ss `, `tt `,
    // `hh `, `pp ` and `wf ` narrow it to Sessions, Tabs, Hidden Tabs, Panes or Workflows.
    everything: (_search, text) => searchPalette(text),
    // The built-in Themes, the Default Theme first, then the Theme files' by name.
    themes: (_search, text) => {
      const ofSetting = themeOfSetting().name
      const results = themes.map(
        (theme): PaletteResult => ({ type: 'theme', name: theme.name, label: theme.name, inEffect: theme.name === ofSetting })
      )
      return searchResults(results, text)
    },
    // The Menu Bar Icons, monochrome first.
    menuBarIcons: (_search, text) => {
      const results = menuBarIcons.map(
        (icon): PaletteResult => ({
          type: 'menuBarIcon',
          icon,
          label: menuBarIconLabels[icon],
          inEffect: icon === settings.menuBarIcon,
        })
      )
      return searchResults(results, text)
    },
    // The Activity Sounds, by name.
    activitySounds: (_search, text) => {
      const results = activitySounds.map(
        (sound): PaletteResult => ({ type: 'activitySound', sound, label: sound, inEffect: sound === settings.activity.sound })
      )
      return searchResults(results, text)
    },
    // The app's version and commit, then Blind Spot's when its commit differs. A Blind Spot that reports no Build adds
    // nothing, as there would be nothing to copy.
    build: (_search, text) => {
      const results: PaletteResult[] = [
        { type: 'build', label: `Version: ${build.version}`, copies: build.version },
        { type: 'build', label: `Commit: ${shortSha(build.commit)}${build.dev ? ' (dev)' : ''}`, copies: build.commit },
      ]
      const blindSpotBuild = shellHost.blindSpotBuild()
      if (blindSpotBuild && blindSpotBuild.commit !== build.commit) {
        results.push(
          { type: 'build', label: `Blind Spot Version: ${blindSpotBuild.version}`, copies: blindSpotBuild.version },
          { type: 'build', label: `Blind Spot Commit: ${shortSha(blindSpotBuild.commit)}`, copies: blindSpotBuild.commit }
        )
      }
      return searchResults(results, text)
    },
    // The Workflows, by name: to start one, or with `edit`, to open one's file for editing.
    workflows: ({ edit }, text) => searchResults(workflowResults({ marked: false, edit }), text),
    // The settings, by name, in the schema's order.
    settings: (_search, text) => {
      if (!settingsReadable) return [{ type: 'settingNotice', label: unreadableSettings(settingsFileFix) }]
      const results = editableSettings.map(
        (name): PaletteResult => ({
          type: 'setting',
          name,
          label: name,
          value: shownValueOf(settings, name),
          description: descriptionOf(name),
          invalid: isRejected(rejectedSettings, name),
        })
      )
      return searchResults(results, text)
    },
    // The values offered for the setting, as it's named in the settings list: those it's picked from, in the schema's
    // order, the one in effect marked.
    settingValues: ({ setting }, text) => {
      const inEffect = settingIn(settings, setting)
      const choices = choicesOf(setting, themeNames())
      if (!choices) return typedSettingResults(setting, text)
      const results = choices.map(
        (value): PaletteResult => ({ type: 'settingValue', setting, value, label: String(value), inEffect: value === inEffect })
      )
      return searchResults(results, text)
    },
  }

  // The Command Palette's rows, from the search for what it lists.
  const paletteSource: PaletteSource = {
    search: (search, text) => (paletteSearches[search.type] as (search: PaletteSearch, text: string) => PaletteResult[])(search, text),
  }

  const core: Core = {
    start: command(({ atLogin }: { atLogin: boolean }) => {
      appShown = !atLogin || settings.loginLaunch.start === 'shown'
      const saved = stateStore.load()
      if (saved) restore(saved)
      endShellsWithNoPane()
      // Started shown, the app needs a Session to show. Started hidden at login, it opens one for the Hotkey to show, or
      // leaves that to the Hotkey, as the setting says.
      const opensSession = appShown || settings.loginLaunch.withNoOpenSessions === 'new'
      if (opensSession && state.currentSessionId === undefined) addSession()
      return { shown: appShown }
    }),
    state: () => state,
    hotkeyPressed: command(() => {
      appShown = !appShown
      closeSessionSwitcher()
      if (!appShown) return emit({ type: 'hideApp' })
      if (state.currentSessionId === undefined) addSession()
      emit({ type: 'showApp', sessionId: state.currentSessionId! })
    }),
    launchedAgain: command(() => {
      if (appShown) return
      if (state.currentSessionId === undefined) addSession()
      showAppIfHidden()
    }),
    windowRequested (sessionId, request) {
      const handle = windowRequestHandlers[request.type] as (sessionId: SessionId, request: CoreWindowRequest) => void
      handle(sessionId, request)
    },
    focusLost: command(() => {
      closeSessionSwitcher()
      if (!appShown) return
      appShown = false
      emit({ type: 'hideApp' })
    }),
    quitRequested: command(() => confirmQuit({})),
    restartRequested: command(() => confirmQuit({ restart: true })),
    upToDate: command(() => showNoticeOverCurrentSession(upToDateNotice)),
    installUpdate: command(installUpdate),
    quitConfirmed: command(({ endShells = settings.shell.onQuit === 'end' } = {}) => {
      deleteSessionsOnQuit()
      if (endShells) [...runningShells].forEach(stopShell)
      stateStore.flush()
      emit({ type: 'quit' })
    }),
    settingsChanged: command((text) => {
      const parsed = takeSettingsText(text)
      if (!parsed) return emit({ type: 'settingsUnreadable' })
      if (parsed.rejected.length > 0) emit({ type: 'settingsRejected', settings: parsed.rejected })
      applyChoicesInEffect()
    }),
    settingsUnreadable: command(() => {
      settingsReadable = false
      emit({ type: 'settingsUnreadable' })
    }),
    settingsNotSaved: command((text) => {
      if (takeSettingsText(text)) applyChoicesInEffect()
    }),
    keyboardShortcutsChanged: command((text) => {
      const parsed = parseKeyboardShortcuts(text)
      if (!parsed) return emit({ type: 'keyboardShortcutsUnreadable' })
      keyBindings = parsed.keyBindings
      if (parsed.rejected.length > 0) emit({ type: 'keyboardShortcutsRejected', actions: parsed.rejected })
    }),
    keyboardShortcutsUnreadable: command(() => emit({ type: 'keyboardShortcutsUnreadable' })),
    settings: () => settings,
    theme: () => appliedTheme,
    menuBarIcon: () => appliedMenuBarIcon,
    // The theme setting is read again against the Themes now loaded, so a Theme file that appears after the setting
    // named it takes effect, and one that goes takes the Default Theme's place. While the settings file can't be read,
    // the settings stay as they are, a Theme chosen meanwhile included.
    themeFilesChanged: command((files) => {
      const loaded = loadThemes(files)
      themes = loaded.themes
      themeImportTarget = themeImportTargetFor(files, loaded)
      if (loaded.rejected.length > 0) emit({ type: 'themesRejected', rejected: loaded.rejected })
      if (settingsReadable) {
        const parsed = parseSettings(settingsText, themeNames())!
        if (parsed.rejected.includes('theme') && !themeSettingRejected) {
          emit({ type: 'settingsRejected', settings: ['theme'] })
        }
        takeSettings(parsed)
      }
      applyThemeInEffect()
    }),
    workflowFilesChanged: command((files) => {
      const loaded = loadWorkflows(files)
      workflows = loaded.workflows
      workflowFileNames = loaded.fileNames
      workflowFiles = files
      if (loaded.rejected.length > 0) emit({ type: 'workflowsRejected', rejected: loaded.rejected })
    }),
    // A Tab closed meanwhile runs nothing.
    workflowConfirmed: command(() => {
      const confirmed = workflowToConfirm
      workflowToConfirm = undefined
      if (!confirmed || !findTab(confirmed.tabId)) return
      changeRunningWorkflows({ type: 'start', ...confirmed, inNewTab: false })
    }),
    workflowImportPicked: command((sessionId, source) => {
      changePalette({ type: 'showImport', sessionId, of: 'workflow', shown: importWorkflow(source, workflowFiles) })
    }),
    themeImportPicked: command((sessionId, source) => {
      changePalette({ type: 'showImport', sessionId, of: 'theme', shown: importTheme(source, themeImportTarget) })
    }),
    menuBarSessionChosen: command((sessionId) => {
      if (!findSession(sessionId)) return
      jumpToSession(sessionId)
      showAppIfHidden()
    }),
    menuBarActionChosen: command((action) => runAppAction(action, currentTab())),
    deleteConfirmed: command((sessionId) => {
      const session = findSession(sessionId)
      if (session) deleteSession(session)
    }),
    closePaneConfirmed: command((paneId) => {
      if (findPane(paneId)) closePaneNow(paneId)
    }),
    // Not a command, so that typing keeps a run of Session cycling going.
    paneTyped (paneId, data) {
      if (!failedPanes.has(paneId)) return shellHost.write(paneId, data)
      const pane = findPane(paneId)
      if (!pane || !data.includes('\r')) return
      startShell(pane)
      const tab = sessionWithPane(state, paneId)!.tabs.find((candidate) => hasPane(candidate, paneId))!
      if (tab.update) updateTab(tab.id, withoutUpdateMark)
    },
    // Not a command itself, so that cycling Sessions by shortcut keeps its run of presses going.
    keyPressed (sessionId, keyPress) {
      if (isSessionCycleKey(keyPress)) {
        core.sessionCycleKeyPressed({ backwards: keyPress.shift })
        return true
      }
      if (sessionSwitcher) {
        sessionSwitcherKeyPressed(keyPress)
        return true
      }
      if (matchesShortcut(keyPress, activitySidebarShortcut)) {
        runKeyAction('toggleActivitySidebar', focusedTabOf(sessionId))
        return true
      }
      if (matchesShortcut(keyPress, overviewShortcut)) {
        runKeyAction('toggleOverview', focusedTabOf(sessionId))
        return true
      }
      const bound = Object.entries(keyBindings).find(
        ([, shortcut]) => shortcut && matchesShortcut(keyPress, shortcut)
      )
      if (!bound) return false
      runKeyAction(bound[0] as BoundAction, focusedTabOf(sessionId))
      return true
    },
    sessionCycleKeyPressed ({ backwards }) {
      const step = backwards ? -1 : 1
      if (settings.session.cycleMode === 'switcher') stepSessionSwitcher(step)
      else focusSessionBy(step)
    },
    sessionLabel (sessionId) {
      const session = findSession(sessionId)
      return session && labelOf(session)
    },
    menuBar () {
      const sessions = sessionsInCycleOrder()
      const withStatus = (status: Session['status']) =>
        sessions
          .filter((session) => session.status === status)
          .map((session) => ({ sessionId: session.id, label: labelOf(session) }))
      return {
        open: withStatus('open'),
        closed: withStatus('closed'),
        actions: offeredActions(menuBarActions).map((action) => ({ action, label: paletteActionLabels[action] })),
      }
    },
    scrollback: (paneId) => scrollback[paneId],
    linkTarget (paneId, text) {
      const pane = findPane(paneId)
      return pane && linkTarget(text, pane.workingDirectory, homeDirectory)
    },
    windowLoaded (sessionId) {
      const session = findSession(sessionId)
      if (session?.status !== 'open') return
      for (const message of [windowSettingsMessage(), themeMessage(), palettePositionMessage(), sessionViewMessage(session)]) {
        sendToWindow(sessionId, message)
      }
    },
    onEffect (listener) {
      effectListeners.push(listener)
    },
    onStateChange (listener) {
      stateListeners.push(listener)
    },
    onWindowMessage (listener) {
      windowMessageListeners.push(listener)
    },
  }
  return core
}
