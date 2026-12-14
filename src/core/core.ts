import type { ActivitySidebarRow } from './activity-sidebar'
import { type ProgramStatusReport, replaces, wantsTheUser } from './attention'
import {
  type FocusDirection,
  neighbourOf,
  type PaneRect,
  paneRects,
  removePane,
  replacePane,
  successorOf,
} from './layout'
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
import { type BoundAction, isSessionCycleKey, type KeyPress, matchesShortcut } from './key-bindings'
import { type LinkTarget, linkTarget } from './links'
import type {
  Build,
  Clock,
  PaneReport,
  SavedScrollback,
  ShellEvent,
  ShellFromBefore,
  ShellHost,
  Snapshot,
  StateStore,
} from './ports'
import { capScrollback } from './scrollback'
import {
  importTheme,
  type ReadyThemeImport,
  type ThemeImport,
  type ThemeImportTarget,
  themeImportTargetFor,
  type ThemeSource,
} from './theme-import'
import { builtInThemes, defaultTheme, loadThemes, type Theme, type ThemeFile } from './themes'
import {
  type ActionStep,
  type ActionStepAction,
  fillIn,
  importWorkflow,
  loadWorkflows,
  newWorkflowFileFor,
  type NewWorkflowRefusal,
  placeholdersOf,
  type ReadyWorkflowImport,
  type RefusedWorkflowImport,
  type Step,
  type Workflow,
  type WorkflowFile,
  type WorkflowSource,
} from './workflows'
import {
  type CoreState,
  idsIn,
  type Pane,
  panesIn,
  type PaneId,
  type Session,
  type SessionId,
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

// An Open Session as the Session Switcher lists it: by its label, marked while it has Activity and when it's the
// Current Session, and numbered for the rows 1 to 9 that a digit switches to.
export interface SessionSwitcherRow {
  label: string;
  activity: boolean;
  current: boolean;
  number?: number;
}

// What the Session Switcher draws: every Open Session's row, and the position of the highlighted one.
export interface SessionSwitcherView {
  rows: SessionSwitcherRow[];
  highlighted: number;
}

// How long Cmd is held after a press of the Session Switcher's shortcut before it's drawn, about as long as macOS's
// Cmd+Tab waits; letting go sooner switches with nothing drawn.
export const sessionSwitcherDelayMilliseconds = 200

export type Effect =
  | { type: 'closeWindow'; sessionId: SessionId }
  // Fades the app in with the Session visible.
  | { type: 'showApp'; sessionId: SessionId }
  // Opens the Command Palette over the Session's window.
  | { type: 'openPalette'; sessionId: SessionId }
  // Opens the Activity Sidebar over the Session's window, or closes it there.
  | { type: 'toggleActivitySidebar'; sessionId: SessionId }
  | { type: 'hideApp' }
  // Makes the Session the visible one in place of the Session shown before, without a fade.
  | { type: 'showSession'; sessionId: SessionId }
  // Shows the Session Banner over the Session's window, which cycling has just swapped in.
  | { type: 'showSessionBanner'; sessionId: SessionId }
  // Draws the Session Switcher over the Session's window, or redraws it there.
  | { type: 'showSessionSwitcher'; sessionId: SessionId; view: SessionSwitcherView }
  // Takes the Session Switcher away from over the Session's window.
  | { type: 'hideSessionSwitcher'; sessionId: SessionId }
  // Closes the Command Palette over the Session's window, if it's open, as closing it without a choice does.
  | { type: 'closePalette'; sessionId: SessionId }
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
  // Every Shell ended at once, as whatever held them went, and fresh Shells took their places in the Open Sessions.
  | { type: 'shellsLost' }
  // Asks the user for the Session's name, offering `suggestion`, answered with `renameSession`.
  | { type: 'askSessionName'; sessionId: SessionId; suggestion: string }
  // Asks the user whether to delete the Session, answered with `deleteConfirmed`, naming the programs deleting ends, if
  // any.
  | { type: 'confirmDelete'; sessionId: SessionId; programs?: RunningProgram[] }
  // Asks the user whether to close the Pane, naming the program closing it ends, answered with `closePaneConfirmed`.
  | { type: 'confirmClosePane'; paneId: PaneId; program: string }
  // Asks the user for the title of a Tab in the Session, offering `suggestion`, answered with `renameTab`.
  | { type: 'askTabTitle'; sessionId: SessionId; tabId: TabId; suggestion: string }
  // Opens the settings file for editing.
  | { type: 'openSettingsFile' }
  // Opens the keyboard shortcuts file for editing, as `openSettingsFile` opens the settings file.
  | { type: 'openKeyboardShortcutsFile' }
  // Has the Command Palette list the settings over the Session's window, like `pickTheme`.
  | { type: 'pickSetting'; sessionId: SessionId }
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
  // The Theme in effect changed; every window follows it.
  | { type: 'applyTheme'; theme: Theme }
  // The menu bar icon in effect changed.
  | { type: 'applyMenuBarIcon'; icon: MenuBarIcon }
  // Plays the sound, for a Pane gaining Activity or for the Command Palette's selection moving to it.
  | { type: 'playActivitySound'; sound: ActivitySound }
  // Replaces the settings file's text, e.g. to set the theme setting to the Theme chosen in the Command Palette.
  | { type: 'writeSettings'; text: string }
  // Has the Command Palette list the Themes over the Session's window.
  | { type: 'pickTheme'; sessionId: SessionId }
  // Has the Command Palette list the menu bar icons, like `pickTheme`.
  | { type: 'pickMenuBarIcon'; sessionId: SessionId }
  // Has the Command Palette list the Activity sounds, like `pickTheme`.
  | { type: 'pickActivitySound'; sessionId: SessionId }
  // Has the Command Palette list the Build, like `pickTheme`.
  | { type: 'pickBuild'; sessionId: SessionId }
  // Asks for the file to Import a Theme from, over the Session's window.
  | { type: 'pickThemeImport'; sessionId: SessionId }
  // Has the Command Palette show the Theme file a picked file makes, to be saved, or why the Import was refused.
  | { type: 'showThemeImport'; sessionId: SessionId; themeImport: ThemeImport }
  // Writes a new Theme file to the themes folder, never over one already there.
  | { type: 'writeThemeFile'; fileName: string; text: string }
  // Tells the user the Theme files, or their fields, that were rejected, as `loadThemes` names them.
  | { type: 'themesRejected'; rejected: string[] }
  // Opens a search over the Pane's scrollback in the Session's window.
  | { type: 'findInPane'; sessionId: SessionId; paneId: PaneId }
  // Moves the screen of the Pane's terminal in the Session's window into its scrollback, up to the cursor's line.
  | { type: 'clearScreen'; sessionId: SessionId; paneId: PaneId }
  // Copies what is selected in the Session's window: in its focused Pane's terminal, or in a text field it has open.
  | { type: 'copy'; sessionId: SessionId }
  // Pastes the clipboard's text where the Session's window takes typing.
  | { type: 'paste'; sessionId: SessionId }
  // Puts the text on the clipboard, showing the Copy Banner over the Session's window.
  | { type: 'copyToClipboard'; sessionId: SessionId; text: string }
  // Forgets where the user dragged the Command Palette, so it next opens where it starts.
  | { type: 'resetPalettePosition' }
  // Has the Command Palette list the Workflows over the Session's window, like `pickTheme`.
  | { type: 'pickWorkflow'; sessionId: SessionId }
  // Asks the user, over the Session's window, for the value of one of the placeholders of the Workflow starting,
  // answered with `workflowValueAnswered`.
  | { type: 'askWorkflowValue'; sessionId: SessionId; workflow: string; placeholder: string; optional: boolean }
  // Asks the user whether to run the Workflow in the Current Tab, naming the program running in its Current Pane,
  // answered with `workflowConfirmed`.
  | { type: 'confirmWorkflow'; workflow: string; program: string }
  // Shows a Banner over the Session's window, the Current Session's, naming the Workflow a wait stopped and the number
  // of the Step it stopped at, counting from 1.
  | { type: 'workflowStopped'; sessionId: SessionId; workflow: string; step: number }
  // Tells the user the Workflow files that were skipped.
  | { type: 'workflowsRejected'; rejected: string[] }
  // Asks the user, over the Session's window, for the name of a new Workflow, answered with `newWorkflowNamed`.
  | { type: 'askWorkflowName'; sessionId: SessionId }
  // Writes a new Workflow file to the workflows folder, never over one already there, then opens it for editing as
  // `openSettingsFile` opens the settings file. Failing to write it is told with why.
  | { type: 'createWorkflowFile'; fileName: string; text: string }
  // Tells the user, over the Session's window, why New Workflow created nothing for the name.
  | ({ type: 'workflowNotCreated'; sessionId: SessionId; name: string } & NewWorkflowRefusal)
  // Asks for the file to Import a Workflow from, over the Session's window.
  | { type: 'pickWorkflowImport'; sessionId: SessionId }
  // Has the Command Palette show the Workflow a picked file makes, to be saved, or why the Import was refused.
  | { type: 'showWorkflowImport'; sessionId: SessionId; workflowImport: ShownWorkflowImport }
  // Writes an imported Workflow file to the workflows folder, never over one already there. Failing to write it is told
  // with why.
  | { type: 'writeWorkflowFile'; fileName: string; text: string }

// A Step as an Import shows it: numbered from 1, its kind, and its text, or its action's label with any text after `›`,
// placeholders as written.
export interface ShownStep {
  number: number;
  kind: 'Type' | 'Action';
  text: string;
}

// The Workflow an Import makes, as the Command Palette shows it before it's saved: its name, the file it will be saved
// as and its Steps; or why the Import was refused.
export type ShownWorkflowImport =
  | { type: 'ready'; name: string; fileName: string; steps: ShownStep[] }
  | RefusedWorkflowImport

// Every app action, in the order the Command Palette offers them, by its label.
export const paletteActionLabels = {
  newSession: 'New Session',
  renameSession: 'Rename Session',
  setSessionRoot: 'Set Session Root',
  clearSessionRoot: 'Clear Session Root',
  closeSession: 'Close Session',
  deleteSession: 'Delete Session',
  newTab: 'New Tab',
  renameTab: 'Rename Tab',
  clearTabTitle: 'Clear Tab Title',
  hideTab: 'Hide Tab',
  splitPaneVertically: 'Split Pane Vertically',
  splitPaneHorizontally: 'Split Pane Horizontally',
  closePane: 'Close Pane',
  nextSession: 'Next Session',
  previousSession: 'Previous Session',
  nextTab: 'Next Tab',
  previousTab: 'Previous Tab',
  nextPane: 'Next Pane',
  previousPane: 'Previous Pane',
  focusPaneLeft: 'Focus Pane Left',
  focusPaneRight: 'Focus Pane Right',
  focusPaneUp: 'Focus Pane Above',
  focusPaneDown: 'Focus Pane Below',
  toggleActivitySidebar: 'Toggle Activity Sidebar',
  findInPane: 'Find in Pane',
  clearScreen: 'Clear Screen',
  runWorkflow: 'Run Workflow',
  newWorkflow: 'New Workflow',
  importWorkflow: 'Import Workflow',
  changeTheme: 'Change Theme',
  importTheme: 'Import Theme',
  changeMenuBarIcon: 'Change Menu Bar Icon',
  changeActivitySound: 'Change Activity Sound',
  resetCommandPalettePosition: 'Reset Command Palette Position',
  openSettings: 'Open Settings',
  openSettingsJson: 'Open Settings (JSON)',
  openKeyboardShortcutsJson: 'Open Keyboard Shortcuts (JSON)',
  showBuild: 'Show Build',
  quit: 'Quit Blind',
  quitAndEndShells: 'Quit and End Shells',
} as const

export type PaletteAction = keyof typeof paletteActionLabels

// How deep a result sits in the Command Palette's nested view: 0 at the top, 1 under a Session, 2 under a Tab.
export type PaletteLevel = 0 | 1 | 2

// The mark the Command Palette shows before a Session's, Tab's, Pane's or Workflow's name, by its kind.
const kindMarkers = { session: 'Ⓢ', tab: 'Ⓣ', pane: 'Ⓟ', workflow: 'Ⓦ' } as const

export type KindMarker = (typeof kindMarkers)[keyof typeof kindMarkers]

// One entry the Command Palette offers. `current` marks the Current Session, Current Tab or Current Pane, where the
// user already is, which the Command Palette lists and lets the user select but not choose. `activity` marks a Session,
// Tab or Pane with Activity. `hiddenTab` marks a Hidden Tab and its Panes. `level` is set in the nested view alone.
// `marker` is set while the commandPalette.kindMarkers setting shows them. `inEffect` marks the Theme, menu bar icon or
// Activity sound its setting puts in effect, whichever is previewed.
export type PaletteResult =
  | {
    type: 'session';
    sessionId: SessionId;
    label: string;
    closed: boolean;
    current: boolean;
    activity: boolean;
    level?: PaletteLevel;
    marker?: KindMarker;
  }
  | {
    type: 'tab';
    tabId: TabId;
    label: string;
    sessionLabel: string;
    current: boolean;
    activity: boolean;
    hiddenTab?: true;
    level?: PaletteLevel;
    marker?: KindMarker;
  }
  | {
    type: 'pane';
    paneId: PaneId;
    label: string;
    workingDirectory: string;
    sessionLabel: string;
    current: boolean;
    activity: boolean;
    hiddenTab?: true;
    level?: PaletteLevel;
    marker?: KindMarker;
  }
  | { type: 'action'; action: PaletteAction; label: string; level?: PaletteLevel }
  // A Theme, labelled with its name.
  | { type: 'theme'; name: string; label: string; inEffect: boolean }
  | { type: 'menuBarIcon'; icon: MenuBarIcon; label: string; inEffect: boolean }
  // An Activity sound, labelled with its name.
  | { type: 'activitySound'; sound: ActivitySound; label: string; inEffect: boolean }
  // A part of a Build, e.g. `Commit: 45e9d74`, with what choosing it copies.
  | { type: 'build'; label: string; copies: string }
  // A Workflow, labelled with its name, which choosing starts.
  | { type: 'workflow'; name: string; label: string; marker?: KindMarker }
  // A setting, labelled with its name, e.g. `pane.scrollBar`, with its value as shown and its description. `invalid`
  // marks one the settings file gets wrong, whose value is its default.
  | { type: 'setting'; name: string; label: string; value: string; description: string; invalid: boolean }
  // Why nothing can be chosen, e.g. why the settings can't be changed, which the Command Palette lists but never
  // chooses. `inEffect` marks one showing the value in effect.
  | { type: 'settingNotice'; label: string; inEffect?: boolean }
  // A value for the setting, which choosing sets in the settings file, labelled as the settings list shows it.
  | { type: 'settingValue'; setting: string; value: unknown; label: string; inEffect: boolean }

const menuBarIconLabels: Record<MenuBarIcon, string> = {
  monochrome: 'Monochrome',
  colour: 'Colour',
}

// What fixes a settings file the settings list can't edit, or removes a setting it can't empty.
const settingsFileFix = paletteActionLabels.openSettingsJson

// The app actions the menu bar icon's menu offers after the Open Sessions, in order. The Closed Sessions submenu
// follows newSession.
const menuBarActions = [
  'newSession',
  'openSettingsJson',
  'openKeyboardShortcutsJson',
  'quit',
  'quitAndEndShells',
] as const satisfies PaletteAction[]

export type MenuBarAction = (typeof menuBarActions)[number]

// A Session the menu bar icon's menu lists, under its label.
export interface MenuBarSession {
  sessionId: SessionId;
  label: string;
}

// What the menu bar icon's menu lists: the Open Sessions and the Closed Sessions apart, each in cycle order, then the
// app actions under their Command Palette labels.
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

// How many other Sessions a Session's Tab bar names by their Activity before it only says there are more.
const maximumActivityChips = 3

// The running program Claude Code shows as: it names its process `claude`, unless told not to set titles at all.
const claudeCodeProgram = 'claude'

// Claude Code starts its title with `✳`, or with `◐` and `◑` in turn while it works, which say nothing of the title.
function withoutStatusGlyph (title: string) {
  return title.replace(/^[✳◐◑] /u, '')
}

// How long a Pane's output must have been quiet before a Type Step types into it.
const quietBeforeTypingMilliseconds = 500

// How long a Step waits at most before its Workflow stops.
const workflowWaitLimitMilliseconds = 30_000

// A Workflow running in the Tab it started in, on the Step at `step`, counting from 0. While a Step waits: the Pane it
// waits on, when that Pane last printed, whether it has printed since the wait began, whether the wait also needs the
// Shell idle at its prompt, and how to cancel the wait's timers. `acting` while an Action Step's action runs.
interface WorkflowRun {
  workflow: Workflow;
  values: Record<string, string>;
  tabId: TabId;
  inNewTab: boolean;
  step: number;
  paneId: PaneId;
  lastOutputAt: number;
  printed: boolean;
  cancelQuietTimer?: () => void;
  cancelLimitTimer?: () => void;
  acting?: boolean;
}

// A commit's SHA as git abbreviates it, e.g. `45e9d74`.
function shortSha (commit: string) {
  return commit.slice(0, 7)
}

export interface CoreDependencies {
  shellHost: ShellHost;
  stateStore: StateStore;
  clock: Clock;
  homeDirectory: string;
  // The app's own Build.
  build: Build;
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
  // The Command Palette closed without a choice, ending any Theme preview and cancelling any Import it showed.
  paletteDismissed(): void;
  // Blind stopped being the active app, e.g. because another app was clicked.
  focusLost(): void;
  // Quitting asks for confirmation first when it deletes Sessions, or, while it ends the Shells, when Closed Sessions run
  // programs.
  quitRequested(): void;
  // Quits and ends every Shell, asking first when programs are running or Sessions are deleted.
  quitAndEndShellsRequested(): void;
  // Asked from outside, e.g. after a new copy of Blind is installed, so always confirmed, as quitting is.
  restartRequested(): void;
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
  // The Themes the Command Palette offers for a query: the built-in ones, the Default Theme first, then the Theme
  // files' by name.
  themeResults(query: string): PaletteResult[];
  // Puts the Theme in effect while the Command Palette lists the Themes: choosing a Theme keeps one, and dismissing the
  // palette restores the Theme from before.
  previewTheme(name: string): void;
  // The file picked to Import a Theme from, over the Session's window.
  themeImportPicked(sessionId: SessionId, source: ThemeSource): void;
  // Saves the Theme file the Command Palette shows. It joins the Themes once the themes folder is read again, and
  // changes neither the Theme in effect nor the theme setting.
  themeImportSaved(): void;
  // Every Workflow file in the workflows folder, read again whenever one changes.
  workflowFilesChanged(files: WorkflowFile[]): void;
  // The Workflows the Command Palette offers for a query, by name.
  workflowResults(query: string): PaletteResult[];
  // The value typed for the placeholder the Command Palette asked about. An empty value for a required placeholder asks
  // again. Once every value is in, the Workflow runs.
  workflowValueAnswered(value: string): void;
  // Runs the Workflow that asked whether to run in the Current Tab while its Current Pane runs a program.
  workflowConfirmed(): void;
  // The name typed for a new Workflow, over the Session's window. Creates its Workflow file, named after it in
  // snake_case, from an example, to be opened; a name that makes no file name, or clashes with a Workflow's name or a
  // file's, creates nothing and says why.
  newWorkflowNamed(sessionId: SessionId, name: string): void;
  // The file picked to Import a Workflow from, over the Session's window. Shows its Workflow, to be saved, or why the
  // Import was refused.
  workflowImportPicked(sessionId: SessionId, source: WorkflowSource): void;
  // Saves the Workflow file the Command Palette shows. It joins the Workflows once the workflows folder is read again.
  workflowImportSaved(): void;
  // The settings the Command Palette offers for a query, by name, in the schema's order.
  settingResults(query: string): PaletteResult[];
  // The values the Command Palette offers the setting for a query: those it's picked from, in the schema's order, the
  // one in effect marked.
  settingValueResults(setting: string, query: string): PaletteResult[];
  // The menu bar icons the Command Palette offers for a query, monochrome first.
  menuBarIconResults(query: string): PaletteResult[];
  // Like `previewTheme`, for the menu bar icon.
  previewMenuBarIcon(icon: MenuBarIcon): void;
  // The Activity sounds the Command Palette offers for a query, by name.
  activitySoundResults(query: string): PaletteResult[];
  // Plays the Activity sound the Command Palette's selection moved to, whatever the activity.ring setting says.
  previewActivitySound(sound: ActivitySound): void;
  // What the Command Palette lists for the Build, for a query: the app's version and commit, then Blind Spot's when its
  // commit differs. A Blind Spot that reports no Build adds nothing, as there would be nothing to copy.
  buildResults(query: string): PaletteResult[];
  // Opens an Unnamed Session with one Tab at the home directory and makes it the Current Session.
  newSession(): void;
  // Opens a Closed Session again as the Current Session, restoring it as Restore does. One closed through its last Tab
  // gets a fresh Tab at the home directory when the tab.startDirectory setting is home, and otherwise at its Root
  // directory, or the home directory without one.
  reopenSession(sessionId: SessionId): void;
  // Shows the app with the Session chosen from the menu bar icon's menu as the Current Session, reopening a Closed
  // Session first.
  menuBarSessionChosen(sessionId: SessionId): void;
  // Runs an app action chosen from the menu bar icon's menu; a new Session is shown even while the app is hidden.
  menuBarActionChosen(action: MenuBarAction): void;
  // Gives the Session a name, freeing its label number. A name another Session holds gets the smallest free number from
  // 2, e.g. `api 2`, so names stay unique; a blank name changes nothing.
  renameSession(sessionId: SessionId, name: string): void;
  // Makes the current Pane's working directory the Session's Root directory. An Unnamed Session is named after the
  // last segment of its path, as `renameSession` names it, even when it already had this Root directory.
  setSessionRoot(sessionId: SessionId): void;
  clearSessionRoot(sessionId: SessionId): void;
  // Makes an Open Session a Closed Session at once, stopping its Shells and keeping its Tabs and Panes for Restore.
  closeSession(sessionId: SessionId): void;
  // Deleting always asks for confirmation first.
  deleteRequested(sessionId: SessionId): void;
  // Removes the Session, Open or Closed, for good, with its scrollback, stopping its Shells.
  deleteConfirmed(sessionId: SessionId): void;
  // Both move the Current Session through the Open Sessions in cycle order, wrapping around.
  focusPreviousSession(): void;
  focusNextSession(): void;
  // Opens a Tab after the others and focuses it, in the directory the tab.startDirectory setting picks.
  newTab(sessionId: SessionId): void;
  // Focuses the shown Tab at a zero-based position among the shown Tabs, if there is one.
  focusTab(sessionId: SessionId, position: number): void;
  // Both wrap around between the first and last shown Tab, passing over the Hidden Tabs.
  focusPreviousTab(sessionId: SessionId): void;
  focusNextTab(sessionId: SessionId): void;
  // Fixes the Tab's title until it's cleared; a blank title clears it.
  renameTab(tabId: TabId, title: string): void;
  // The Tab's title follows its focused Pane again.
  clearTabTitle(tabId: TabId): void;
  // Makes the Session's focused Tab a Hidden Tab, focusing the shown Tab that takes its place, or the new last shown
  // Tab. The Session's only shown Tab stays shown.
  hideTab(sessionId: SessionId): void;
  // Splits the focused Pane in two, starting the new half's Shell in the directory the pane.startDirectory setting
  // picks, and focuses it.
  splitPane(sessionId: SessionId, direction: SplitDirection): void;
  // Closes the focused Pane and stops its Shell, following the same chain as the Shell exiting. A Pane whose Shell runs a
  // program asks for confirmation first.
  closePane(sessionId: SessionId): void;
  // Closes the Pane and stops its Shell, as `closePane` does without asking.
  closePaneConfirmed(paneId: PaneId): void;
  // Both move through the focused Tab's Panes in layout order, wrapping around between the first and last.
  focusPreviousPane(sessionId: SessionId): void;
  focusNextPane(sessionId: SessionId): void;
  // Moves to the Pane across the focused Pane's edge, if there is one.
  focusPaneInDirection(sessionId: SessionId, direction: FocusDirection): void;
  // Runs the action the key is bound to on the Session whose window it was pressed in, answering whether one was, so
  // the Pane's terminal gets the key only when none was. Cmd and the key left of 1 always work the Session Switcher.
  keyPressed(sessionId: SessionId, keyPress: KeyPress): boolean;
  // Cmd and the key left of 1 were pressed, `backwards` with Shift, as keyPressed takes them, for a press caught before
  // it reached a window's key events. It works the Session Switcher on the Current Session.
  sessionCycleKeyPressed(options: { backwards: boolean }): void;
  // Cmd was let go, which makes the Session the Session Switcher highlights the Current Session.
  cmdReleased(): void;
  // Focuses a Pane within its Tab, e.g. because it was clicked.
  focusPane(paneId: PaneId): void;
  // The title the Tab was renamed to, or else the focused Pane's running program, or its working directory's folder name
  // while the Shell is idle.
  tabTitle(tabId: TabId): string | undefined;
  // The Session's name, or for an Unnamed Session `Session N (<dir>)` with the focused Pane's working directory.
  sessionLabel(sessionId: SessionId): string | undefined;
  // The Session's name, or for an Unnamed Session `Session N` alone, as the Tab bar shows it.
  shortSessionLabel(sessionId: SessionId): string | undefined;
  // Every Session, Open or Closed, in the order cycling follows: Unnamed Sessions after the named ones.
  sessionsInCycleOrder(): Session[];
  menuBar(): MenuBar;
  // What the Command Palette offers for a query: every Session, Open and Closed, the Tabs and Panes of Open Sessions,
  // and every app action. `ss `, `tt ` and `pp ` narrow it to Sessions, Tabs or Panes.
  paletteResults(query: string): PaletteResult[];
  // Jumps to a Session, Tab or Pane, making its Session the Current Session with the Tab or Pane focused and reopening a
  // Closed Session first; or runs an app action on the Current Session; or copies what a part of the Build holds.
  choosePaletteResult(result: PaletteResult): void;
  // Where each of the Tab's Panes sits, in layout order.
  paneRects(tabId: TabId): PaneRect[];
  // A Pane's terminal reported its serialized scrollback, which is kept up to its last lines, as many as the scrollback
  // lines setting says, and stamped with the clock's time.
  scrollbackChanged(paneId: PaneId, scrollback: string): void;
  // The Pane's saved scrollback, for its terminal to replay when it opens.
  scrollback(paneId: PaneId): SavedScrollback | undefined;
  // What Cmd+clicking a link in the Pane's terminal opens: a relative path is taken from the Pane's working directory.
  // Absent for an unknown Pane.
  linkTarget(paneId: PaneId, text: string): LinkTarget | undefined;
  // A program in the Pane sent a desktop notification, OSC 9, 99 or 777, raising Activity on it.
  notificationReceived(paneId: PaneId): void;
  // A program in the Pane reported one of its status records, OSC 7501: one blocked, done or in error raises Activity on
  // the Pane.
  programStatusReported(paneId: PaneId, report: ProgramStatusReport): void;
  // Whether any of the Tab's Panes has Activity.
  tabHasActivity(tabId: TabId): boolean;
  // How many of the Session's Hidden Tabs have Activity, which the Tab bar shows after its shown Tabs while there are any.
  hiddenTabsWithActivity(sessionId: SessionId): number;
  // Whether the dot on the Session's label in the Tab bar shows: while the Session has Activity, unless it's a Closed
  // Session, whose Activity shows only in the Activity Sidebar.
  sessionShowsActivity(sessionId: SessionId): boolean;
  // What the Session's Tab bar shows after its label: the other Sessions with Activity in cycle order, by their Tab bar
  // labels, up to three of them; past three, a single `3+`.
  activityChips(sessionId: SessionId): string[];
  // What the Activity Sidebar lists: the Panes with Activity across every Open Session, under their Sessions.
  activitySidebarRows(): ActivitySidebarRow[];
  // Jumps to the Pane a row of the Activity Sidebar stands for, as the Command Palette does, clearing its Activity.
  activitySidebarPaneChosen(paneId: PaneId): void;
  onEffect(listener: (effect: Effect) => void): void;
  onStateChange(listener: (state: CoreState) => void): void;
}

// A Step as an Import shows it, by its number from 1.
function shownStep (step: Step, index: number): ShownStep {
  const number = index + 1
  if ('type' in step) return { number, kind: 'Type', text: step.type }
  const label = paletteActionLabels[step.action]
  return { number, kind: 'Action', text: 'text' in step && step.text !== undefined ? `${label} › ${step.text}` : label }
}

// The Import as the Command Palette shows it.
function shownWorkflowImport (workflowImport: ReadyWorkflowImport | RefusedWorkflowImport): ShownWorkflowImport {
  if (workflowImport.type === 'refused') return workflowImport
  const { workflow, fileName } = workflowImport
  return { type: 'ready', name: workflow.name, fileName, steps: workflow.steps.map(shownStep) }
}

export function createCore ({ shellHost, stateStore, clock, homeDirectory, build }: CoreDependencies): Core {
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
  // The Panes whose Shell is running: started, or kept running from before the app last quit, and neither stopped nor
  // exited. Not part of the snapshot: the ShellHost says which Shells outlived the app.
  const runningShells = new Set<PaneId>()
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
  // The name of the Theme browsed to in the Command Palette, in effect until the palette closes; absent otherwise.
  let previewedTheme: string | undefined
  // The Theme file an Import shows in the Command Palette, to be saved; absent otherwise.
  let themeImportToSave: ReadyThemeImport | undefined
  // The icon the menu bar was last told to show.
  let appliedMenuBarIcon = defaultSettings.menuBarIcon
  // The menu bar icon browsed to in the Command Palette, in effect until the palette closes; absent otherwise.
  let previewedMenuBarIcon: MenuBarIcon | undefined
  // The Workflows the workflows folder holds, by name, as last read.
  let workflows: Workflow[] = []
  // Every file the workflows folder holds, valid or not, as last read, which a new Workflow file is checked against.
  let workflowFiles: WorkflowFile[] = []
  // The Workflow file the Command Palette shows an Import making, to be saved.
  let workflowImportToSave: ReadyWorkflowImport | undefined
  // The Workflows running, each in its own Tab.
  let workflowRuns: WorkflowRun[] = []
  // The Workflow starting while the Command Palette asks for its values, in the Session the user started it in, with
  // the values given so far; absent otherwise.
  let workflowStart: { workflow: Workflow; sessionId: SessionId; values: Record<string, string> } | undefined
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
  const effectListeners: ((effect: Effect) => void)[] = []
  const stateListeners: ((state: CoreState) => void)[] = []
  let lastId = 0

  function nextId (kind: 'session' | 'tab' | 'pane') {
    lastId += 1
    return `${kind}-${lastId}`
  }

  function emit (effect: Effect) {
    for (const listener of effectListeners) listener(effect)
  }

  // Absent for no name.
  function findTheme (name: string | undefined) {
    return themes.find((theme) => theme.name === name)
  }

  // The Theme being previewed, or else the one the theme setting puts in effect. A previewed Theme whose file went is
  // passed over.
  function themeInEffect () {
    return findTheme(previewedTheme) ?? themeOfSetting()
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

  // Ends any preview, keeping the Theme chosen and setting the theme setting to it. A Theme whose file went since it
  // was listed leaves the setting as it was.
  function chooseTheme (name: string) {
    previewedTheme = undefined
    if (!findTheme(name)) return applyThemeInEffect()
    settings = { ...settings, theme: name }
    themeSettingRejected = false
    applyThemeInEffect()
    writeSetting('theme', name)
  }

  // Ends any preview, keeping the icon chosen and setting the menuBarIcon setting to it.
  function chooseMenuBarIcon (icon: MenuBarIcon) {
    previewedMenuBarIcon = undefined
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

  // Noting the settings the file got wrong, and whether the theme setting names no Theme loaded.
  function takeSettings (parsed: ParsedSettings) {
    settings = parsed.settings
    rejectedSettings = parsed.rejected
    themeSettingRejected = parsed.rejected.includes('theme')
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

  // Compared by value: reading the Theme files again makes new Themes of unchanged ones.
  function applyThemeInEffect () {
    const theme = themeInEffect()
    if (JSON.stringify(theme) === JSON.stringify(appliedTheme)) return
    appliedTheme = theme
    emit({ type: 'applyTheme', theme })
  }

  // The icon being previewed, or else the one the menuBarIcon setting names.
  function applyMenuBarIconInEffect () {
    const icon = previewedMenuBarIcon ?? settings.menuBarIcon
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
    stopWorkflowsWithNoPane()
    save()
    for (const listener of stateListeners) listener(state)
  }

  // Tells the state listeners, as a change of state does, without saving: Activity isn't part of the snapshot.
  function setActivity (next: Record<PaneId, PaneActivity>) {
    activity = next
    for (const listener of stateListeners) listener(state)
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

  // Only a Pane whose Shell is running, in an Open or a Closed Session, and that isn't the Current Pane gets Activity: a
  // stopped Shell can still report on its way out.
  function canRaiseActivity (paneId: PaneId) {
    return runningShells.has(paneId) && findSessionWithPane(paneId) !== undefined && paneId !== currentPaneId()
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
  // deleted. Closing its Session keeps it.
  function dropSettledActivity () {
    const currentPane = currentPaneId()
    const panes = new Set(state.sessions.flatMap(paneIdsOf))
    const kept = Object.entries(activity).filter(([paneId]) => paneId !== currentPane && panes.has(paneId))
    if (kept.length < Object.keys(activity).length) activity = Object.fromEntries(kept)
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
    return state.sessions.find((session) => session.tabs.some((tab) => hasPane(tab, paneId)))
  }

  function findPane (paneId: PaneId) {
    return panesIn(state).find((pane) => pane.id === paneId)
  }

  // Runs `act` on the Session's focused Tab, as the app actions on the Current Tab do; nothing without one.
  function withFocusedTabOf (sessionId: SessionId, act: (tab: Tab) => void) {
    const tab = focusedTabOf(sessionId)
    if (tab) act(tab)
  }

  function sessionOfTab (tabId: TabId) {
    return state.sessions.find((session) => session.tabs.some((tab) => tab.id === tabId))
  }

  function focusPaneBy (tab: Tab, offset: number) {
    updateTab(tab.id, (tab) => {
      const count = tab.panes.length
      const position = tab.panes.findIndex((pane) => pane.id === tab.focusedPaneId)
      return withFocusedPane(tab, tab.panes[(position + offset + count) % count].id)
    })
  }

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

  // Closes the Tab's focused Pane, asking first when it runs a program.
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

  // A blank name changes nothing.
  function renameSessionTo (sessionId: SessionId, name: string) {
    const trimmed = name.trim()
    if (trimmed === '') return
    updateSession(sessionId, (session) => withName(session, trimmed))
  }

  // What Rename Session offers: the folder name of the directory of the Tab's focused Pane, made unique.
  function sessionNameSuggestionOf (tab: Tab, sessionId: SessionId) {
    return uniqueName(folderName(focusedPane(tab).workingDirectory), sessionId)
  }

  // A blank title clears the Tab's title.
  function renameTabTo (tabId: TabId, title: string) {
    const trimmed = title.trim()
    updateTab(tabId, (tab) => {
      if (trimmed === '') return clearTitle(tab)
      return trimmed === tab.title ? tab : { ...tab, title: trimmed }
    })
  }

  // Clears the screen of the Tab's focused Pane into its scrollback. Its saved scrollback stays for Restore.
  function clearScreenOf (tab: Tab) {
    const session = sessionOfTab(tab.id)
    if (session) emit({ type: 'clearScreen', sessionId: session.id, paneId: tab.focusedPaneId })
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

  // Runs the shell setting's program, so a change to it reaches only the Shells started after it.
  function startShell ({ id, workingDirectory }: Pane) {
    shellHost.start(id, { workingDirectory, shell: settings.shell.program })
    runningShells.add(id)
  }

  function stopShell (paneId: PaneId) {
    shellHost.stop(paneId)
    runningShells.delete(paneId)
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
      tabs: session.tabs.map((tab) => ({
        ...tab,
        panes: tab.panes.map((pane) => {
          if (runningShells.has(pane.id)) return pane
          const { runningProgram: _stopped, programTitle: _gone, ...fresh } = pane
          startShell(fresh)
          return fresh
        }),
      })),
    }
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
    for (const { missed } of fromBefore) missed.forEach(paneReported)
    takingMissedReports = false
  }

  // Shells still running from before the app quit that no saved Pane has are ended, having nowhere to show.
  function endShellsWithNoPane () {
    for (const { paneId, exited } of shellHost.shellsFromBefore()) {
      if (!exited && !runningShells.has(paneId)) shellHost.stop(paneId)
    }
  }

  function paneReported (report: PaneReport) {
    if (report.type === 'notification') return core.notificationReceived(report.paneId)
    if (report.type === 'programStatus') return core.programStatusReported(report.paneId, report.report)
    shellEventReceived(report)
  }

  // Whatever held the Shells is gone, and every Shell with it. Every Pane stays: the Open Sessions' get fresh Shells,
  // and the Closed Sessions' get theirs when they're opened again.
  function shellsLost () {
    runningShells.clear()
    setState({
      ...state,
      sessions: state.sessions.map((session) => (session.status === 'open' ? restartShells(session) : session)),
    })
    emit({ type: 'shellsLost' })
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

  // Moves through the shown Tabs, passing over the Hidden Tabs.
  function focusTabBy (sessionId: SessionId, offset: number) {
    updateSession(sessionId, (session) => {
      const shown = shownTabs(session.tabs)
      const count = shown.length
      if (count === 0) return session
      const position = shown.findIndex((tab) => tab.id === session.focusedTabId)
      return { ...session, focusedTabId: shown[(position + offset + count) % count].id }
    })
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
      if (runningShells.has(paneId)) stopShell(paneId)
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
      if (runningShells.has(paneId)) stopShell(paneId)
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
    const named = (sessions: Session[]) =>
      sessions.toSorted(compareInCycleOrder).map((session) => ({ label: labelOf(session), programs: programsOf(session) }))
    const running = named(
      state.sessions.filter(
        (session) => !deleted.includes(session) && (andEndShells || session.status === 'closed')
      )
    ).filter((session) => session.programs.length > 0)
    const lists = {
      ...(deleted.length > 0 ? { deleted: named(deleted) } : {}),
      ...(endShells && running.length > 0 ? { [andEndShells ? 'running' : 'runningClosed']: running } : {}),
    }
    const options = endShells ? { endShells: true as const } : {}
    if (!restart && Object.keys(lists).length === 0) return emit({ type: 'saveForQuit', ...options })
    if (state.currentSessionId !== undefined) showAppIfHidden()
    emit({ type: 'confirmQuit', ...(restart ? { restart } : {}), ...options, ...lists })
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

  // Consecutive presses keep the order from the first one, so that marking each Session as used on the way doesn't
  // re-sort the `recent` order under them. Each Session swapped in shows the Session Banner in the banner cycle mode.
  function focusSessionBy (offset: number) {
    const order = cycleStreak ?? sessionsInCycleOrder().map((session) => session.id)
    const open = order.filter((sessionId) => findSession(sessionId)?.status === 'open')
    if (open.length < 2) return
    const position = open.indexOf(state.currentSessionId!)
    const sessionId = open[(position + offset + open.length) % open.length]
    makeCurrent(sessionId)
    if (appShown && settings.session.cycleMode === 'banner') emit({ type: 'showSessionBanner', sessionId })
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
      emit({ type: 'closePalette', sessionId: state.currentSessionId! })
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
    emit({ type: 'showSessionSwitcher', sessionId: state.currentSessionId!, view })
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
    if (drawn) emit({ type: 'hideSessionSwitcher', sessionId: state.currentSessionId! })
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

  // Marked as the commandPalette.kindMarkers setting says, unless listed on their own, as Run Workflow lists them.
  function workflowResults ({ marked = true } = {}): PaletteResult[] {
    return workflows.map((workflow) => ({
      type: 'workflow',
      name: workflow.name,
      label: workflow.name,
      ...(marked ? markerOf('workflow') : {}),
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
    'tt ': (search) => searchResults(tabResults(tabsInScope(settings.commandPalette.tabSearchScope)), search),
    'pp ': (search) => searchResults(paneResults(tabsInScope(settings.commandPalette.paneSearchScope)), search),
    'wf ': (search) => searchResults(workflowResults(), search),
  }

  // Every Session, each Open Session followed by its Tabs and each Tab by its Panes, then every app action, each at its
  // level.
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

  // The results that match the query, in the order they're offered.
  function searchPalette (query: string) {
    if (query === '' && settings.commandPalette.nesting === 'nested') return nestedResults()
    if (query === '' && settings.commandPalette.nesting === 'hidden') return [...sessionResults(), ...actionResults()]
    const prefix = Object.keys(paletteScopes).find((candidate) => query.startsWith(candidate))
    if (prefix) return paletteScopes[prefix](query.slice(prefix.length))
    return searchResults(
      [...sessionResults(), ...tabResults(), ...paneResults(), ...workflowResults(), ...actionResults()],
      query
    )
  }

  function reopenSession (sessionId: SessionId) {
    if (findSession(sessionId)?.status !== 'closed') return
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

  // Quit and End Shells is left out while quitting ends the Shells anyway, and Run Workflow while there's no Workflow.
  function offeredActions<Action extends PaletteAction> (actions: readonly Action[]) {
    return actions.filter((action) => {
      if (action === 'quitAndEndShells') return settings.shell.onQuit === 'keepRunning'
      if (action === 'runWorkflow') return workflows.length > 0
      return true
    })
  }

  // A Closed Session's layout never changes while it's closed: a Pane whose Shell exits stays, for a fresh Shell when
  // it's reopened. A stopped Shell's Pane has already gone.
  function shellExited (paneId: PaneId) {
    const wasRunning = runningShells.delete(paneId)
    if (wasRunning && findSessionWithPane(paneId)?.status === 'open') removePaneFromSession(paneId)
  }

  // A Closed Session's Shells keep running and reporting as an Open Session's do. A stopped Shell can still report on
  // its way out, which changes nothing.
  function shellEventReceived (event: ShellEvent) {
    if (event.type === 'shellsLost') return shellsLost()
    if (event.type === 'shellExited') return shellExited(event.paneId)
    if (!runningShells.has(event.paneId)) return
    if (event.type === 'output') return workflowPaneOutput(event.paneId)
    if (event.type === 'workingDirectoryChanged') {
      updatePane(event.paneId, (pane) => ({ ...pane, workingDirectory: event.workingDirectory }))
    }
    // The Program Title belongs to the program that set it.
    if (event.type === 'runningProgramChanged') {
      updatePane(event.paneId, ({ programTitle: _stopped, ...pane }) => ({
        ...pane,
        runningProgram: event.runningProgram,
      }))
      workflowRuns.filter((run) => run.paneId === event.paneId).forEach(checkWorkflowWait)
    }
    // A title set while the Shell is idle is the Shell's own, such as a prompt theme's, not a program's. Claude Code
    // sets its title again each time its status glyph turns, which changes nothing here.
    if (event.type === 'titleChanged') {
      const pane = findPane(event.paneId)
      const programTitle = withoutStatusGlyph(event.title) || undefined
      if (pane?.runningProgram === undefined || programTitle === pane.programTitle) return
      updatePane(event.paneId, ({ programTitle: _replaced, ...unchanged }) =>
        programTitle === undefined ? unchanged : { ...unchanged, programTitle }
      )
      workflowRuns.filter((run) => run.paneId === event.paneId).forEach(checkWorkflowWait)
    }
  }

  shellHost.subscribe(shellEventReceived)

  // A Workflow whose file went since it was listed starts nothing.
  function startWorkflow (name: string) {
    const workflow = workflows.find((candidate) => candidate.name === name)
    const sessionId = state.currentSessionId
    if (!workflow || sessionId === undefined) return
    workflowStart = { workflow, sessionId, values: {} }
    askNextWorkflowValue()
  }

  // Asks for the first placeholder still without a value; with every value in, runs the Workflow.
  function askNextWorkflowValue () {
    if (!workflowStart) return
    const { workflow, sessionId, values } = workflowStart
    const next = placeholdersOf(workflow).find(({ name }) => !Object.hasOwn(values, name))
    if (next) {
      return emit({ type: 'askWorkflowValue', sessionId, workflow: workflow.name, placeholder: next.name, optional: next.optional })
    }
    workflowStart = undefined
    runWorkflow(workflow, values)
  }

  // Starts the Workflow with its values filled in: in a new Tab, opened as New Tab opens one, or in the Current Tab, as
  // the workflow.tab setting says, asking first when the Current Pane runs a program.
  function runWorkflow (workflow: Workflow, values: Record<string, string>) {
    const sessionId = state.currentSessionId
    if (sessionId === undefined) return
    const inNewTab = settings.workflow.tab === 'new'
    if (inNewTab) core.newTab(sessionId)
    const tab = focusedTabOf(sessionId)
    if (!tab) return
    if (inNewTab) return runWorkflowIn(tab, workflow, values, true)
    const program = programRunningIn(focusedPane(tab))
    if (program === undefined) return runWorkflowIn(tab, workflow, values, false)
    workflowToConfirm = { workflow, tabId: tab.id, values }
    emit({ type: 'confirmWorkflow', workflow: workflow.name, program })
  }

  function runWorkflowIn (tab: Tab, workflow: Workflow, values: Record<string, string>, inNewTab: boolean) {
    const run: WorkflowRun = {
      workflow,
      values,
      tabId: tab.id,
      inNewTab,
      step: 0,
      paneId: tab.focusedPaneId,
      lastOutputAt: clock.now(),
      printed: false,
    }
    workflowRuns.push(run)
    beginWorkflowStep(run)
  }

  // The Step waits on its Tab's focused Pane, for 30 seconds at most. With no Step left, the Workflow is done.
  function beginWorkflowStep (run: WorkflowRun) {
    const tab = findTab(run.tabId)
    if (!tab || run.step >= run.workflow.steps.length) return endWorkflowRun(run)
    run.paneId = tab.focusedPaneId
    if (hasLostItsPane(run)) return endWorkflowRun(run)
    run.lastOutputAt = clock.now()
    run.printed = false
    run.cancelLimitTimer = clock.after(workflowWaitLimitMilliseconds, () => workflowTimedOut(run))
    checkWorkflowWait(run)
  }

  // A Type Step types once its Pane's output has been quiet for 500 ms; the first in a new Tab also waits for the Shell
  // to be idle at its prompt: to have printed, and to run no program. An Action Step runs at once, but Rename Tab with
  // no text waits until it would suggest the Program Title of the Pane waited on, then takes that one.
  function checkWorkflowWait (run: WorkflowRun) {
    run.cancelQuietTimer?.()
    run.cancelQuietTimer = undefined
    const pane = findPane(run.paneId)
    const tab = findTab(run.tabId)
    if (!pane || !tab) return endWorkflowRun(run)
    const step = run.workflow.steps[run.step]
    if ('action' in step) {
      const takesProgramTitle = step.action === 'renameTab' && step.text === undefined
      const text = takesProgramTitle ? programTitleSuggestedFrom(pane) : filledInTextOf(step, run.values)
      if (takesProgramTitle && text === undefined) return
      return takeWorkflowStep(run, () => actionStepRunners[step.action](tab, text))
    }
    const awaitsPrompt = run.inNewTab && run.step === 0
    if (awaitsPrompt && (!run.printed || pane.runningProgram !== undefined)) return
    const quietFor = clock.now() - run.lastOutputAt
    if (quietFor < quietBeforeTypingMilliseconds) {
      run.cancelQuietTimer = clock.after(quietBeforeTypingMilliseconds - quietFor, () => checkWorkflowWait(run))
      return
    }
    takeWorkflowStep(run, () => shellHost.write(run.paneId, `${fillIn(step.type, run.values)}\r`))
  }

  // Takes the Step, then begins the next. A Pane the Step's action closes stops nothing while the action runs: the next
  // Step waits on the Tab's focused Pane then.
  function takeWorkflowStep (run: WorkflowRun, take: () => void) {
    run.cancelLimitTimer?.()
    run.acting = true
    take()
    run.acting = false
    run.step += 1
    beginWorkflowStep(run)
  }

  // The Action Step's text, values filled in; undefined when it gives none.
  function filledInTextOf (step: ActionStep, values: Record<string, string>) {
    return 'text' in step && step.text !== undefined ? fillIn(step.text, values) : undefined
  }

  function workflowPaneOutput (paneId: PaneId) {
    for (const run of workflowRuns.filter((candidate) => candidate.paneId === paneId)) {
      run.lastOutputAt = clock.now()
      run.printed = true
      checkWorkflowWait(run)
    }
  }

  // Told over the window the user is looking at, wherever the Workflow's Tab is.
  function workflowTimedOut (run: WorkflowRun) {
    endWorkflowRun(run)
    const sessionId = state.currentSessionId
    if (sessionId !== undefined) {
      emit({ type: 'workflowStopped', sessionId, workflow: run.workflow.name, step: run.step + 1 })
    }
  }

  function endWorkflowRun (run: WorkflowRun) {
    run.cancelQuietTimer?.()
    run.cancelLimitTimer?.()
    workflowRuns = workflowRuns.filter((candidate) => candidate !== run)
  }

  // A Workflow whose Tab, or the Pane it waits on, has closed stops, as does one whose Session has closed: no window
  // shows its Panes then, so they report no output to wait on.
  function stopWorkflowsWithNoPane () {
    for (const run of workflowRuns) {
      if (!run.acting && hasLostItsPane(run)) endWorkflowRun(run)
    }
  }

  function hasLostItsPane (run: WorkflowRun) {
    return !findPane(run.paneId) || findSessionWithPane(run.paneId)?.status !== 'open' || !findTab(run.tabId)
  }

  // The app actions an Action Step runs, on the Workflow's own Tab as if it were the Current Tab. One that asks for text
  // takes the text given, or else its suggestion, without asking.
  const actionStepRunners: Record<ActionStepAction, (tab: Tab, text?: string) => void> = {
    renameSession: (tab, text) => {
      const session = sessionOfTab(tab.id)
      if (session) renameSessionTo(session.id, text ?? sessionNameSuggestionOf(tab, session.id))
    },
    renameTab: (tab, text) => renameTabTo(tab.id, text ?? renameSuggestionOf(tab)),
    setSessionRoot: setSessionRootFrom,
    clearSessionRoot: (tab) => {
      const session = sessionOfTab(tab.id)
      if (session) clearSessionRootOf(session.id)
    },
    clearTabTitle: (tab) => updateTab(tab.id, clearTitle),
    hideTab: hideTabNow,
    splitPaneVertically: (tab) => splitPaneIn(tab, 'vertical'),
    splitPaneHorizontally: (tab) => splitPaneIn(tab, 'horizontal'),
    closePane: closeFocusedPaneOf,
    nextPane: (tab) => focusPaneBy(tab, 1),
    previousPane: (tab) => focusPaneBy(tab, -1),
    focusPaneLeft: (tab) => focusPaneTowards(tab, 'left'),
    focusPaneRight: (tab) => focusPaneTowards(tab, 'right'),
    focusPaneUp: (tab) => focusPaneTowards(tab, 'up'),
    focusPaneDown: (tab) => focusPaneTowards(tab, 'down'),
    clearScreen: clearScreenOf,
  }

  // The app actions on the Current Session, by the core's own commands.
  const sessionActions: Record<
    Exclude<
      PaletteAction,
      'newSession' | 'resetCommandPalettePosition' | 'openSettingsJson' | 'openKeyboardShortcutsJson' | 'quit' | 'quitAndEndShells'
    >,
    (sessionId: SessionId) => void
  > = {
    renameSession: (sessionId) =>
      withFocusedTabOf(sessionId, (tab) =>
        emit({ type: 'askSessionName', sessionId, suggestion: sessionNameSuggestionOf(tab, sessionId) })
      ),
    setSessionRoot: (sessionId) => core.setSessionRoot(sessionId),
    clearSessionRoot: (sessionId) => core.clearSessionRoot(sessionId),
    closeSession: (sessionId) => core.closeSession(sessionId),
    deleteSession: (sessionId) => core.deleteRequested(sessionId),
    newTab: (sessionId) => core.newTab(sessionId),
    renameTab: (sessionId) => {
      const tab = focusedTabOf(sessionId)
      if (tab) emit({ type: 'askTabTitle', sessionId, tabId: tab.id, suggestion: renameSuggestionOf(tab) })
    },
    clearTabTitle: (sessionId) => {
      const tab = focusedTabOf(sessionId)
      if (tab) core.clearTabTitle(tab.id)
    },
    hideTab: (sessionId) => core.hideTab(sessionId),
    splitPaneVertically: (sessionId) => core.splitPane(sessionId, 'vertical'),
    splitPaneHorizontally: (sessionId) => core.splitPane(sessionId, 'horizontal'),
    closePane: (sessionId) => core.closePane(sessionId),
    nextSession: () => core.focusNextSession(),
    previousSession: () => core.focusPreviousSession(),
    nextTab: (sessionId) => core.focusNextTab(sessionId),
    previousTab: (sessionId) => core.focusPreviousTab(sessionId),
    nextPane: (sessionId) => core.focusNextPane(sessionId),
    previousPane: (sessionId) => core.focusPreviousPane(sessionId),
    focusPaneLeft: (sessionId) => core.focusPaneInDirection(sessionId, 'left'),
    focusPaneRight: (sessionId) => core.focusPaneInDirection(sessionId, 'right'),
    focusPaneUp: (sessionId) => core.focusPaneInDirection(sessionId, 'up'),
    focusPaneDown: (sessionId) => core.focusPaneInDirection(sessionId, 'down'),
    toggleActivitySidebar: (sessionId) => emit({ type: 'toggleActivitySidebar', sessionId }),
    findInPane: (sessionId) => {
      const tab = focusedTabOf(sessionId)
      if (tab) emit({ type: 'findInPane', sessionId, paneId: tab.focusedPaneId })
    },
    clearScreen: (sessionId) => withFocusedTabOf(sessionId, clearScreenOf),
    changeTheme: (sessionId) => emit({ type: 'pickTheme', sessionId }),
    importTheme: (sessionId) => emit({ type: 'pickThemeImport', sessionId }),
    changeMenuBarIcon: (sessionId) => emit({ type: 'pickMenuBarIcon', sessionId }),
    changeActivitySound: (sessionId) => emit({ type: 'pickActivitySound', sessionId }),
    openSettings: (sessionId) => emit({ type: 'pickSetting', sessionId }),
    showBuild: (sessionId) => emit({ type: 'pickBuild', sessionId }),
    runWorkflow: (sessionId) => {
      if (workflows.length > 0) emit({ type: 'pickWorkflow', sessionId })
    },
    newWorkflow: (sessionId) => emit({ type: 'askWorkflowName', sessionId }),
    importWorkflow: (sessionId) => emit({ type: 'pickWorkflowImport', sessionId }),
  }

  // Without a Session, only the actions that don't act on one run.
  function runAction (action: BoundAction | PaletteAction, sessionId: SessionId | undefined) {
    if (action === 'newSession') return core.newSession()
    if (action === 'resetCommandPalettePosition') return emit({ type: 'resetPalettePosition' })
    if (action === 'openSettingsJson') return emit({ type: 'openSettingsFile' })
    if (action === 'openKeyboardShortcutsJson') return emit({ type: 'openKeyboardShortcutsFile' })
    if (action === 'quit') return core.quitRequested()
    if (action === 'quitAndEndShells') return core.quitAndEndShellsRequested()
    if (sessionId === undefined) return
    if (action === 'openCommandPalette') return emit({ type: 'openPalette', sessionId })
    if (action === 'copy' || action === 'paste') return emit({ type: action, sessionId })
    if (action.startsWith('focusTab')) return core.focusTab(sessionId, Number(action.slice('focusTab'.length)) - 1)
    sessionActions[action as keyof typeof sessionActions](sessionId)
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
    paletteDismissed: command(() => {
      workflowStart = undefined
      workflowImportToSave = undefined
      themeImportToSave = undefined
      previewedTheme = undefined
      previewedMenuBarIcon = undefined
      applyChoicesInEffect()
    }),
    focusLost: command(() => {
      closeSessionSwitcher()
      if (!appShown) return
      appShown = false
      emit({ type: 'hideApp' })
    }),
    quitRequested: command(() => confirmQuit({})),
    quitAndEndShellsRequested: command(() => confirmQuit({ andEndShells: true })),
    restartRequested: command(() => confirmQuit({ restart: true })),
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
      workflowFiles = files
      if (loaded.rejected.length > 0) emit({ type: 'workflowsRejected', rejected: loaded.rejected })
    }),
    workflowResults: (query) => searchResults(workflowResults({ marked: false }), query),
    workflowValueAnswered: command((value) => {
      if (!workflowStart) return
      const next = placeholdersOf(workflowStart.workflow).find(({ name }) => !Object.hasOwn(workflowStart!.values, name))
      if (next && (value !== '' || next.optional)) {
        workflowStart = { ...workflowStart, values: { ...workflowStart.values, [next.name]: value } }
      }
      askNextWorkflowValue()
    }),
    // A Tab closed meanwhile runs nothing.
    workflowConfirmed: command(() => {
      const confirmed = workflowToConfirm
      workflowToConfirm = undefined
      const tab = confirmed && findTab(confirmed.tabId)
      if (tab) runWorkflowIn(tab, confirmed.workflow, confirmed.values, false)
    }),
    newWorkflowNamed: command((sessionId, name) => {
      const made = newWorkflowFileFor(name, workflowFiles)
      if (made.type === 'refused') return emit({ ...made, type: 'workflowNotCreated', sessionId, name })
      emit({ type: 'createWorkflowFile', fileName: made.fileName, text: made.text })
    }),
    workflowImportPicked: command((sessionId, source) => {
      const workflowImport = importWorkflow(source, workflowFiles)
      workflowImportToSave = workflowImport.type === 'ready' ? workflowImport : undefined
      emit({ type: 'showWorkflowImport', sessionId, workflowImport: shownWorkflowImport(workflowImport) })
    }),
    workflowImportSaved: command(() => {
      if (!workflowImportToSave) return
      const { fileName, text } = workflowImportToSave
      workflowImportToSave = undefined
      emit({ type: 'writeWorkflowFile', fileName, text })
    }),
    themeImportPicked: command((sessionId, source) => {
      const themeImport = importTheme(source, themeImportTarget)
      themeImportToSave = themeImport.type === 'ready' ? themeImport : undefined
      emit({ type: 'showThemeImport', sessionId, themeImport })
    }),
    themeImportSaved: command(() => {
      if (!themeImportToSave) return
      const { fileName, text } = themeImportToSave
      themeImportToSave = undefined
      emit({ type: 'writeThemeFile', fileName, text })
    }),
    newSession: command(() => {
      addSession()
      emit({ type: 'showSession', sessionId: state.currentSessionId! })
    }),
    reopenSession: command(reopenSession),
    menuBarSessionChosen: command((sessionId) => {
      if (!findSession(sessionId)) return
      jumpToSession(sessionId)
      showAppIfHidden()
    }),
    menuBarActionChosen: command((action) => {
      if (action !== 'newSession') return runAction(action, undefined)
      addSession()
      if (appShown) return emit({ type: 'showSession', sessionId: state.currentSessionId! })
      appShown = true
      emit({ type: 'showApp', sessionId: state.currentSessionId! })
    }),
    renameSession: command(renameSessionTo),
    setSessionRoot: command((sessionId) => withFocusedTabOf(sessionId, setSessionRootFrom)),
    clearSessionRoot: command(clearSessionRootOf),
    closeSession: command((sessionId) => {
      const session = findSession(sessionId)
      if (session?.status !== 'open') return
      if (deletesOnClose(session)) return deleteSession(session)
      updateSession(sessionId, (session) => ({ ...session, status: 'closed' }))
      closeWindow(sessionId)
    }),
    deleteRequested: command((sessionId) => {
      const session = findSession(sessionId)
      if (!session) return
      const programs = programsOf(session)
      emit({ type: 'confirmDelete', sessionId, ...(programs.length > 0 ? { programs } : {}) })
    }),
    deleteConfirmed: command((sessionId) => {
      const session = findSession(sessionId)
      if (session) deleteSession(session)
    }),
    focusPreviousSession: () => focusSessionBy(-1),
    focusNextSession: () => focusSessionBy(1),
    newTab: command((sessionId) => {
      const session = findSession(sessionId)
      const current = session && focusedTab(session)
      if (!current) return
      const tab = openTab(
        resolveStartDirectory(settings.tab.startDirectory, session.rootDirectory, focusedPane(current).workingDirectory)
      )
      updateSession(sessionId, (session) => ({ ...session, tabs: [...session.tabs, tab], focusedTabId: tab.id }))
    }),
    splitPane: command((sessionId, direction) => withFocusedTabOf(sessionId, (tab) => splitPaneIn(tab, direction))),
    closePane: command((sessionId) => withFocusedTabOf(sessionId, closeFocusedPaneOf)),
    closePaneConfirmed: command((paneId) => {
      if (findPane(paneId)) closePaneNow(paneId)
    }),
    focusPreviousPane: command((sessionId) => withFocusedTabOf(sessionId, (tab) => focusPaneBy(tab, -1))),
    focusNextPane: command((sessionId) => withFocusedTabOf(sessionId, (tab) => focusPaneBy(tab, 1))),
    focusPaneInDirection: command((sessionId, direction) =>
      withFocusedTabOf(sessionId, (tab) => focusPaneTowards(tab, direction))
    ),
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
      const bound = Object.entries(keyBindings).find(
        ([, shortcut]) => shortcut && matchesShortcut(keyPress, shortcut)
      )
      if (!bound) return false
      runAction(bound[0] as BoundAction, sessionId)
      return true
    },
    sessionCycleKeyPressed ({ backwards }) {
      const step = backwards ? -1 : 1
      if (settings.session.cycleMode === 'switcher') stepSessionSwitcher(step)
      else focusSessionBy(step)
    },
    // Not a command: it comes with every key let go, which mustn't end a run of cycle presses.
    cmdReleased: commitSessionSwitcher,
    focusPane: command((paneId) => {
      const session = findSessionWithPane(paneId)
      if (!session) return
      updateSession(session.id, (session) => ({
        ...session,
        tabs: session.tabs.map((tab) => (hasPane(tab, paneId) ? withFocusedPane(tab, paneId) : tab)),
      }))
    }),
    focusTab: command((sessionId, position) => {
      updateSession(sessionId, (session) => {
        const tab = shownTabs(session.tabs)[position]
        return tab && tab.id !== session.focusedTabId ? { ...session, focusedTabId: tab.id } : session
      })
    }),
    focusPreviousTab: command((sessionId) => focusTabBy(sessionId, -1)),
    focusNextTab: command((sessionId) => focusTabBy(sessionId, 1)),
    renameTab: command(renameTabTo),
    clearTabTitle: command((tabId) => updateTab(tabId, clearTitle)),
    hideTab: command((sessionId) => withFocusedTabOf(sessionId, hideTabNow)),
    tabTitle (tabId) {
      const tab = findTab(tabId)
      return tab && titleOf(tab)
    },
    sessionLabel (sessionId) {
      const session = findSession(sessionId)
      return session && labelOf(session)
    },
    shortSessionLabel (sessionId) {
      const session = findSession(sessionId)
      return session && shortLabelOf(session)
    },
    sessionsInCycleOrder,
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
    paletteResults: searchPalette,
    previewTheme: command((name) => {
      if (!findTheme(name)) return
      previewedTheme = name
      applyThemeInEffect()
    }),
    themeResults (query) {
      const ofSetting = themeOfSetting().name
      const results = themes.map(
        (theme): PaletteResult => ({ type: 'theme', name: theme.name, label: theme.name, inEffect: theme.name === ofSetting })
      )
      return searchResults(results, query)
    },
    previewMenuBarIcon: command((icon) => {
      if (!menuBarIcons.includes(icon)) return
      previewedMenuBarIcon = icon
      applyMenuBarIconInEffect()
    }),
    settingResults (query) {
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
      return searchResults(results, query)
    },
    settingValueResults (setting, query) {
      const inEffect = settingIn(settings, setting)
      const choices = choicesOf(setting, themeNames())
      if (!choices) return typedSettingResults(setting, query)
      const results = choices.map(
        (value): PaletteResult => ({ type: 'settingValue', setting, value, label: String(value), inEffect: value === inEffect })
      )
      return searchResults(results, query)
    },
    menuBarIconResults (query) {
      const results = menuBarIcons.map(
        (icon): PaletteResult => ({
          type: 'menuBarIcon',
          icon,
          label: menuBarIconLabels[icon],
          inEffect: icon === settings.menuBarIcon,
        })
      )
      return searchResults(results, query)
    },
    previewActivitySound: command((sound) => {
      if (activitySounds.includes(sound)) emit({ type: 'playActivitySound', sound })
    }),
    activitySoundResults (query) {
      const results = activitySounds.map(
        (sound): PaletteResult => ({ type: 'activitySound', sound, label: sound, inEffect: sound === settings.activity.sound })
      )
      return searchResults(results, query)
    },
    buildResults (query) {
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
      return searchResults(results, query)
    },
    choosePaletteResult: command((result) => {
      if (result.type === 'session') jumpToSession(result.sessionId)
      if (result.type === 'tab') jumpToTab(result.tabId)
      if (result.type === 'pane') jumpToPane(result.paneId)
      if (result.type === 'action') runAction(result.action, state.currentSessionId)
      if (result.type === 'theme') chooseTheme(result.name)
      if (result.type === 'menuBarIcon') chooseMenuBarIcon(result.icon)
      if (result.type === 'activitySound') chooseActivitySound(result.sound)
      if (result.type === 'workflow') startWorkflow(result.name)
      if (result.type === 'settingValue') chooseSetting(result.setting, result.value)
      if (result.type === 'build' && state.currentSessionId !== undefined) {
        emit({ type: 'copyToClipboard', sessionId: state.currentSessionId, text: result.copies })
      }
    }),
    paneRects (tabId) {
      const tab = findTab(tabId)
      return tab ? paneRects(tab.layout) : []
    },
    scrollbackChanged (paneId, reported) {
      if (!findSessionWithPane(paneId)) return
      const text = capScrollback(reported, settings.pane.scrollbackLines)
      scrollback = { ...scrollback, [paneId]: { text, savedAt: clock.now() } }
      save()
    },
    scrollback: (paneId) => scrollback[paneId],
    linkTarget (paneId, text) {
      const pane = findPane(paneId)
      return pane && linkTarget(text, pane.workingDirectory, homeDirectory)
    },
    notificationReceived (paneId) {
      if (!canRaiseActivity(paneId)) return
      updatePaneActivity(paneId, (pane) => ({ ...pane, notified: true }))
    },
    // A report in a state that doesn't want the user drops the records it replaces.
    programStatusReported (paneId, report) {
      if (!wantsTheUser(report.state)) {
        const dropped = (record: string) => replaces(report, record)
        return updatePaneActivity(paneId, (pane) =>
          pane.records.some(dropped) ? { ...pane, records: pane.records.filter((record) => !dropped(record)) } : pane
        )
      }
      if (!canRaiseActivity(paneId)) return
      const { id } = report
      updatePaneActivity(paneId, (pane) => (pane.records.includes(id) ? pane : { ...pane, records: [...pane.records, id] }))
    },
    tabHasActivity (tabId) {
      const tab = findTab(tabId)
      return tab !== undefined && tabHasActivity(tab)
    },
    hiddenTabsWithActivity (sessionId) {
      return findSession(sessionId)?.tabs.filter((tab) => tab.hidden && tabHasActivity(tab)).length ?? 0
    },
    sessionShowsActivity (sessionId) {
      const session = findSession(sessionId)
      return session !== undefined && sessionShowsActivity(session)
    },
    activityChips (sessionId) {
      const labels = sessionsInCycleOrder()
        .filter((session) => session.id !== sessionId && sessionShowsActivity(session))
        .map(shortLabelOf)
      return labels.length > maximumActivityChips ? [`${maximumActivityChips}+`] : labels
    },
    activitySidebarRows,
    activitySidebarPaneChosen: command(jumpToPaneReopening),
    onEffect (listener) {
      effectListeners.push(listener)
    },
    onStateChange (listener) {
      stateListeners.push(listener)
    },
  }
  return core
}
