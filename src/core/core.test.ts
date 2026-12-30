import { describe, expect, it } from 'vitest'
import { type AppAction, defaultKeyBindings, paletteActionLabels } from './app-actions'
import type { ProgramState, ProgramStatusReport } from './attention'
import type { PaletteRow } from './command-palette'
import { type ActivitySound, defaultSettings, type MenuBarIcon } from './config'
import { invalidMark } from './editable-settings'
import { type Core, createCore, type Effect, sessionSwitcherDelayMilliseconds } from './core'
import { createControllableClock, createFakeShellHost, press } from './fakes'
import { createInMemoryStateStore } from './in-memory-state-store'
import { type KeyPress, parseShortcut } from './key-bindings'
import type { Build, SavedScrollback, ShellFromBefore, StateStore } from './ports'
import { idsIn, type PaneId, panesIn, type Session, type SessionId, sessionWithPane, type TabId } from './state'
import { defaultTheme } from './themes'
import type { CoreWindowMessage } from './window-messages'
import { newWorkflowText } from './workflows'

// The Build of the app every test core runs as, unless a test says otherwise.
const appBuild: Build = { version: '1.0.0', commit: '45e9d74b1c0a8f3e2d6b9a7c5e4f3d2c1b0a9e8f' }

// The script installing an Update that every test core's app carries.
const updateScript = '/Applications/Blind.app/Contents/Resources/resources/install-update.sh'

// Passing the state store of an earlier core relaunches the app from what that core saved. A settings file's text is read
// before starting, as the app does. `atLogin` starts the app as the launch at login does. `shells` are the Shells the
// app finds still running as it starts, the scrollback saved while it was gone, and Blind Spot's Build, the app's own
// unless it says otherwise. `build` is the app's.
function startCore (
  stateStore: StateStore = createInMemoryStateStore(),
  config?: string,
  atLogin = false,
  shells?: Parameters<typeof createFakeShellHost>[0],
  build = appBuild
) {
  const shellHost = createFakeShellHost({ blindSpotBuild: build, ...shells })
  const clock = createControllableClock(1_000)
  const core = createCore({ shellHost, stateStore, clock, homeDirectory: '/Users/me', build, updateScript })
  shellHosts.set(core, shellHost)
  const effects: unknown[] = []
  core.onEffect((effect) => effects.push(effect))
  const windowMessages = recordWindowMessages(core)
  if (config !== undefined) core.settingsChanged(config)
  const { shown } = core.start({ atLogin })
  return { core, shellHost, clock, effects, windowMessages, stateStore, shown }
}

// Each test core's ShellHost, through which a Pane's terminal reports what its program asks for and its scrollback.
const shellHosts = new WeakMap<Core, ReturnType<typeof createFakeShellHost>>()

function shellHostOf (core: Core) {
  return shellHosts.get(core)!
}

type RecordedWindowMessage = { sessionId: SessionId; message: CoreWindowMessage }

// What each test core sent its Sessions' windows, for `sessionView`, `tabView` and `paletteView` to read, kept apart
// from the list a test is given, which it may empty.
const recordedWindowMessages = new WeakMap<Core, RecordedWindowMessage[]>()

// Every message the core sends a Session's window, in the order it sent them.
function recordWindowMessages (core: Core) {
  const recorded: RecordedWindowMessage[] = []
  const kept: RecordedWindowMessage[] = []
  core.onWindowMessage((sessionId, message) => {
    recorded.push({ sessionId, message })
    kept.push({ sessionId, message })
  })
  recordedWindowMessages.set(core, kept)
  return recorded
}

// The messages of the type the core sent, each with the Session whose window it was for.
function sentOfType<Type extends CoreWindowMessage['type']> (windowMessages: RecordedWindowMessage[], type: Type) {
  return windowMessages.flatMap(({ sessionId, message }) =>
    message.type === type ? [{ sessionId, message: message as Extract<CoreWindowMessage, { type: Type }> }] : []
  )
}

// What a window draws and follows, which the core sends it whenever any of it changes. Tests read the Command Palette's
// view with `paletteView`.
const drawnAndFollowed: CoreWindowMessage['type'][] = [
  'sessionView',
  'windowSettings',
  'theme',
  'palettePosition',
  'paletteView',
]

// What the core told the Sessions' windows to do or show, in order, each with the Session whose window it was for:
// every message but those carrying what a window draws and follows.
function toldWindows (windowMessages: RecordedWindowMessage[]) {
  return windowMessages.filter(({ message }) => !drawnAndFollowed.includes(message.type))
}

// The Session view the core last sent the Session's window.
function sessionView (core: Core, sessionId: SessionId) {
  const sent = sentOfType(recordedWindowMessages.get(core)!, 'sessionView').findLast(
    (recorded) => recorded.sessionId === sessionId
  )
  if (!sent) throw new Error(`No Session view was sent to ${sessionId}`)
  return sent.message.view
}

// The Themes the core sent the Current Session's window, in order.
function themesSent (core: Core) {
  const sessionId = core.state().currentSessionId
  return sentOfType(recordedWindowMessages.get(core)!, 'theme').flatMap((sent) =>
    sent.sessionId === sessionId ? [sent.message.theme] : []
  )
}

// What the Activity Sidebar over the Current Session's window last listed.
function activitySidebar (core: Core) {
  return sessionView(core, core.state().currentSessionId!).activitySidebar
}

// The Tab as its Open Session's window last drew it.
function tabView (core: Core, tabId: TabId) {
  const session = core.state().sessions.find((candidate) => candidate.tabs.some((tab) => tab.id === tabId))
  if (session?.status !== 'open') throw new Error(`No Open Session holds ${tabId}`)
  return sessionView(core, session.id).tabs.find((tab) => tab.id === tabId)!
}

// A settings file keeping a Session with neither a name nor a Root directory as a Closed Session once it closes, rather
// than deleting it, as it does by default.
const keepingWithoutNameOrRoot = '{ "session": { "withoutNameOrRootOnClose": "keep" } }'

// A settings file having the Command Palette list every Tab and Pane flat with nothing typed, rather than hiding them,
// as it does by default.
const listingFlat = '{ "commandPalette": { "nesting": "flat" } }'

// Started with the keyboard shortcuts file's text.
function startWithKeyboardShortcuts (keyboardShortcuts: string) {
  const started = startCore()
  started.core.keyboardShortcutsChanged(keyboardShortcuts)
  return started
}

// Runs the App Action as the user does: chosen in the Command Palette, which runs it on the Current Session, or, for one
// the palette doesn't offer, by pressing its default shortcut in the Current Session's window. Given a Session, presses
// the App Action's default shortcut in that Session's window instead.
function runAppAction (core: Core, action: AppAction, sessionId?: SessionId) {
  const label = (paletteActionLabels as Partial<Record<AppAction, string>>)[action]
  if (sessionId === undefined && label !== undefined) {
    const offered = searchPalette(core, '').find((row) => typeOfRow(row) === 'action' && row.label === label)
    if (offered) return choosePaletteResult(core, offered)
  }
  const shortcut = (defaultKeyBindings as Partial<Record<AppAction, string | null>>)[action]
  if (!shortcut) throw new Error(`${action} has no default shortcut`)
  // A shortcut matches a press by the key it produces, so the physical key's code can stay empty.
  core.keyPressed(sessionId ?? core.state().currentSessionId!, { ...parseShortcut(shortcut)!, code: '' })
}

// Makes the Session the Current Session by choosing it in the Command Palette.
function chooseSession (core: Core, sessionId: SessionId) {
  const result = sessionRow(searchPalette(core, 'ss '), core.sessionLabel(sessionId)!)
  if (!result) throw new Error(`The Command Palette offers no Session ${sessionId}`)
  choosePaletteResult(core, result)
}

// Reopens the Closed Session as the user does: chosen in the Menu Bar Icon's Closed Sessions submenu.
function reopenSession (core: Core, sessionId: SessionId) {
  if (!core.menuBar().closed.some((row) => row.sessionId === sessionId)) {
    throw new Error(`The Closed Sessions submenu doesn't list ${sessionId}`)
  }
  core.menuBarSessionChosen(sessionId)
}

// The Session's row among the rows, by its label.
function sessionRow (rows: PaletteRow[], label: string) {
  return rows.find((row) => typeOfRow(row) === 'session' && row.label === label)
}

// The Tab's row among rows listing every Open Session's Tabs as the Command Palette offers them with nothing typed:
// Session by Session in cycle order, each Session's in order. A row draws no id, so the Tab is found by its place.
function tabRow (core: Core, rows: PaletteRow[], tabId: TabId) {
  const tabIds = openSessionsInCycleOrder(core).flatMap((session) => session.tabs.map((tab) => tab.id))
  return rows.filter((row) => typeOfRow(row) === 'tab')[tabIds.indexOf(tabId)]
}

// The Pane's row among rows listing every Open Session's Panes as the Command Palette offers them with nothing typed,
// as `tabRow` finds a Tab's.
function paneRow (core: Core, rows: PaletteRow[], paneId: PaneId) {
  const paneIds = openSessionsInCycleOrder(core).flatMap((session) =>
    session.tabs.flatMap((tab) => tab.panes.map((pane) => pane.id))
  )
  return rows.filter((row) => typeOfRow(row) === 'pane')[paneIds.indexOf(paneId)]
}

// The Current Session's focused Tab: the Current Tab.
function focusedTabOfCurrentSession (core: Core) {
  const session = core.state().sessions.find((candidate) => candidate.id === core.state().currentSessionId)
  return session?.tabs.find((tab) => tab.id === session.focusedTabId)
}

function focusedTabId (core: Core) {
  return focusedTabOfCurrentSession(core)?.id
}

// The Open Sessions in cycle order, as the Menu Bar Icon's menu lists them.
function openSessionsInCycleOrder (core: Core) {
  return core.menuBar().open.map((row) => core.state().sessions.find((session) => session.id === row.sessionId)!)
}

// The Open Sessions' labels in cycle order, as the Menu Bar Icon's menu lists them.
function openSessionLabelsInCycleOrder (core: Core) {
  return core.menuBar().open.map((row) => row.label)
}

// The Current Session, whose window the Command Palette, the Session Switcher and the Activity Sidebar show over.
function currentSession (core: Core) {
  return core.state().currentSessionId!
}

// The Session whose window has the Pane's terminal; for a Pane no Session has, the Current Session's window, which may
// have its terminal still.
function sessionOfPane (core: Core, paneId: PaneId) {
  return sessionWithPane(core.state(), paneId)?.id ?? currentSession(core)
}

// Each of these sends the core what a Session's window sends it, as the window would.

function focusPane (core: Core, paneId: PaneId) {
  core.windowRequested(sessionOfPane(core, paneId), { type: 'focusPane', paneId })
}

function cmdReleased (core: Core) {
  core.windowRequested(currentSession(core), { type: 'cmdReleased' })
}

// The Command Palette closed by the Current Session's window, e.g. as it lost the keyboard.
function dismissPalette (core: Core) {
  core.windowRequested(currentSession(core), { type: 'paletteClosed' })
}

function typeInPalette (core: Core, text: string) {
  core.windowRequested(currentSession(core), { type: 'paletteTyped', text })
}

function moveInPalette (core: Core, step: number) {
  core.windowRequested(currentSession(core), { type: 'paletteMoved', step })
}

function enterInPalette (core: Core) {
  core.windowRequested(currentSession(core), { type: 'paletteEntered' })
}

function escapeInPalette (core: Core) {
  core.windowRequested(currentSession(core), { type: 'paletteEscaped' })
}

// Clicks the row, as the Command Palette over the Current Session's window last drew it.
function choosePaletteResult (core: Core, row: PaletteRow) {
  const index = paletteRows(core).indexOf(row)
  if (index < 0) throw new Error(`The Command Palette doesn't list ${row.label}`)
  core.windowRequested(currentSession(core), { type: 'paletteRowClicked', row: index })
}

// Renames the Session, which must be the Current Session, as the user does: Rename Session from the Command Palette,
// then the name typed in the prompt and Enter.
function renameSession (core: Core, sessionId: SessionId, name: string) {
  if (sessionId !== currentSession(core)) throw new Error(`${sessionId} isn't the Current Session to rename`)
  runAppAction(core, 'renameSession')
  answerPrompt(core, name)
}

// Renames the Tab, which must be the Current Tab, as the user does: Rename Tab from the Command Palette, then the title
// typed in the prompt and Enter.
function renameTab (core: Core, tabId: TabId, title: string) {
  if (tabId !== focusedTabId(core)) throw new Error(`${tabId} isn't the Current Tab to rename`)
  runAppAction(core, 'renameTab')
  answerPrompt(core, title)
}

// Names a new Workflow in the Session, which must be the Current Session, as the user does: New Workflow from the
// Command Palette, then the name typed in the prompt and Enter.
function nameNewWorkflow (core: Core, sessionId: SessionId, name: string) {
  if (sessionId !== currentSession(core)) throw new Error(`${sessionId} isn't the Current Session`)
  runAppAction(core, 'newWorkflow')
  answerPrompt(core, name)
}

// Types the answer in the prompt the Command Palette shows over the Current Session's window, then presses Enter.
function answerPrompt (core: Core, answer: string) {
  typeInPalette(core, answer)
  enterInPalette(core)
}

// Types the value in the prompt for a Workflow's placeholder, as `answerPrompt` does.
function answerWorkflowValue (core: Core, value: string) {
  answerPrompt(core, value)
}

// What each prompt's input shows while it's empty.
const sessionNamePrompt = 'Session name'
const tabTitlePrompt = 'Tab title, or empty to follow the running program'
const workflowNamePrompt = 'New Workflow name'

// The prompt the Command Palette shows over the Session's window, the Current Session's unless given, as its view last
// drew it: what it asks, by its input's placeholder, the text in its input, the suggestion until something is typed,
// and its entry. Absent while it shows none: a prompt lists no rows.
function promptShown (core: Core, sessionId?: SessionId) {
  const view = paletteView(core, sessionId)
  if (!view?.shown || !view.input || view.rows.length > 0) return undefined
  return { asks: view.input.placeholder, text: view.input.text, entry: view.entry }
}

// What the prompt the Command Palette shows asks and the text in its input, as `promptShown` gives them, without its
// entry; absent while it shows none.
function prompted (core: Core, sessionId?: SessionId) {
  const shown = promptShown(core, sessionId)
  return shown && { asks: shown.asks, text: shown.text }
}

// Moves the selection of the Command Palette listing the Themes to the Theme, opening it first if it lists none.
function previewTheme (core: Core, name: string) {
  selectInPalette(core, themeRow(core, name))
}

// Moves the selection of the Command Palette listing the menu bar icons to the icon, opening it first if it lists
// none.
function previewMenuBarIcon (core: Core, icon: MenuBarIcon) {
  selectInPalette(core, pickerRow(core, 'Menu bar icon', searchMenuBarIcons, icon === 'colour' ? 'Colour' : 'Monochrome'))
}

// Moves the selection of the Command Palette listing the Activity sounds to the sound, opening it first if it lists
// none.
function previewActivitySound (core: Core, sound: ActivitySound) {
  selectInPalette(core, pickerRow(core, 'Activity sound', searchActivitySounds, sound))
}

// The row labelled so in the picker under the placeholder, listing everything with `search` if it's closed or the
// row is typed away.
function pickerRow (core: Core, placeholder: string, search: (core: Core, text: string) => PaletteRow[], label: string) {
  const listed = (rows: PaletteRow[]) => rows.find((row) => row.label === label)
  const row = listed(paletteShowing(core, placeholder) ? paletteRows(core) : search(core, '')) ?? listed(search(core, ''))
  if (!row) throw new Error(`The Command Palette lists no ${label} under ${placeholder}`)
  return row
}

// Moves the selection to the row, as the Command Palette over the Current Session's window last drew it.
function selectInPalette (core: Core, row: PaletteRow) {
  const view = paletteView(core)!
  const index = view.rows.indexOf(row)
  if (index < 0) throw new Error(`The Command Palette doesn't list ${row.label}`)
  if (index !== view.selected) moveInPalette(core, index - view.selected)
}

function chooseActivitySidebarPane (core: Core, paneId: PaneId) {
  core.windowRequested(currentSession(core), { type: 'chooseActivitySidebarPane', paneId })
}

function reportScrollback (core: Core, paneId: PaneId, scrollback: string) {
  shellHostOf(core).reportScrollback(paneId, scrollback)
}

function reportNotification (core: Core, paneId: PaneId) {
  shellHostOf(core).notify(paneId)
}

function reportProgramStatus (core: Core, paneId: PaneId, report: ProgramStatusReport) {
  shellHostOf(core).reportProgramStatus(paneId, report)
}

function movePalette (core: Core, position: number) {
  core.windowRequested(currentSession(core), { type: 'movePalette', position })
}

// The Command Palette's view the core last sent the Session's window, the Current Session's unless given; absent
// before any.
function paletteView (core: Core, sessionId = currentSession(core)) {
  return sentOfType(recordedWindowMessages.get(core)!, 'paletteView').findLast((sent) => sent.sessionId === sessionId)
    ?.message.view
}

// The Import the Command Palette shows over the Session's window, as its view last drew it: its label, in the input,
// and its panel. Absent while it shows none.
function importShown (core: Core, sessionId?: SessionId) {
  const view = paletteView(core, sessionId)
  if (!view?.shown || !view.panel) return undefined
  return { label: view.input?.text, panel: view.panel }
}

// Whether the Command Palette shows over the Session's window, the Current Session's unless given.
function paletteShows (core: Core, sessionId?: SessionId) {
  return paletteView(core, sessionId)?.shown === true
}

// Whether the Command Palette over the Current Session's window shows the list whose input's placeholder is given.
function paletteShowing (core: Core, placeholder: string) {
  const view = paletteView(core)
  return view?.shown === true && view.input?.placeholder === placeholder
}

// The rows the Command Palette over the Current Session's window last drew.
function paletteRows (core: Core) {
  return paletteView(core)?.rows ?? []
}

// Each of these opens the Command Palette over the Current Session's window as the user does, unless it already lists
// what they search, closing it first when it shows anything else; then types the text, answering with the rows then
// drawn.

// Opened by Cmd+K.
function searchPalette (core: Core, search: string) {
  if (!paletteShowing(core, '')) {
    if (paletteShows(core)) dismissPalette(core)
    core.keyPressed(currentSession(core), { ...parseShortcut(defaultKeyBindings.openCommandPalette!)!, code: '' })
  }
  typeInPalette(core, search)
  return paletteRows(core)
}

// Opened by Change Theme.
function searchThemes (core: Core, search: string) {
  return searchPicker(core, 'changeTheme', 'Theme', search)
}

// Opened by Change Menu Bar Icon.
function searchMenuBarIcons (core: Core, search: string) {
  return searchPicker(core, 'changeMenuBarIcon', 'Menu bar icon', search)
}

// Opened by Change Activity Sound.
function searchActivitySounds (core: Core, search: string) {
  return searchPicker(core, 'changeActivitySound', 'Activity sound', search)
}

// Opened by Show Build.
function searchBuild (core: Core, search: string) {
  return searchPicker(core, 'showBuild', 'Build', search)
}

// Opened by Run Workflow, always, as Edit Workflow lists them under the same placeholder.
function searchWorkflows (core: Core, search: string) {
  return searchPicker(core, 'runWorkflow', undefined, search)
}

// Opened by Edit Workflow, always, as Run Workflow lists them under the same placeholder.
function searchWorkflowsToEdit (core: Core, search: string) {
  return searchPicker(core, 'editWorkflow', undefined, search)
}

// Opened by Open Settings.
function searchSettings (core: Core, search: string) {
  return searchPicker(core, 'openSettings', 'Setting', search)
}

// Opened by choosing the setting in the settings list.
function searchSettingValues (core: Core, setting: string, search: string) {
  if (!paletteShowing(core, setting)) {
    const row = searchSettings(core, '').find((candidate) => candidate.label === setting)
    if (!row) throw new Error(`The settings list has no ${setting}`)
    choosePaletteResult(core, row)
  }
  return typedInPicker(core, search)
}

// Opened by the App Action, from the Command Palette, unless it already lists what's under the placeholder.
function searchPicker (core: Core, action: AppAction, placeholder: string | undefined, search: string) {
  if (placeholder === undefined || !paletteShowing(core, placeholder)) runAppAction(core, action)
  return typedInPicker(core, search)
}

// A picker is typed in only when the text changes, as typing moves the selection, which previews.
function typedInPicker (core: Core, search: string) {
  if (paletteView(core)?.input?.text !== search) typeInPalette(core, search)
  return paletteRows(core)
}

// Close Session has no shortcut by default. A test that closes a Session other than the Current one, leaving the
// Current Session as it is, binds it with this keyboard shortcuts file and presses the key in that Session's window.
const closeSessionBound = '{ "closeSession": "Cmd+Shift+W" }'
const closeSessionKey = press('W', 'KeyW', 'meta', 'shift')

// A Pane on the left, and on the right one on top of another, which is focused.
function startWithThreePanes () {
  const started = startCore()
  const sessionId = started.core.state().sessions[0].id
  runAppAction(started.core, 'splitPaneVertically')
  runAppAction(started.core, 'splitPaneHorizontally')
  const tab = started.core.state().sessions[0].tabs[0]
  const [left, topRight, bottomRight] = tab.panes.map((pane) => pane.id)
  return { ...started, sessionId, tabId: tab.id, left, topRight, bottomRight }
}

// The three Panes of startWithThreePanes() in a Closed Session, kept rather than deleted, and the new Current Session's id.
function startWithClosedSession () {
  const started = startWithThreePanes()
  started.core.settingsChanged(keepingWithoutNameOrRoot)
  runAppAction(started.core, 'newSession')
  const current = started.core.state().currentSessionId!
  chooseSession(started.core, started.sessionId)
  runAppAction(started.core, 'closeSession')
  return { ...started, current }
}

describe('starting', () => {
  it('starts shown', () => {
    const { shown } = startCore()

    expect(shown).toBe(true)
  })

  it('opens one Session with one Tab holding one Pane in the home directory', () => {
    const { core } = startCore()

    const { sessions } = core.state()
    expect(sessions).toHaveLength(1)
    expect(sessions[0].status).toBe('open')
    expect(core.state().currentSessionId).toBe(sessions[0].id)
    expect(sessions[0].tabs).toHaveLength(1)
    expect(sessions[0].tabs[0].panes).toHaveLength(1)
    expect(sessions[0].tabs[0].panes[0].workingDirectory).toBe('/Users/me')
  })

  it('starts a Shell for the Pane in its working directory', () => {
    const { core, shellHost } = startCore()

    const pane = core.state().sessions[0].tabs[0].panes[0]
    expect(shellHost.started).toEqual([{ paneId: pane.id, workingDirectory: '/Users/me' }])
  })

  it("stamps the Session with the clock's time as created and last used", () => {
    const { core } = startCore()

    const session = core.state().sessions[0]
    expect(session.createdAt).toBe(1_000)
    expect(session.lastUsedAt).toBe(1_000)
  })
})

describe('the launch at login', () => {
  function startAtLogin (stateStore?: StateStore, config?: string) {
    return startCore(stateStore, config, true)
  }

  describe('starting hidden, by default', () => {
    it('stays hidden', () => {
      const { shown } = startAtLogin()

      expect(shown).toBe(false)
    })

    it('shows the Current Session on the first Hotkey press', () => {
      const before = startCore()
      const sessionId = before.core.state().currentSessionId

      const { core, effects } = startAtLogin(before.stateStore)
      core.hotkeyPressed()

      expect(effects).toEqual([{ type: 'showApp', sessionId }])
    })

    it('with no Open Sessions, opens none, leaving the first Hotkey press to open one and show it', () => {
      const { core, effects } = startAtLogin()

      expect(core.state().sessions).toEqual([])
      core.hotkeyPressed()
      expect(core.state().sessions).toHaveLength(1)
      expect(effects).toEqual([{ type: 'showApp', sessionId: core.state().sessions[0].id }])
    })

    it('requests nothing on focus loss, since the app is already hidden', () => {
      const { core, effects } = startAtLogin()

      core.focusLost()

      expect(effects).toEqual([])
    })

    it('with no Open Sessions and set to open a new one, opens it, which the first Hotkey press shows', () => {
      const { core, effects, shown } = startAtLogin(undefined, '{ "loginLaunch": { "withNoOpenSessions": "new" } }')

      expect(shown).toBe(false)
      expect(core.state().sessions).toHaveLength(1)
      const sessionId = core.state().sessions[0].id
      expect(core.state().currentSessionId).toBe(sessionId)
      core.hotkeyPressed()
      expect(effects).toEqual([{ type: 'showApp', sessionId }])
    })

    it('with only Closed Sessions saved and set to open a new one, opens it alongside them', () => {
      const before = startCore(undefined, keepingWithoutNameOrRoot)
      const closed = before.core.state().sessions[0].id
      runAppAction(before.core, 'closeSession')

      const { core } = startAtLogin(before.stateStore, '{ "loginLaunch": { "withNoOpenSessions": "new" } }')

      const [saved, opened] = core.state().sessions
      expect(saved).toMatchObject({ id: closed, status: 'closed' })
      expect(opened.status).toBe('open')
      expect(core.state().currentSessionId).toBe(opened.id)
    })
  })

  describe('set to start shown', () => {
    it('starts shown with a Session, as a launch by hand does', () => {
      const { core, shown } = startAtLogin(undefined, '{ "loginLaunch": { "start": "shown" } }')

      expect(shown).toBe(true)
      expect(core.state().sessions).toHaveLength(1)
      expect(core.state().currentSessionId).toBe(core.state().sessions[0].id)
    })
  })

  it('falls back to starting hidden for a loginLaunch.start setting naming no way to start, telling the user', () => {
    const { shown, effects } = startAtLogin(undefined, '{ "loginLaunch": { "start": "minimised" } }')

    expect(shown).toBe(false)
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['loginLaunch.start'] }])
  })

  it('falls back to opening no Session for a loginLaunch.withNoOpenSessions setting naming no behaviour, telling the user', () => {
    const { core, effects } = startAtLogin(undefined, '{ "loginLaunch": { "withNoOpenSessions": "palette" } }')

    expect(core.state().sessions).toEqual([])
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['loginLaunch.withNoOpenSessions'] }])
  })
})

describe('a new Session', () => {
  it('opens unnamed at the home directory, becomes the Current Session and is swapped in', () => {
    const { core, shellHost, clock, effects } = startCore()
    shellHost.changeWorkingDirectory(core.state().sessions[0].tabs[0].panes[0].id, '/Users/me/code/api')
    clock.advance(500)

    runAppAction(core, 'newSession')

    const session = core.state().sessions[1]
    expect(session.status).toBe('open')
    expect(session.name).toBeUndefined()
    expect(session.createdAt).toBe(1_500)
    expect(session.lastUsedAt).toBe(1_500)
    expect(core.state().currentSessionId).toBe(session.id)
    expect(shellHost.started.at(-1)).toEqual({ paneId: session.tabs[0].panes[0].id, workingDirectory: '/Users/me' })
    expect(effects).toEqual([{ type: 'showSession', sessionId: session.id }])
  })
})

describe("an Unnamed Session's label", () => {
  it("numbers Sessions from 1 and shows the focused Pane's working directory, updating live", () => {
    const { core, shellHost } = startCore()
    runAppAction(core, 'newSession')
    const [first, second] = core.state().sessions
    expect(core.sessionLabel(first.id)).toBe('Session 1 (~)')
    expect(core.sessionLabel(second.id)).toBe('Session 2 (~)')

    shellHost.changeWorkingDirectory(second.tabs[0].panes[0].id, '/Users/me/code/api')
    expect(core.sessionLabel(second.id)).toBe('Session 2 (~/code/api)')

    shellHost.changeWorkingDirectory(second.tabs[0].panes[0].id, '/opt/homebrew')
    expect(core.sessionLabel(second.id)).toBe('Session 2 (/opt/homebrew)')
  })

  it('follows the focus between Tabs and Panes', () => {
    const { core, shellHost } = startCore()
    const sessionId = core.state().sessions[0].id
    runAppAction(core, 'splitPaneVertically')
    const [left, right] = core.state().sessions[0].tabs[0].panes
    shellHost.changeWorkingDirectory(left.id, '/Users/me/code/api')
    shellHost.changeWorkingDirectory(right.id, '/Users/me/code/web')
    expect(core.sessionLabel(sessionId)).toBe('Session 1 (~/code/web)')

    focusPane(core, left.id)
    expect(core.sessionLabel(sessionId)).toBe('Session 1 (~/code/api)')

    runAppAction(core, 'newTab')
    shellHost.changeWorkingDirectory(core.state().sessions[0].tabs[1].panes[0].id, '/tmp')
    expect(core.sessionLabel(sessionId)).toBe('Session 1 (/tmp)')
  })

  it('takes the smallest number no other Unnamed Session holds, reusing one freed by naming', () => {
    const { core } = startCore()
    runAppAction(core, 'newSession')
    runAppAction(core, 'newSession')
    const [first, second, third] = core.state().sessions

    chooseSession(core, first.id)
    renameSession(core, first.id, 'api')
    runAppAction(core, 'newSession')

    const fourth = core.state().sessions[3]
    expect(core.sessionLabel(first.id)).toBe('api')
    expect(core.sessionLabel(second.id)).toBe('Session 2 (~)')
    expect(core.sessionLabel(third.id)).toBe('Session 3 (~)')
    expect(core.sessionLabel(fourth.id)).toBe('Session 1 (~)')
  })

  it('keeps its number while the Session is closed', () => {
    const { core, shellHost } = startCore(undefined, keepingWithoutNameOrRoot)
    const first = core.state().sessions[0]
    shellHost.exit(first.tabs[0].panes[0].id)

    runAppAction(core, 'newSession')

    expect(core.sessionLabel(first.id)).toBe('Session 1 (~)')
    expect(core.sessionLabel(core.state().sessions[1].id)).toBe('Session 2 (~)')
  })

  it("doesn't abbreviate a sibling of the home directory that shares its prefix", () => {
    const { core, shellHost } = startCore()
    const session = core.state().sessions[0]

    shellHost.changeWorkingDirectory(session.tabs[0].panes[0].id, '/Users/meow')

    expect(core.sessionLabel(session.id)).toBe('Session 1 (/Users/meow)')
  })
})

describe("the Tab bar's Session label", () => {
  it("shows an Unnamed Session's numbered placeholder label without its working directory", () => {
    const { core, shellHost } = startCore()
    runAppAction(core, 'newSession')
    const [first, second] = core.state().sessions

    shellHost.changeWorkingDirectory(second.tabs[0].panes[0].id, '/Users/me/code/api')

    expect(sessionView(core, first.id).sessionLabel).toBe('Session 1')
    expect(sessionView(core, second.id).sessionLabel).toBe('Session 2')
  })

  it("shows a Session's name once it's renamed or named by setting its Root directory", () => {
    const { core, shellHost } = startCore()
    renameSession(core, currentSession(core), 'api')
    runAppAction(core, 'newSession')
    const [first, second] = core.state().sessions

    shellHost.changeWorkingDirectory(second.tabs[0].panes[0].id, '/Users/me/code/web')
    runAppAction(core, 'setSessionRoot')

    expect(sessionView(core, first.id).sessionLabel).toBe('api')
    expect(sessionView(core, second.id).sessionLabel).toBe('web')
  })

  it('rejects an unknown setting, with no setting left to move it above the Tabs', () => {
    const { core, effects } = startCore(undefined, '{ "sessionLabelPosition": "aboveTabs" }')

    expect(core.settings()).not.toHaveProperty('sessionLabelPosition')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['sessionLabelPosition'] }])
  })
})

describe('cycling the Current Session', () => {
  function currentLabel (core: ReturnType<typeof startCore>['core']) {
    return core.sessionLabel(core.state().currentSessionId!)
  }

  // Sessions created as `zed`, Session 2, Session 1, `api`, `web`, in that order; `web` is the Current Session.
  function startWithFiveSessions () {
    const started = startCore()
    const { core } = started
    runAppAction(core, 'newSession')
    const [zed, second] = core.state().sessions
    chooseSession(core, zed.id)
    renameSession(core, zed.id, 'zed')
    chooseSession(core, second.id)
    for (const name of [undefined, 'api', 'web']) {
      runAppAction(core, 'newSession')
      if (name) renameSession(core, core.state().sessions.at(-1)!.id, name)
    }
    started.effects.length = 0
    return started
  }

  it('sorts alphabetically by name, then Unnamed Sessions by label number', () => {
    const { core } = startWithFiveSessions()

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['api', 'web', 'zed', 'Session 1 (~)', 'Session 2 (~)'])
  })

  it('moves forwards and backwards through that order, wrapping around, swapping each Session in', () => {
    const { core, effects } = startWithFiveSessions()

    runAppAction(core, 'nextSession')
    expect(currentLabel(core)).toBe('zed')

    runAppAction(core, 'nextSession')
    runAppAction(core, 'nextSession')
    runAppAction(core, 'nextSession')
    expect(currentLabel(core)).toBe('api')

    runAppAction(core, 'previousSession')
    expect(currentLabel(core)).toBe('Session 2 (~)')
    const swaps = effectsOfType(effects, 'showSession')
    expect(swaps.at(-1)).toEqual({ type: 'showSession', sessionId: core.state().currentSessionId })
    expect(swaps).toHaveLength(5)
  })

  it('sorts by creation, oldest first, with Unnamed Sessions last, in the created order', () => {
    const { core } = startWithFiveSessions()

    core.settingsChanged('{ "session": { "cycleOrder": "created" } }')

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['zed', 'api', 'web', 'Session 2 (~)', 'Session 1 (~)'])
  })

  it('goes back to alphabetical once the settings file is gone', () => {
    const { core } = startWithFiveSessions()
    core.settingsChanged('{ "session": { "cycleOrder": "created" } }')

    core.settingsChanged(undefined)

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['api', 'web', 'zed', 'Session 1 (~)', 'Session 2 (~)'])
  })

  // Sessions `a`, `b` and `c`, created a second apart in that order, then an Unnamed Session; `c` is the Current
  // Session, and the clock stands a second after the last creation.
  function startWithRecentSessions () {
    const started = startCore()
    const { core, clock } = started
    renameSession(core, core.state().sessions[0].id, 'a')
    for (const name of ['b', 'c', undefined]) {
      clock.advance(1_000)
      runAppAction(core, 'newSession')
      if (name) renameSession(core, core.state().sessions.at(-1)!.id, name)
    }
    runAppAction(core, 'previousSession')
    runAppAction(core, 'newTab')
    clock.advance(1_000)
    core.settingsChanged('{ "session": { "cycleOrder": "recent" } }')
    return started
  }

  it("marks the Current Session as the most recently used with the clock's time", () => {
    const { core, clock } = startWithRecentSessions()
    clock.advance(500)

    runAppAction(core, 'nextSession')

    const current = core.state().sessions.find((session) => session.id === core.state().currentSessionId)!
    expect(current.name).toBe('b')
    expect(current.lastUsedAt).toBe(5_500)
  })

  it('sorts by most recent use, with Unnamed Sessions last, in the recent order', () => {
    const { core } = startWithRecentSessions()

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['c', 'b', 'a', 'Session 1 (~)'])
  })

  // Cmd and the key left of 1 swap in the next Session at each press while session.cycleMode is none, which is how a
  // run of consecutive presses happens.
  function startCyclingByKey () {
    const started = startWithRecentSessions()
    const { core } = started
    core.settingsChanged('{ "session": { "cycleOrder": "recent", "cycleMode": "none" } }')
    const pressCycleKeyOnce = () => core.keyPressed(core.state().currentSessionId!, press('`', 'Backquote', 'meta'))
    return { ...started, pressCycleKeyOnce }
  }

  it('keeps the order from the first press through consecutive presses, re-sorting after any other command', () => {
    const { core, clock, pressCycleKeyOnce } = startCyclingByKey()

    for (const expected of ['b', 'a', 'Session 1 (~)', 'c']) {
      clock.advance(1_000)
      pressCycleKeyOnce()
      expect(currentLabel(core)).toBe(expected)
    }

    runAppAction(core, 'newTab')
    expect(openSessionLabelsInCycleOrder(core)).toEqual(['c', 'a', 'b', 'Session 1 (~)'])
    pressCycleKeyOnce()
    expect(currentLabel(core)).toBe('a')
  })

  it('re-sorts after any App Action a key runs, even one that only copies', () => {
    const { core, clock, pressCycleKeyOnce } = startCyclingByKey()

    for (const expected of ['b', 'a', 'Session 1 (~)', 'c']) {
      clock.advance(1_000)
      pressCycleKeyOnce()
      expect(currentLabel(core)).toBe(expected)
    }

    core.keyPressed(core.state().currentSessionId!, press('c', 'KeyC', 'meta'))
    pressCycleKeyOnce()
    expect(currentLabel(core)).toBe('a')
  })

  it('leaves out a Session closed through its last Tab', () => {
    const { core, shellHost } = startWithFiveSessions()
    const zed = core.state().sessions[0]
    shellHost.exit(zed.tabs[0].panes[0].id)

    runAppAction(core, 'nextSession')

    expect(currentLabel(core)).toBe('Session 1 (~)')
  })

  it('requests nothing with a single Open Session', () => {
    const { core, effects } = startCore()

    runAppAction(core, 'nextSession')
    runAppAction(core, 'previousSession')

    expect(effects).toEqual([])
  })

  describe('the Session Switcher', () => {
    const cycleKey = press('`', 'Backquote', 'meta')

    function pressCycleKey (core: ReturnType<typeof startCore>['core'], times = 1) {
      for (let pressed = 0; pressed < times; pressed += 1) core.keyPressed(core.state().currentSessionId!, cycleKey)
    }

    it('makes the Session after the Current Session current once Cmd is let go, not before', () => {
      const { core } = startWithFiveSessions()

      pressCycleKey(core)
      expect(currentLabel(core)).toBe('web')

      cmdReleased(core)
      expect(currentLabel(core)).toBe('zed')
    })

    it('opens on an ISO keyboard with Cmd and the key left of 1, matched by the § and ± it types on the U.S. layout', () => {
      const { core } = startWithFiveSessions()
      const onIso = (keyPress: KeyPress): KeyPress => ({ ...keyPress, keyboard: 'iso' })

      core.keyPressed(core.state().currentSessionId!, onIso(press('§', 'Unidentified', 'meta')))
      cmdReleased(core)
      expect(currentLabel(core)).toBe('zed')

      core.keyPressed(core.state().currentSessionId!, onIso(press('±', 'IntlBackslash', 'meta', 'shift')))
      cmdReleased(core)
      expect(currentLabel(core)).toBe('web')
    })

    it("works the same from a press the native key monitor caught before the window's key events", () => {
      const { core } = startWithFiveSessions()

      core.sessionCycleKeyPressed({ backwards: false })
      core.sessionCycleKeyPressed({ backwards: false })
      cmdReleased(core)
      expect(currentLabel(core)).toBe('Session 1 (~)')

      core.sessionCycleKeyPressed({ backwards: true })
      cmdReleased(core)
      expect(currentLabel(core)).toBe('zed')
    })

    it("doesn't open on an ISO keyboard with Cmd and the backtick key next to left Shift", () => {
      const { core, effects } = startWithFiveSessions()

      const taken = core.keyPressed(core.state().currentSessionId!, { ...press('`', 'Backquote', 'meta'), keyboard: 'iso' })
      cmdReleased(core)

      expect(taken).toBe(false)
      expect(effects).toEqual([])
    })

    it('moves the highlight one Session on with each press, and one back with Shift, wrapping around', () => {
      const { core } = startWithFiveSessions()

      pressCycleKey(core, 2)
      cmdReleased(core)
      expect(currentLabel(core)).toBe('Session 1 (~)')

      for (let pressed = 0; pressed < 4; pressed += 1) {
        core.keyPressed(core.state().currentSessionId!, press('~', 'Backquote', 'meta', 'shift'))
      }
      cmdReleased(core)
      expect(currentLabel(core)).toBe('Session 2 (~)')
    })

    it("is drawn over the Current Session's window only once Cmd has been held past the delay, listing every Open Session", () => {
      const { core, clock, windowMessages } = startWithFiveSessions()
      const web = core.state().currentSessionId!

      pressCycleKey(core)
      clock.advance(sessionSwitcherDelayMilliseconds - 1)
      expect(sentOfType(windowMessages, 'showSessionSwitcher')).toEqual([])

      clock.advance(1)
      expect(sentOfType(windowMessages, 'showSessionSwitcher')).toEqual([
        {
          sessionId: web,
          message: {
            type: 'showSessionSwitcher',
            view: {
              rows: [
                { label: 'api', activity: false, current: false, number: 1 },
                { label: 'web', activity: false, current: true, number: 2 },
                { label: 'zed', activity: false, current: false, number: 3 },
                { label: 'Session 1 (~)', activity: false, current: false, number: 4 },
                { label: 'Session 2 (~)', activity: false, current: false, number: 5 },
              ],
              highlighted: 2,
            },
          },
        },
      ])
    })

    it('switches with nothing drawn when Cmd is let go before the delay', () => {
      const { core, clock, effects, windowMessages } = startWithFiveSessions()
      const web = core.state().currentSessionId!

      pressCycleKey(core)
      clock.advance(sessionSwitcherDelayMilliseconds - 1)
      cmdReleased(core)
      clock.advance(sessionSwitcherDelayMilliseconds)

      expect(toldWindows(windowMessages)).toEqual([])
      expect(paletteShows(core, web)).toBe(false)
      expect(effects).toEqual([{ type: 'showSession', sessionId: core.state().currentSessionId }])
      expect(currentLabel(core)).toBe('zed')
    })

    it('is redrawn with each press once drawn, and closed before the highlighted Session is swapped in', () => {
      const { core, clock, effects, windowMessages } = startWithFiveSessions()
      const [, , sessionOne] = core.state().sessions.map((session) => session.id)
      const web = core.state().currentSessionId!

      // What the windows were told and the effects, in the one order the core sent them.
      const sent: string[] = []
      core.onWindowMessage((_sessionId, message) => {
        if (!drawnAndFollowed.includes(message.type)) sent.push(message.type)
      })
      core.onEffect((effect) => sent.push(effect.type))

      pressCycleKey(core)
      clock.advance(sessionSwitcherDelayMilliseconds)
      pressCycleKey(core)
      cmdReleased(core)

      const highlightOnly = (message: CoreWindowMessage) =>
        message.type === 'showSessionSwitcher' ? { ...message, view: { highlighted: message.view.highlighted } } : message
      expect(toldWindows(windowMessages).map(({ sessionId, message }) => ({ sessionId, message: highlightOnly(message) })))
        .toEqual([
          { sessionId: web, message: { type: 'showSessionSwitcher', view: { highlighted: 2 } } },
          { sessionId: web, message: { type: 'showSessionSwitcher', view: { highlighted: 3 } } },
          { sessionId: web, message: { type: 'hideSessionSwitcher' } },
        ])
      expect(effects).toEqual([{ type: 'showSession', sessionId: sessionOne }])
      expect(sent.slice(-2)).toEqual(['hideSessionSwitcher', 'showSession'])
    })

    it("closes the Command Palette over the Current Session's window, if it's open, at the first press only", () => {
      const { core, effects, windowMessages } = startWithFiveSessions()
      const web = core.state().currentSessionId!
      searchPalette(core, '')
      windowMessages.length = 0

      pressCycleKey(core, 3)

      expect(sentOfType(windowMessages, 'paletteView')).toEqual([
        { sessionId: web, message: { type: 'paletteView', view: expect.objectContaining({ shown: false }) } },
      ])
      expect(effects).toEqual([])
    })

    it('sends no Command Palette view at the first press while the palette is closed', () => {
      const { core, windowMessages } = startWithFiveSessions()
      windowMessages.length = 0

      pressCycleKey(core)

      expect(sentOfType(windowMessages, 'paletteView')).toEqual([])
    })

    it('drops a Session that stops being open while it is open, never switching to it', () => {
      const { core, shellHost, clock, windowMessages } = startWithFiveSessions()
      const zed = core.state().sessions[0]

      pressCycleKey(core)
      shellHost.exit(zed.tabs[0].panes[0].id)
      clock.advance(sessionSwitcherDelayMilliseconds)
      const [drawn] = sentOfType(windowMessages, 'showSessionSwitcher')
      expect(drawn.message.view.rows.map((row) => row.label)).toEqual(['api', 'web', 'Session 1 (~)', 'Session 2 (~)'])
      cmdReleased(core)

      expect(currentLabel(core)).toBe('Session 1 (~)')
    })

    it("doesn't open for a key that types a backtick somewhere other than left of 1", () => {
      const { core, effects, windowMessages } = startWithFiveSessions()

      expect(core.keyPressed(core.state().currentSessionId!, press('`', 'KeyX', 'meta'))).toBe(false)
      cmdReleased(core)

      expect(effects).toEqual([])
      expect(toldWindows(windowMessages)).toEqual([])
    })

    it('does nothing with a single Open Session, still taking the key', () => {
      const { core, clock, effects, windowMessages } = startCore()

      expect(core.keyPressed(core.state().currentSessionId!, cycleKey)).toBe(true)
      clock.advance(sessionSwitcherDelayMilliseconds)
      cmdReleased(core)

      expect(effects).toEqual([])
      expect(toldWindows(windowMessages)).toEqual([])
    })

    it('leaves out Closed Sessions', () => {
      const { core, clock, windowMessages } = startWithFiveSessions()
      const [zed] = core.state().sessions.map((session) => session.id)
      chooseSession(core, zed)
      runAppAction(core, 'closeSession')
      // Closing zed made Session 2 the Current Session.
      runAppAction(core, 'closeSession')

      pressCycleKey(core)
      clock.advance(sessionSwitcherDelayMilliseconds)

      const [drawn] = sentOfType(windowMessages, 'showSessionSwitcher')
      expect(drawn.message.view.rows.map((row) => row.label)).toEqual(['api', 'web', 'Session 1 (~)'])
    })

    it('switches at once to the Session a digit numbers, with Cmd held or not, instead of focusing that Tab', () => {
      const { core } = startWithFiveSessions()
      const web = core.state().currentSessionId!
      runAppAction(core, 'newTab')
      const focusedTab = () => core.state().sessions.find((session) => session.id === web)!.focusedTabId

      const tabBefore = focusedTab()
      pressCycleKey(core)
      expect(core.keyPressed(web, press('1', 'Digit1', 'meta'))).toBe(true)
      expect(currentLabel(core)).toBe('api')
      expect(focusedTab()).toBe(tabBefore)

      pressCycleKey(core)
      core.keyPressed(core.state().currentSessionId!, press('3', 'Digit3'))
      expect(currentLabel(core)).toBe('zed')
    })

    it('ignores a digit with no row, staying open', () => {
      const { core } = startWithFiveSessions()

      pressCycleKey(core)
      expect(core.keyPressed(core.state().currentSessionId!, press('7', 'Digit7', 'meta'))).toBe(true)
      expect(currentLabel(core)).toBe('web')

      cmdReleased(core)
      expect(currentLabel(core)).toBe('zed')
    })

    it('closes on Escape, staying on the Current Session, and switches on Enter', () => {
      const { core, clock, windowMessages } = startWithFiveSessions()
      const web = core.state().currentSessionId!

      pressCycleKey(core)
      clock.advance(sessionSwitcherDelayMilliseconds)
      expect(core.keyPressed(web, press('Escape', 'Escape', 'meta'))).toBe(true)
      cmdReleased(core)
      expect(currentLabel(core)).toBe('web')
      expect(toldWindows(windowMessages).at(-1)).toEqual({ sessionId: web, message: { type: 'hideSessionSwitcher' } })

      pressCycleKey(core, 2)
      core.keyPressed(web, press('Enter', 'Enter', 'meta'))
      expect(currentLabel(core)).toBe('Session 1 (~)')
    })

    it("takes a key pressed without Cmd as Cmd let go, for a release the window didn't see", () => {
      const { core } = startWithFiveSessions()

      pressCycleKey(core)
      expect(core.keyPressed(core.state().currentSessionId!, press('a', 'KeyA'))).toBe(true)

      expect(currentLabel(core)).toBe('zed')
    })

    it('closes without switching when Blind stops being the active app or the Hotkey hides it', () => {
      const { core, clock, effects, windowMessages } = startWithFiveSessions()
      const web = core.state().currentSessionId!

      pressCycleKey(core)
      clock.advance(sessionSwitcherDelayMilliseconds)
      core.focusLost()
      cmdReleased(core)
      expect(toldWindows(windowMessages).at(-1)).toEqual({ sessionId: web, message: { type: 'hideSessionSwitcher' } })
      expect(effects).toEqual([{ type: 'hideApp' }])

      core.hotkeyPressed()
      pressCycleKey(core)
      core.hotkeyPressed()
      cmdReleased(core)
      clock.advance(sessionSwitcherDelayMilliseconds)
      expect(currentLabel(core)).toBe('web')
      expect(sentOfType(windowMessages, 'showSessionSwitcher')).toHaveLength(1)
    })
  })

  describe('the session.cycleMode setting', () => {
    const banners = (effects: unknown[]) => effectsOfType(effects, 'showSessionBanner')
    const cycleKey = press('`', 'Backquote', 'meta')
    const backwardsCycleKey = press('~', 'Backquote', 'meta', 'shift')

    it('is switcher by default', () => {
      const { core } = startCore()

      expect(core.settings().session.cycleMode).toBe('switcher')
    })

    it("banner: each press of the shortcut swaps in the next Session at once, asking for the Session Banner there with the Session's Tab bar label", () => {
      const { core, clock, effects } = startWithFiveSessions()
      const [zed, , sessionOne] = core.state().sessions.map((session) => session.id)
      core.settingsChanged('{ "session": { "cycleMode": "banner" } }')

      core.keyPressed(core.state().currentSessionId!, cycleKey)
      core.keyPressed(core.state().currentSessionId!, cycleKey)
      core.keyPressed(core.state().currentSessionId!, backwardsCycleKey)
      clock.advance(sessionSwitcherDelayMilliseconds)
      cmdReleased(core)

      expect(effects).toEqual([
        { type: 'showSession', sessionId: zed },
        { type: 'showSessionBanner', sessionId: zed, label: 'zed' },
        { type: 'showSession', sessionId: sessionOne },
        { type: 'showSessionBanner', sessionId: sessionOne, label: 'Session 1' },
        { type: 'showSession', sessionId: zed },
        { type: 'showSessionBanner', sessionId: zed, label: 'zed' },
      ])
    })

    it('none: each press swaps in the next Session at once, with no Session Banner', () => {
      const { core, clock, effects } = startWithFiveSessions()
      const [zed, , sessionOne] = core.state().sessions.map((session) => session.id)
      core.settingsChanged('{ "session": { "cycleMode": "none" } }')

      core.keyPressed(core.state().currentSessionId!, cycleKey)
      core.keyPressed(core.state().currentSessionId!, cycleKey)
      clock.advance(sessionSwitcherDelayMilliseconds)
      cmdReleased(core)

      expect(effects).toEqual([
        { type: 'showSession', sessionId: zed },
        { type: 'showSession', sessionId: sessionOne },
      ])
    })

    it("swaps at once with the Command Palette's Next Session and Previous Session, asking for the Session Banner only in banner mode", () => {
      const { core, effects, windowMessages } = startWithFiveSessions()
      const [zed] = core.state().sessions.map((session) => session.id)

      for (const mode of ['switcher', 'none', 'banner']) {
        core.settingsChanged(`{ "session": { "cycleMode": "${mode}" } }`)
        chooseAction(core, 'Next Session')
        chooseAction(core, 'Previous Session')
      }

      expect(effectsOfType(effects, 'showSession')).toHaveLength(6)
      expect(sentOfType(windowMessages, 'showSessionSwitcher')).toEqual([])
      expect(banners(effects)).toEqual([
        { type: 'showSessionBanner', sessionId: zed, label: 'zed' },
        { type: 'showSessionBanner', sessionId: core.state().currentSessionId, label: 'web' },
      ])
    })

    it('rejects anything but switcher, banner or none, keeping switcher, telling the user', () => {
      const { core, effects } = startCore(undefined, '{ "session": { "cycleMode": "off" } }')

      expect(core.settings().session.cycleMode).toBe('switcher')
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['session.cycleMode'] }])
    })

    it('replaces sessionBanner, which is rejected by name', () => {
      const { effects } = startCore(undefined, '{ "sessionBanner": false }')

      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['sessionBanner'] }])
    })

    it('leaves Next Session and Previous Session out of the keyboard shortcuts, rejecting them by name', () => {
      const { core, effects } = startWithKeyboardShortcuts(
        '{ "nextSession": "Cmd+J", "previousSession": null, "newTab": "Cmd+Y" }'
      )

      expect(effects).toEqual([{ type: 'keyboardShortcutsRejected', actions: ['nextSession', 'previousSession'] }])
      expect(core.keyPressed(core.state().currentSessionId!, press('j', 'KeyJ', 'meta'))).toBe(false)
    })

    it('never asks for the Session Banner for any other way of changing the Current Session, or for the Hotkey', () => {
      const { core, shellHost, effects } = startWithFiveSessions()
      core.settingsChanged('{ "session": { "cycleMode": "banner", "withoutNameOrRootOnClose": "keep" } }')
      core.keyboardShortcutsChanged(closeSessionBound)
      const [, sessionTwo, , api] = core.state().sessions
      const swaps = () => effectsOfType(effects, 'showSession').length

      choosePaletteResult(core, searchPalette(core, 'ss ').find((result) => result.label === 'zed')!)
      core.menuBarSessionChosen(api.id)
      core.keyPressed(sessionTwo.id, closeSessionKey)
      chooseSession(core, sessionTwo.id)
      expect(swaps()).toBe(3)

      runAppAction(core, 'newSession')
      shellHost.exit(core.state().sessions.at(-1)!.tabs[0].panes[0].id)
      core.hotkeyPressed()
      core.hotkeyPressed()

      expect(swaps()).toBe(5)
      expect(effects).toContainEqual({ type: 'showApp', sessionId: core.state().currentSessionId })
      expect(banners(effects)).toEqual([])
    })

    it('never asks for the Session Banner while the app is hidden', () => {
      const { core, effects } = startWithFiveSessions()
      core.settingsChanged('{ "session": { "cycleMode": "banner" } }')
      core.hotkeyPressed()

      runAppAction(core, 'nextSession')

      expect(banners(effects)).toEqual([])
    })
  })
})

describe("a Session's last Tab closing", () => {
  it('swaps in the most recently used Open Session as the Current Session', () => {
    const { core, shellHost, clock, effects } = startCore()
    for (let created = 0; created < 2; created++) {
      clock.advance(1_000)
      runAppAction(core, 'newSession')
    }
    const [first, second] = core.state().sessions
    clock.advance(1_000)
    runAppAction(core, 'previousSession')
    clock.advance(1_000)
    runAppAction(core, 'previousSession')
    effects.length = 0

    shellHost.exit(first.tabs[0].panes[0].id)

    expect(core.state().currentSessionId).toBe(second.id)
    expect(effects).toEqual([
      { type: 'closeWindow', sessionId: first.id },
      { type: 'showSession', sessionId: second.id },
    ])
  })

  it('while the app is hidden, changes the Current Session without showing it', () => {
    const { core, shellHost, effects } = startCore()
    runAppAction(core, 'newSession')
    const [first, second] = core.state().sessions
    core.hotkeyPressed()
    effects.length = 0

    shellHost.exit(second.tabs[0].panes[0].id)

    expect(core.state().currentSessionId).toBe(first.id)
    expect(effects).toEqual([{ type: 'closeWindow', sessionId: second.id }])
  })

  it("of a Session that isn't the Current Session, keeps the Current Session", () => {
    const { core, shellHost, effects } = startCore()
    const first = core.state().sessions[0]
    runAppAction(core, 'newSession')
    const second = core.state().sessions[1]
    effects.length = 0

    shellHost.exit(first.tabs[0].panes[0].id)

    expect(core.state().currentSessionId).toBe(second.id)
    expect(effects).toEqual([{ type: 'closeWindow', sessionId: first.id }])
  })

  it('of the last Open Session, leaves no Current Session and hides the app', () => {
    const { core, shellHost, effects } = startCore()
    const session = core.state().sessions[0]

    shellHost.exit(session.tabs[0].panes[0].id)

    expect(core.state().currentSessionId).toBeUndefined()
    expect(effects).toEqual([{ type: 'closeWindow', sessionId: session.id }, { type: 'hideApp' }])
  })

  it('of the last Open Session while the app is hidden, requests only its window to close', () => {
    const { core, shellHost, effects } = startCore()
    const session = core.state().sessions[0]
    core.hotkeyPressed()
    effects.length = 0

    shellHost.exit(session.tabs[0].panes[0].id)

    expect(effects).toEqual([{ type: 'closeWindow', sessionId: session.id }])
  })
})

describe('the Hotkey', () => {
  it('hides the app when pressed after starting, since the app starts shown', () => {
    const { core, effects } = startCore()

    core.hotkeyPressed()

    expect(effects).toEqual([{ type: 'hideApp' }])
  })

  it('toggles between hiding and showing the app on each press', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id

    core.hotkeyPressed()
    core.hotkeyPressed()
    core.hotkeyPressed()

    expect(effects).toEqual([{ type: 'hideApp' }, { type: 'showApp', sessionId }, { type: 'hideApp' }])
  })

  it('shows the most recently used Session', () => {
    const { core, clock, effects } = startCore()
    const first = core.state().sessions[0]
    clock.advance(1_000)
    runAppAction(core, 'newSession')
    clock.advance(1_000)
    runAppAction(core, 'previousSession')
    core.hotkeyPressed()

    core.hotkeyPressed()

    expect(effects.at(-1)).toEqual({ type: 'showApp', sessionId: first.id })
  })

  it('with no Open Sessions, opens a new Session at the home directory and shows it', () => {
    const { core, shellHost, effects } = startCore(undefined, keepingWithoutNameOrRoot)
    const closed = core.state().sessions[0]
    shellHost.changeWorkingDirectory(closed.tabs[0].panes[0].id, '/Users/me/code/api')
    shellHost.exit(closed.tabs[0].panes[0].id)
    effects.length = 0

    core.hotkeyPressed()

    const session = core.state().sessions[1]
    expect(session.status).toBe('open')
    expect(core.state().currentSessionId).toBe(session.id)
    expect(shellHost.started.at(-1)).toEqual({ paneId: session.tabs[0].panes[0].id, workingDirectory: '/Users/me' })
    expect(effects).toEqual([{ type: 'showApp', sessionId: session.id }])
  })

  it('rejects an unknown setting, opening a new Session with no Open Sessions', () => {
    const { core, shellHost, effects } = startCore(
      undefined,
      '{ "hotkeyWithNoOpenSessions": "palette", "session": { "withoutNameOrRootOnClose": "keep" } }'
    )
    shellHost.exit(core.state().sessions[0].tabs[0].panes[0].id)

    core.hotkeyPressed()

    const session = core.state().sessions[1]
    expect(session.status).toBe('open')
    expect(effects[0]).toEqual({ type: 'settingsRejected', settings: ['hotkeyWithNoOpenSessions'] })
    expect(effects.at(-1)).toEqual({ type: 'showApp', sessionId: session.id })
  })
})

describe('launching Blind again while it runs', () => {
  it('shows the app with the Current Session when it is hidden', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().currentSessionId
    core.hotkeyPressed()
    effects.length = 0

    core.launchedAgain()

    expect(effects).toEqual([{ type: 'showApp', sessionId }])
  })

  it('leaves the app shown when it is shown, rather than hiding it as the Hotkey would', () => {
    const { core, effects } = startCore()

    core.launchedAgain()

    expect(effects).toEqual([])
  })

  it('with no Open Sessions, opens a new Session and shows it, as the Hotkey does', () => {
    const { core, effects } = startCore(undefined, undefined, true)

    core.launchedAgain()

    const session = core.state().sessions[0]
    expect(session.status).toBe('open')
    expect(core.state().currentSessionId).toBe(session.id)
    expect(effects).toEqual([{ type: 'showApp', sessionId: session.id }])
  })
})

describe('keyboard shortcuts', () => {
  it("toggle the Command Palette over the Session's window with Cmd+K by default", () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('k', 'KeyK', 'meta'))).toBe(true)
    expect(paletteShows(core, sessionId)).toBe(true)
    expect(core.keyPressed(sessionId, press('k', 'KeyK', 'meta'))).toBe(true)

    expect(paletteShows(core, sessionId)).toBe(false)
    expect(toldWindows(windowMessages)).toEqual([])
    expect(effects).toEqual([])
  })

  it("run iTerm2's default shortcuts on the Session", () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id
    const session = () => core.state().sessions[0]
    const tab = () => session().tabs.find((candidate) => candidate.id === session().focusedTabId)!

    core.keyPressed(sessionId, press('t', 'KeyT', 'meta'))
    expect(session().tabs).toHaveLength(2)
    core.keyPressed(sessionId, press('1', 'Digit1', 'meta'))
    expect(session().focusedTabId).toBe(session().tabs[0].id)
    core.keyPressed(sessionId, press('ArrowRight', 'ArrowRight', 'meta'))
    expect(session().focusedTabId).toBe(session().tabs[1].id)
    core.keyPressed(sessionId, press('ArrowLeft', 'ArrowLeft', 'meta'))
    expect(session().focusedTabId).toBe(session().tabs[0].id)
    core.keyPressed(sessionId, press('d', 'KeyD', 'meta'))
    expect(tab().layout).toMatchObject({ type: 'split', direction: 'vertical' })
    core.keyPressed(sessionId, press('D', 'KeyD', 'meta', 'shift'))
    expect(tab().layout).toMatchObject({ second: { type: 'split', direction: 'horizontal' } })
    core.keyPressed(sessionId, press('[', 'BracketLeft', 'meta'))
    expect(tab().focusedPaneId).toBe(tab().panes[1].id)
    core.keyPressed(sessionId, press(']', 'BracketRight', 'meta'))
    expect(tab().focusedPaneId).toBe(tab().panes[2].id)
    core.keyPressed(sessionId, press('ArrowLeft', 'ArrowLeft', 'meta', 'alt'))
    expect(tab().focusedPaneId).toBe(tab().panes[0].id)
    core.keyPressed(sessionId, press('w', 'KeyW', 'meta'))
    expect(tab().panes).toHaveLength(2)
    core.keyPressed(sessionId, press('n', 'KeyN', 'meta'))
    expect(core.state().sessions).toHaveLength(2)
    core.keyPressed(core.state().currentSessionId!, press('`', 'Backquote', 'meta'))
    cmdReleased(core)
    expect(core.state().currentSessionId).toBe(sessionId)
    core.keyPressed(sessionId, press('~', 'Backquote', 'meta', 'shift'))
    cmdReleased(core)
    expect(core.state().currentSessionId).not.toBe(sessionId)
    // A new Session and the two Session Switcher presses, each let go of at once, each swap a Session in.
    expect(effectsOfType(effects, 'showSession')).toHaveLength(3)
  })

  it('leave Cmd+Shift+] and Cmd+Shift+[ unbound by default', () => {
    const { core } = startCore()
    const sessionId = core.state().sessions[0].id
    const session = () => core.state().sessions[0]
    core.keyPressed(sessionId, press('t', 'KeyT', 'meta'))
    const focused = session().focusedTabId

    expect(core.keyPressed(sessionId, press('}', 'BracketRight', 'meta', 'shift'))).toBe(false)
    expect(core.keyPressed(sessionId, press('{', 'BracketLeft', 'meta', 'shift'))).toBe(false)
    expect(session().focusedTabId).toBe(focused)
  })

  it("leave every other key to the Pane's terminal", () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id

    for (const keyPress of [
      press('k', 'KeyK'),
      press('J', 'KeyJ', 'meta', 'shift'),
      press('k', 'KeyK', 'meta', 'control'),
      press('j', 'KeyJ', 'meta'),
      press('0', 'Digit0', 'meta'),
    ]) {
      expect(core.keyPressed(sessionId, keyPress)).toBe(false)
    }
    expect(effects).toEqual([])
  })

  it('follow the keyboard shortcuts file, which can rebind or unbind any action and bind app actions with no default', () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    core.keyboardShortcutsChanged(`{
      // Comments are allowed.
      "$schema": "./keyboard-shortcuts.schema.json",
      "openCommandPalette": "Cmd+P",
      "closePane": null,
      "openSettingsJson": "cmd + option + ,",
      "focusPaneLeft": "Ctrl+Shift+Left",
    }`)

    expect(core.keyPressed(sessionId, press('k', 'KeyK', 'meta'))).toBe(false)
    expect(core.keyPressed(sessionId, press('w', 'KeyW', 'meta'))).toBe(false)
    expect(core.keyPressed(sessionId, press('p', 'KeyP', 'meta'))).toBe(true)
    expect(core.keyPressed(sessionId, press('≤', 'Comma', 'meta', 'alt'))).toBe(true)
    expect(core.keyPressed(sessionId, press('ArrowLeft', 'ArrowLeft', 'control', 'shift'))).toBe(true)
    expect(core.keyPressed(sessionId, press('t', 'KeyT', 'meta'))).toBe(true)
    expect(toldWindows(windowMessages)).toEqual([])
    expect(paletteShows(core, sessionId)).toBe(true)
    expect(effects).toEqual([{ type: 'openSettingsFile' }])
  })

  it('bind Cmd+Comma to Open Settings, and leave Open Settings (JSON) and Open Keyboard Shortcuts (JSON) unbound', () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    expect(defaultKeyBindings.openSettingsJson).toBeNull()
    expect(defaultKeyBindings.openKeyboardShortcutsJson).toBeNull()
    expect(core.keyPressed(sessionId, press(',', 'Comma', 'meta'))).toBe(true)
    expect(toldWindows(windowMessages)).toEqual([])
    expect(paletteShowing(core, 'Setting')).toBe(true)
    expect(effects).toEqual([])
  })

  it('leave Cmd+Backspace unbound by default, so it reaches the Shell as Ctrl+U', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('Backspace', 'Backspace', 'meta'))).toBe(false)
    expect(effects).toEqual([])
  })

  it('leave Reset Command Palette Position unbound until the keyboard shortcuts file binds it', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('p', 'KeyP', 'meta', 'shift'))).toBe(false)
    core.keyboardShortcutsChanged('{ "resetCommandPalettePosition": "Cmd+Shift+P" }')

    expect(core.keyPressed(sessionId, press('p', 'KeyP', 'meta', 'shift'))).toBe(true)
    expect(effects).toEqual([{ type: 'clearPalettePosition' }])
  })

  it('open the keyboard shortcuts file with Open Keyboard Shortcuts (JSON), once bound', () => {
    const { core, effects } = startWithKeyboardShortcuts('{ "openKeyboardShortcutsJson": "Cmd+Alt+," }')

    expect(core.keyPressed(core.state().sessions[0].id, press('≤', 'Comma', 'meta', 'alt'))).toBe(true)
    expect(effects).toEqual([{ type: 'openKeyboardShortcutsFile' }])
  })

  it('reject keyBindings in the settings file, which binds nothing', () => {
    const { core, effects } = startCore(undefined, '{ "keyBindings": { "newTab": "Cmd+Y" } }')

    expect(core.keyPressed(core.state().sessions[0].id, press('y', 'KeyY', 'meta'))).toBe(false)
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['keyBindings'] }])
  })

  it('keep every shortcut, and every setting, while the keyboard shortcuts file is no JSON object', () => {
    const { core, effects } = startWithKeyboardShortcuts('{ "newTab": "Cmd+Y" }')
    core.settingsChanged('{ "pane": { "scrollBar": "visible" } }')
    const sessionId = core.state().sessions[0].id
    effects.length = 0

    core.keyboardShortcutsChanged('["Cmd+K"]')
    core.keyboardShortcutsUnreadable()

    expect(effects).toEqual([{ type: 'keyboardShortcutsUnreadable' }, { type: 'keyboardShortcutsUnreadable' }])
    expect(core.settings().pane.scrollBar).toBe('visible')
    expect(core.keyPressed(sessionId, press('y', 'KeyY', 'meta'))).toBe(true)
    expect(core.keyPressed(sessionId, press('t', 'KeyT', 'meta'))).toBe(false)
  })

  it('keep every shortcut while the settings file is no JSON object', () => {
    const { core, effects } = startWithKeyboardShortcuts('{ "newTab": "Cmd+Y" }')
    const sessionId = core.state().sessions[0].id

    core.settingsChanged('{ "pane": ')

    expect(effects).toEqual([{ type: 'settingsUnreadable' }])
    expect(core.keyPressed(sessionId, press('y', 'KeyY', 'meta'))).toBe(true)
  })

  it('leave the settings alone when the keyboard shortcuts file changes', () => {
    const { core, effects } = startCore(undefined, '{ "theme": "Gruvbox" }')
    effects.length = 0

    core.keyboardShortcutsChanged('{ "newTab": "Cmd+Y" }')

    expect(core.settings().theme).toBe('Gruvbox')
    expect(effects).toEqual([])
  })

  it("match a letter by its key's position while Option turns it into another character", () => {
    const { core, effects } = startWithKeyboardShortcuts('{ "openSettingsJson": "Cmd+Alt+D" }')
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('∂', 'KeyD', 'meta', 'alt'))).toBe(true)
    expect(core.keyPressed(sessionId, press('∂', 'KeyD', 'meta'))).toBe(false)
    expect(effects).toEqual([{ type: 'openSettingsFile' }])
  })

  it("take a configured shortcut away from the action it's bound to by default", () => {
    const { core } = startWithKeyboardShortcuts('{ "closeSession": "Cmd+W" }')
    core.settingsChanged(keepingWithoutNameOrRoot)
    const sessionId = core.state().sessions[0].id
    runAppAction(core, 'splitPaneVertically')

    core.keyPressed(sessionId, press('w', 'KeyW', 'meta'))

    expect(core.state().sessions[0].status).toBe('closed')
    expect(core.state().sessions[0].tabs[0].panes).toHaveLength(2)
  })

  it("reject unknown actions, shortcuts without a modifier or that can't be read, and repeated shortcuts", () => {
    const { core, effects } = startWithKeyboardShortcuts(`{
      "closeSession": "Cmd+W",
      "launchRockets": "Cmd+R",
      "newTab": "T",
      "nextTab": "Cmd+Hyper+]",
      "previousTab": 42,
      "renameTab": "Cmd+W",
    }`)
    const sessionId = core.state().sessions[0].id

    core.keyPressed(sessionId, press('{', 'BracketLeft', 'meta', 'shift'))
    core.keyPressed(sessionId, press('t', 'KeyT', 'meta'))

    expect(effects).toEqual([
      { type: 'keyboardShortcutsRejected', actions: ['launchRockets', 'newTab', 'nextTab', 'previousTab', 'renameTab'] },
    ])
    expect(core.state().sessions[0].tabs).toHaveLength(2)
    expect(core.state().sessions[0].focusedTabId).toBe(core.state().sessions[0].tabs[1].id)
  })

  it('bind Clear Screen and reject Clear Scrollback, which it replaced', () => {
    const { core, effects, windowMessages, shellHost } = startWithKeyboardShortcuts(
      '{ "clearScreen": "Cmd+L", "clearScrollback": "Cmd+Shift+L" }'
    )
    const sessionId = core.state().sessions[0].id
    const paneId = core.state().sessions[0].tabs[0].focusedPaneId

    core.keyPressed(sessionId, press('l', 'KeyL', 'meta'))

    expect(effects).toEqual([{ type: 'keyboardShortcutsRejected', actions: ['clearScrollback'] }])
    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'clearScreen', paneId } }])
    expect(shellHost.cleared).toEqual([paneId])
  })

  it("reject shortcuts without Cmd or Ctrl, which would take typed characters from the Pane's terminal", () => {
    const { core, effects } = startWithKeyboardShortcuts(
      '{ "newTab": "Shift+A", "nextTab": "Alt+X", "previousTab": "Ctrl+Shift+Left" }'
    )
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('A', 'KeyA', 'shift'))).toBe(false)
    expect(core.keyPressed(sessionId, press('≈', 'KeyX', 'alt'))).toBe(false)
    expect(effects).toEqual([{ type: 'keyboardShortcutsRejected', actions: ['newTab', 'nextTab'] }])
  })

  it("keep every default when the keyboard shortcuts file isn't an object", () => {
    const { core, effects } = startWithKeyboardShortcuts('["Cmd+K"]')

    expect(core.keyPressed(core.state().sessions[0].id, press('k', 'KeyK', 'meta'))).toBe(true)
    expect(effects[0]).toEqual({ type: 'keyboardShortcutsUnreadable' })
  })
})

describe('terminal input', () => {
  it("searches the focused Pane's scrollback with Cmd+F", () => {
    const { core, effects, windowMessages, sessionId, topRight } = startWithThreePanes()
    focusPane(core, topRight)

    expect(core.keyPressed(sessionId, press('f', 'KeyF', 'meta'))).toBe(true)

    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'findInPane', paneId: topRight } }])
    expect(effects).toEqual([])
  })

  it("clears the focused Pane's screen with Cmd+Shift+K, in its window's terminal and in its headless terminal", () => {
    const { core, effects, windowMessages, shellHost, sessionId, left } = startWithThreePanes()
    focusPane(core, left)

    expect(core.keyPressed(sessionId, press('K', 'KeyK', 'meta', 'shift'))).toBe(true)

    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'clearScreen', paneId: left } }])
    expect(shellHost.cleared).toEqual([left])
    expect(effects).toEqual([])
  })

  it("keeps a Pane's scrollback for Restore after Clear Screen", () => {
    const before = startWithThreePanes()
    reportScrollback(before.core, before.left, '$ ls\r\nsrc')
    focusPane(before.core, before.left)

    before.core.keyPressed(before.sessionId, press('K', 'KeyK', 'meta', 'shift'))
    const after = startCore(before.stateStore)

    expect(after.core.scrollback(before.left)).toEqual({ text: '$ ls\r\nsrc', savedAt: 1_000 })
  })

  it("copies with Cmd+C and pastes with Cmd+V in the Session's window", () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('c', 'KeyC', 'meta'))).toBe(true)
    expect(core.keyPressed(sessionId, press('v', 'KeyV', 'meta'))).toBe(true)

    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'copy' } }])
    expect(effects).toEqual([{ type: 'paste', sessionId }])
  })
})

describe("a link's target", () => {
  it("finds a relative path from the Pane's working directory, without a line and column after it", () => {
    const { core, shellHost, left, topRight } = startWithThreePanes()
    shellHost.changeWorkingDirectory(left, '/Users/me/code/api')

    expect(core.linkTarget(left, '../web/./src/app.ts:12:3')).toEqual({
      type: 'path',
      path: '/Users/me/code/web/src/app.ts',
    })
    expect(core.linkTarget(topRight, 'notes.md:7')).toEqual({ type: 'path', path: '/Users/me/notes.md' })
  })

  it('takes an absolute path as it is, and a path from ~ from the home directory', () => {
    const { core, shellHost, left } = startWithThreePanes()
    shellHost.changeWorkingDirectory(left, '/Users/me/code/api')

    expect(core.linkTarget(left, '/etc/hosts')).toEqual({ type: 'path', path: '/etc/hosts' })
    expect(core.linkTarget(left, '~/notes.md')).toEqual({ type: 'path', path: '/Users/me/notes.md' })
    expect(core.linkTarget(left, '~')).toEqual({ type: 'path', path: '/Users/me' })
  })

  it('opens a URL as it is', () => {
    const { core, left } = startWithThreePanes()

    expect(core.linkTarget(left, 'https://example.com/a:8080')).toEqual({ type: 'url', url: 'https://example.com/a:8080' })
  })

  it("is absent for a Pane that doesn't exist", () => {
    const { core } = startCore()

    expect(core.linkTarget('pane-404', 'notes.md')).toBeUndefined()
  })
})

describe('dismissing the Command Palette', () => {
  it('leaves the app shown over the Current Session', () => {
    const { core, effects } = startCore()

    dismissPalette(core)

    expect(effects).toEqual([])
  })
})

describe('focus loss', () => {
  it("hides the app while it's shown", () => {
    const { core, effects } = startCore()

    core.focusLost()

    expect(effects).toEqual([{ type: 'hideApp' }])
  })

  it('requests nothing while the app is hidden', () => {
    const { core, effects } = startCore()
    core.hotkeyPressed()
    effects.length = 0

    core.focusLost()

    expect(effects).toEqual([])
  })

  it('leaves the app hidden, so the next Hotkey press shows it', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id
    core.focusLost()

    core.hotkeyPressed()

    expect(effects).toEqual([{ type: 'hideApp' }, { type: 'showApp', sessionId }])
  })
})

describe('a new Tab', () => {
  it("starts its Shell in the current Pane's working directory and becomes the focused Tab", () => {
    const { core, shellHost } = startCore()
    const session = core.state().sessions[0]
    shellHost.changeWorkingDirectory(session.tabs[0].panes[0].id, '/Users/me/code/api')

    runAppAction(core, 'newTab')

    const { tabs, focusedTabId } = core.state().sessions[0]
    expect(tabs).toHaveLength(2)
    expect(focusedTabId).toBe(tabs[1].id)
    expect(tabs[1].panes[0].workingDirectory).toBe('/Users/me/code/api')
    expect(shellHost.started.at(-1)).toEqual({ paneId: tabs[1].panes[0].id, workingDirectory: '/Users/me/code/api' })
  })
})

describe('splitting a Pane', () => {
  it("starts a new Pane's Shell in the current Pane's working directory and focuses the new Pane", () => {
    const { core, shellHost } = startCore()
    const session = core.state().sessions[0]
    const firstPaneId = session.tabs[0].panes[0].id
    shellHost.changeWorkingDirectory(firstPaneId, '/Users/me/code/api')

    runAppAction(core, 'splitPaneVertically')

    const tab = core.state().sessions[0].tabs[0]
    expect(tab.panes.map((pane) => pane.workingDirectory)).toEqual(['/Users/me/code/api', '/Users/me/code/api'])
    expect(tab.focusedPaneId).toBe(tab.panes[1].id)
    expect(shellHost.started.at(-1)).toEqual({ paneId: tab.panes[1].id, workingDirectory: '/Users/me/code/api' })
  })

  it('halves the Pane side by side when vertical and stacked when horizontal, nesting without limit', () => {
    const { core } = startCore()

    runAppAction(core, 'splitPaneVertically')
    runAppAction(core, 'splitPaneHorizontally')
    runAppAction(core, 'splitPaneVertically')

    const tab = core.state().sessions[0].tabs[0]
    const [left, topRight, bottomRightLeft, bottomRightRight] = tab.panes.map((pane) => pane.id)
    expect(tabView(core, tab.id).panes).toEqual([
      { paneId: left, x: 0, y: 0, width: 0.5, height: 1 },
      { paneId: topRight, x: 0.5, y: 0, width: 0.5, height: 0.5 },
      { paneId: bottomRightLeft, x: 0.5, y: 0.5, width: 0.25, height: 0.5 },
      { paneId: bottomRightRight, x: 0.75, y: 0.5, width: 0.25, height: 0.5 },
    ])
  })
})

describe('moving focus between Panes', () => {
  function focusedPaneId (core: ReturnType<typeof startCore>['core']) {
    return core.state().sessions[0].tabs[0].focusedPaneId
  }

  it('goes to the previous and next Pane in layout order, wrapping around', () => {
    const { core, left, topRight, bottomRight } = startWithThreePanes()

    runAppAction(core, 'previousPane')
    expect(focusedPaneId(core)).toBe(topRight)

    runAppAction(core, 'previousPane')
    runAppAction(core, 'previousPane')
    expect(focusedPaneId(core)).toBe(bottomRight)

    runAppAction(core, 'nextPane')
    expect(focusedPaneId(core)).toBe(left)
  })

  it('goes to the neighbouring Pane in a direction', () => {
    const { core, left, topRight, bottomRight } = startWithThreePanes()

    runAppAction(core, 'focusPaneUp')
    expect(focusedPaneId(core)).toBe(topRight)

    runAppAction(core, 'focusPaneDown')
    expect(focusedPaneId(core)).toBe(bottomRight)

    runAppAction(core, 'focusPaneLeft')
    expect(focusedPaneId(core)).toBe(left)
  })

  it('goes to the earliest Pane in layout order when several touch the same length of edge', () => {
    const { core, left, topRight } = startWithThreePanes()
    focusPane(core, left)

    runAppAction(core, 'focusPaneRight')

    expect(focusedPaneId(core)).toBe(topRight)
  })

  it("stays put when there's no Pane in that direction", () => {
    const { core, topRight } = startWithThreePanes()
    focusPane(core, topRight)

    runAppAction(core, 'focusPaneUp')
    runAppAction(core, 'focusPaneRight')

    expect(focusedPaneId(core)).toBe(topRight)
  })

  it('focuses a Pane by its id, as a click on it does', () => {
    const { core, left } = startWithThreePanes()

    focusPane(core, left)

    expect(focusedPaneId(core)).toBe(left)
  })
})

describe('closing a Pane', () => {
  it('stops its Shell and lets its sibling fill the space, focusing the sibling', () => {
    const { core, shellHost, tabId, left, topRight, bottomRight } = startWithThreePanes()

    runAppAction(core, 'closePane')

    expect(shellHost.stopped).toEqual([bottomRight])
    expect(tabView(core, tabId).panes).toEqual([
      { paneId: left, x: 0, y: 0, width: 0.5, height: 1 },
      { paneId: topRight, x: 0.5, y: 0, width: 0.5, height: 1 },
    ])
    expect(core.state().sessions[0].tabs[0].focusedPaneId).toBe(topRight)
  })

  it('happens when its Shell exits, keeping the focus where it was', () => {
    const { core, shellHost, tabId, left, topRight, bottomRight } = startWithThreePanes()

    shellHost.exit(left)

    expect(tabView(core, tabId).panes).toEqual([
      { paneId: topRight, x: 0, y: 0, width: 1, height: 0.5 },
      { paneId: bottomRight, x: 0, y: 0.5, width: 1, height: 0.5 },
    ])
    expect(core.state().sessions[0].tabs[0].focusedPaneId).toBe(bottomRight)
  })

  it('focuses the Pane nearest to it in the split that fills its space', () => {
    const { core, left, topRight } = startWithThreePanes()
    focusPane(core, left)

    runAppAction(core, 'closePane')

    expect(core.state().sessions[0].tabs[0].focusedPaneId).toBe(topRight)
  })

  it('as the last Pane of a Tab, closes the Tab and leaves the Session open', () => {
    const { core, effects } = startCore()
    runAppAction(core, 'newTab')
    const [first] = core.state().sessions[0].tabs

    runAppAction(core, 'closePane')

    const session = core.state().sessions[0]
    expect(session.status).toBe('open')
    expect(session.tabs.map((tab) => tab.id)).toEqual([first.id])
    expect(session.focusedTabId).toBe(first.id)
    expect(effects).toEqual([])
  })

  it('as the last Pane of the last Tab, closes the Session and requests its window to close', () => {
    const { core, effects } = startCore(undefined, keepingWithoutNameOrRoot)
    const sessionId = core.state().sessions[0].id

    runAppAction(core, 'closePane')

    expect(core.state().sessions[0].status).toBe('closed')
    expect(effects[0]).toEqual({ type: 'closeWindow', sessionId })
  })

  it("ignores the stopped Shell's exit that follows", () => {
    const { core, shellHost, bottomRight } = startWithThreePanes()
    runAppAction(core, 'closePane')
    const announced: unknown[] = []
    core.onStateChange((state) => announced.push(state))

    shellHost.exit(bottomRight)

    expect(announced).toEqual([])
  })

  describe('running a program', () => {
    it('asks for confirmation naming the program, leaving the Pane and its Shell as they were', () => {
      const { core, shellHost, effects, bottomRight } = startWithThreePanes()
      shellHost.changeRunningProgram(bottomRight, 'vim')
      const before = core.state()
      effects.length = 0

      runAppAction(core, 'closePane')

      expect(effects).toEqual([{ type: 'confirmClosePane', paneId: bottomRight, program: 'vim' }])
      expect(core.state()).toBe(before)
      expect(shellHost.stopped).toEqual([])
    })

    it('closes without asking once the program stops and its Shell is back at its prompt', () => {
      const { core, shellHost, effects, bottomRight } = startWithThreePanes()
      shellHost.changeRunningProgram(bottomRight, 'vim')
      shellHost.changeRunningProgram(bottomRight, undefined)
      effects.length = 0

      runAppAction(core, 'closePane')

      expect(effects).toEqual([])
      expect(shellHost.stopped).toEqual([bottomRight])
    })

    it('once confirmed, closes the Pane and stops its Shell', () => {
      const { core, shellHost, tabId, left, topRight, bottomRight } = startWithThreePanes()
      shellHost.changeRunningProgram(bottomRight, 'vim')
      runAppAction(core, 'closePane')

      core.closePaneConfirmed(bottomRight)

      expect(shellHost.stopped).toEqual([bottomRight])
      expect(tabView(core, tabId).panes).toEqual([
        { paneId: left, x: 0, y: 0, width: 0.5, height: 1 },
        { paneId: topRight, x: 0.5, y: 0, width: 0.5, height: 1 },
      ])
    })

    it('as the last Pane of a Tab, asks the same way, and once confirmed closes the Tab', () => {
      const { core, shellHost, effects } = startCore()
      runAppAction(core, 'newTab')
      const [first, last] = core.state().sessions[0].tabs
      const pane = last.panes[0].id
      shellHost.changeRunningProgram(pane, 'claude')
      effects.length = 0

      runAppAction(core, 'closePane')
      expect(effects).toEqual([{ type: 'confirmClosePane', paneId: pane, program: 'claude' }])
      expect(core.state().sessions[0].tabs.map((tab) => tab.id)).toEqual([first.id, last.id])

      core.closePaneConfirmed(pane)
      expect(core.state().sessions[0].tabs.map((tab) => tab.id)).toEqual([first.id])
      expect(shellHost.stopped).toEqual([pane])
    })

    it('once confirmed after its Shell exited and took the Pane with it, does nothing more', () => {
      const { core, shellHost, bottomRight } = startWithThreePanes()
      shellHost.changeRunningProgram(bottomRight, 'vim')
      runAppAction(core, 'closePane')
      shellHost.exit(bottomRight)
      const before = core.state()

      core.closePaneConfirmed(bottomRight)

      expect(core.state()).toBe(before)
      expect(shellHost.stopped).toEqual([])
    })
  })
})

describe('switching Tabs', () => {
  function startWithThreeTabs () {
    const started = startCore()
    const sessionId = started.core.state().sessions[0].id
    runAppAction(started.core, 'newTab')
    runAppAction(started.core, 'newTab')
    const tabIds = started.core.state().sessions[0].tabs.map((tab) => tab.id)
    return { ...started, sessionId, tabIds }
  }

  it('focuses the Tab at a position', () => {
    const { core, tabIds } = startWithThreeTabs()

    runAppAction(core, 'focusTab1')

    expect(core.state().sessions[0].focusedTabId).toBe(tabIds[0])
  })

  it("keeps the focused Tab when there's no Tab at that position", () => {
    const { core, tabIds } = startWithThreeTabs()

    runAppAction(core, 'focusTab4')

    expect(core.state().sessions[0].focusedTabId).toBe(tabIds[2])
  })

  it('moves to the previous and next Tab', () => {
    const { core, tabIds } = startWithThreeTabs()
    runAppAction(core, 'focusTab2')

    runAppAction(core, 'previousTab')
    expect(core.state().sessions[0].focusedTabId).toBe(tabIds[0])

    runAppAction(core, 'nextTab')
    runAppAction(core, 'nextTab')
    expect(core.state().sessions[0].focusedTabId).toBe(tabIds[2])
  })

  it('moves to the shown Tab to the right with Cmd+Right and to the left with Cmd+Left, wrapping around from the last Tab to the first and back and passing over Hidden Tabs', () => {
    const { core, sessionId, tabIds } = startWithThreeTabs()
    const [a, b, c] = tabIds
    const session = () => core.state().sessions[0]

    expect(core.keyPressed(sessionId, press('ArrowRight', 'ArrowRight', 'meta'))).toBe(true)
    expect(session().focusedTabId).toBe(a)
    expect(core.keyPressed(sessionId, press('ArrowLeft', 'ArrowLeft', 'meta'))).toBe(true)
    expect(session().focusedTabId).toBe(c)
    core.keyPressed(sessionId, press('ArrowLeft', 'ArrowLeft', 'meta'))
    expect(session().focusedTabId).toBe(b)

    runAppAction(core, 'hideTab')
    core.keyPressed(sessionId, press('ArrowLeft', 'ArrowLeft', 'meta'))
    expect(session().focusedTabId).toBe(a)
    core.keyPressed(sessionId, press('ArrowRight', 'ArrowRight', 'meta'))
    expect(session().focusedTabId).toBe(c)
  })

  it("starts a new Tab in the focused Tab's Pane's working directory", () => {
    const { core, shellHost } = startWithThreeTabs()
    const firstPaneId = core.state().sessions[0].tabs[0].panes[0].id
    shellHost.changeWorkingDirectory(firstPaneId, '/Users/me/code/web')

    runAppAction(core, 'focusTab1')
    runAppAction(core, 'newTab')

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/web')
  })
})

describe('hiding a Tab', () => {
  // Tabs A, B and C, with C focused.
  function startWithThreeTabs (config?: string) {
    const started = startCore(undefined, config)
    const sessionId = started.core.state().sessions[0].id
    runAppAction(started.core, 'newTab')
    runAppAction(started.core, 'newTab')
    const [a, b, c] = started.core.state().sessions[0].tabs.map((tab) => tab.id)
    const session = () => started.core.state().sessions[0]
    const hiddenTabs = () => session().tabs.filter((tab) => tab.hidden).map((tab) => tab.id)
    return { ...started, sessionId, a, b, c, session, hiddenTabs }
  }

  it('hides the Current Tab with Cmd+H, focusing the shown Tab to its right', () => {
    const { core, sessionId, a, b, session, hiddenTabs } = startWithThreeTabs()
    runAppAction(core, 'focusTab1')

    expect(core.keyPressed(sessionId, press('h', 'KeyH', 'meta'))).toBe(true)

    expect(hiddenTabs()).toEqual([a])
    expect(session().focusedTabId).toBe(b)
  })

  it("keeps the Hidden Tab's Shells running", () => {
    const { core, shellHost, c, session } = startWithThreeTabs()
    runAppAction(core, 'splitPaneVertically')
    const paneIds = session().tabs.find((tab) => tab.id === c)!.panes.map((pane) => pane.id)

    runAppAction(core, 'hideTab')

    expect(shellHost.stopped).toEqual([])
    expect(panesIn(core.state()).map((pane) => pane.id)).toEqual(expect.arrayContaining(paneIds))
  })

  it('focuses the last shown Tab after hiding the rightmost one, passing over Hidden Tabs', () => {
    const { core, a, b, c, session, hiddenTabs } = startWithThreeTabs()
    runAppAction(core, 'focusTab2')
    runAppAction(core, 'hideTab')

    runAppAction(core, 'hideTab')

    expect(hiddenTabs()).toEqual([b, c])
    expect(session().focusedTabId).toBe(a)
  })

  it("leaves the Session's only shown Tab shown", () => {
    const { core, a, b, c, session, hiddenTabs } = startWithThreeTabs()
    runAppAction(core, 'hideTab')
    runAppAction(core, 'hideTab')

    runAppAction(core, 'hideTab')

    expect(hiddenTabs()).toEqual([b, c])
    expect(session().focusedTabId).toBe(a)
  })

  it('is offered in the Command Palette as Hide Tab', () => {
    const { core, sessionId, c, hiddenTabs } = startWithThreeTabs()
    const hideTab = searchPalette(core, 'Hide Tab').find((row) => typeOfRow(row) === 'action')

    expect(hideTab).toMatchObject({ label: 'Hide Tab', kind: 'Action' })
    choosePaletteResult(core, hideTab!)

    expect(hiddenTabs()).toEqual([c])
    expect(core.state().currentSessionId).toBe(sessionId)
  })

  it('leaves Hidden Tabs out of the positions Cmd+1 to Cmd+9 focus', () => {
    const { core, sessionId, a, c, session } = startWithThreeTabs()
    runAppAction(core, 'focusTab2')
    runAppAction(core, 'hideTab')

    core.keyPressed(sessionId, press('2', 'Digit2', 'meta'))
    expect(session().focusedTabId).toBe(c)

    runAppAction(core, 'focusTab1')
    runAppAction(core, 'focusTab3')
    expect(session().focusedTabId).toBe(a)
  })

  it('passes over Hidden Tabs moving to the previous and next Tab', () => {
    const { core, a, c, session } = startWithThreeTabs()
    runAppAction(core, 'focusTab2')
    runAppAction(core, 'hideTab')

    runAppAction(core, 'previousTab')
    expect(session().focusedTabId).toBe(a)

    runAppAction(core, 'nextTab')
    expect(session().focusedTabId).toBe(c)

    runAppAction(core, 'nextTab')
    expect(session().focusedTabId).toBe(a)
  })

  it('passes over Hidden Tabs when the Current Tab closes', () => {
    const { core, a, session } = startWithThreeTabs()
    runAppAction(core, 'focusTab2')
    runAppAction(core, 'hideTab')

    runAppAction(core, 'closePane')

    expect(session().focusedTabId).toBe(a)
  })

  it('shows a Hidden Tab again when the last shown Tab closes, as the Current Tab', () => {
    const { core, b, session, hiddenTabs } = startWithThreeTabs()
    runAppAction(core, 'focusTab2')
    runAppAction(core, 'hideTab')
    runAppAction(core, 'closePane')

    runAppAction(core, 'closePane')

    expect(session().status).toBe('open')
    expect(session().focusedTabId).toBe(b)
    expect(hiddenTabs()).toEqual([])
  })

  describe('coming back', () => {
    // Tab A hidden, with B focused.
    function startWithHiddenTab (config?: string) {
      const started = startWithThreeTabs(config)
      runAppAction(started.core, 'focusTab1')
      runAppAction(started.core, 'hideTab')
      const tabOrder = () => started.session().tabs.map((tab) => tab.id)
      return { ...started, tabOrder }
    }

    it('happens when the Hidden Tab is chosen in the Command Palette, moving it after the other Tabs', () => {
      const { core, a, b, c, session, hiddenTabs, tabOrder } = startWithHiddenTab()
      const result = tabRow(core, searchPalette(core, 'tt '), a)

      choosePaletteResult(core, result)

      expect(hiddenTabs()).toEqual([])
      expect(session().focusedTabId).toBe(a)
      expect(tabOrder()).toEqual([b, c, a])
    })

    it('keeps the Tab at its place when the return position setting is original', () => {
      const { core, effects, a, b, c, tabOrder } = startWithHiddenTab('{ "hiddenTab": { "returnPosition": "original" } }')
      const result = tabRow(core, searchPalette(core, 'tt '), a)

      choosePaletteResult(core, result)

      expect(effects).not.toContainEqual(expect.objectContaining({ type: 'settingsRejected' }))
      expect(tabOrder()).toEqual([a, b, c])
    })

    it('puts the Tab after the others when the return position setting is end, its default', () => {
      expect(defaultSettings.hiddenTab.returnPosition).toBe('end')
      const { core, b, c, a, tabOrder } = startWithHiddenTab('{ "hiddenTab": { "returnPosition": "end" } }')

      choosePaletteResult(core, tabRow(core, searchPalette(core, 'tt '), a))

      expect(tabOrder()).toEqual([b, c, a])
    })

    it("doesn't happen when one of its Panes gains Activity", () => {
      const { core, a, session, hiddenTabs } = startWithHiddenTab()
      const paneId = session().tabs.find((tab) => tab.id === a)!.panes[0].id

      reportNotification(core, paneId)

      expect(tabView(core, a).activity).toBe(true)
      expect(hiddenTabs()).toEqual([a])
    })

    it('happens when one of its Panes is chosen in the Activity Sidebar', () => {
      const { core, a, session, hiddenTabs } = startWithHiddenTab()
      const paneId = session().tabs.find((tab) => tab.id === a)!.panes[0].id
      reportNotification(core, paneId)

      chooseActivitySidebarPane(core, paneId)

      expect(hiddenTabs()).toEqual([])
      expect(session().focusedTabId).toBe(a)
    })

    it("doesn't happen on Restore, which keeps the Tab hidden", () => {
      const { stateStore, a } = startWithHiddenTab()

      const relaunched = startCore(stateStore).core

      expect(relaunched.state().sessions[0].tabs.filter((tab) => tab.hidden).map((tab) => tab.id)).toEqual([a])
    })

    it('is offered in the Command Palette by results that mark the Hidden Tab and its Panes', () => {
      const { core, a, b, session } = startWithHiddenTab(listingFlat)
      const [hiddenPane, shownPane] = [a, b].map((tabId) => session().tabs.find((tab) => tab.id === tabId)!.panes[0].id)
      const rows = searchPalette(core, '')

      expect(tabRow(core, rows, a)).toMatchObject({ hiddenTab: true })
      expect(paneRow(core, rows, hiddenPane)).toMatchObject({ hiddenTab: true })
      expect(tabRow(core, rows, b)).toMatchObject({ hiddenTab: false })
      expect(paneRow(core, rows, shownPane)).toMatchObject({ hiddenTab: false })
    })

    it('marks the Hidden Tab in the nested view, with its Panes under it', () => {
      const { core, a } = startWithHiddenTab('{ "commandPalette": { "nesting": "nested" } }')
      choosePaletteResult(core, tabRow(core, searchPalette(core, 'tt '), a))
      runAppAction(core, 'splitPaneVertically')
      runAppAction(core, 'hideTab')

      const nested = searchPalette(core, '').filter((row) => typeOfRow(row) === 'tab' || typeOfRow(row) === 'pane')

      expect(nested.map((row) => [row.level, row.hiddenTab])).toEqual([
        [1, false],
        [1, false],
        [1, true],
        [2, true],
        [2, true],
      ])
    })

    it("counts the Session's Hidden Tabs with Activity for the Tab bar, leaving out the others", () => {
      const { core, sessionId, a, b, session } = startWithHiddenTab()
      runAppAction(core, 'hideTab')
      const paneOf = (tabId: string) => session().tabs.find((tab) => tab.id === tabId)!.panes[0].id
      expect(sessionView(core, sessionId).hiddenTabsWithActivity).toBe(0)

      reportNotification(core, paneOf(a))
      expect(sessionView(core, sessionId).hiddenTabsWithActivity).toBe(1)

      reportNotification(core, paneOf(b))
      expect(sessionView(core, sessionId).hiddenTabsWithActivity).toBe(2)

      chooseActivitySidebarPane(core, paneOf(a))
      expect(sessionView(core, sessionId).hiddenTabsWithActivity).toBe(1)
    })

    it('rejects any other return position, keeping end', () => {
      const { core, effects } = startWithHiddenTab('{ "hiddenTab": { "returnPosition": "start" } }')

      expect(effects).toContainEqual({ type: 'settingsRejected', settings: ['hiddenTab.returnPosition'] })
      expect(core.settings().hiddenTab.returnPosition).toBe('end')
    })
  })
})

describe("a Tab's title", () => {
  it("is the working directory's folder name while the Shell is idle, following directory changes", () => {
    const { core, shellHost } = startCore()
    const tab = core.state().sessions[0].tabs[0]
    expect(tabView(core, tab.id).title).toBe('me')

    shellHost.changeWorkingDirectory(tab.panes[0].id, '/Users/me/code/api')

    expect(tabView(core, tab.id).title).toBe('api')
  })

  it('is the running program while one runs, and the folder name again once it ends', () => {
    const { core, shellHost } = startCore()
    const tab = core.state().sessions[0].tabs[0]

    shellHost.changeRunningProgram(tab.panes[0].id, 'vim')
    expect(tabView(core, tab.id).title).toBe('vim')

    shellHost.changeRunningProgram(tab.panes[0].id, undefined)
    expect(tabView(core, tab.id).title).toBe('me')
  })
})

describe('renaming a Tab', () => {
  // A Session whose second Tab, which is focused, runs vim.
  function startWithVim () {
    const started = startCore()
    const { core, shellHost } = started
    const sessionId = core.state().sessions[0].id
    runAppAction(core, 'newTab')
    const tab = core.state().sessions[0].tabs[1]
    shellHost.changeRunningProgram(tab.panes[0].id, 'vim')
    return { ...started, sessionId, tabId: tab.id, paneId: tab.panes[0].id }
  }

  it("asks for a title, suggesting the focused Tab's current title", () => {
    const { core, effects, windowMessages, sessionId, tabId } = startWithVim()

    chooseAction(core, 'Rename Tab')
    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'vim' })
    answerPrompt(core, 'notes')
    expect(paletteShows(core, sessionId)).toBe(false)
    expect(tabView(core, tabId).title).toBe('notes')
    chooseAction(core, 'Rename Tab')
    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'notes' })

    expect(toldWindows(windowMessages)).toEqual([])
    expect(effects).toEqual([])
  })

  it('fixes the title, whatever the Pane runs or wherever it moves', () => {
    const { core, shellHost, tabId, paneId } = startWithVim()

    renameTab(core, tabId, 'notes')
    shellHost.changeRunningProgram(paneId, undefined)
    shellHost.changeWorkingDirectory(paneId, '/Users/me/code/api')

    expect(tabView(core, tabId).title).toBe('notes')
  })

  it('goes back to the live title once cleared, by the action or by a blank title', () => {
    const { core, tabId } = startWithVim()

    renameTab(core, tabId, 'notes')
    chooseAction(core, 'Clear Tab Title')
    expect(tabView(core, tabId).title).toBe('vim')

    renameTab(core, tabId, 'notes')
    renameTab(core, tabId, '  ')
    expect(tabView(core, tabId).title).toBe('vim')
  })

  it('keeps the fixed title through Restore', () => {
    const before = startWithVim()
    renameTab(before.core, before.tabId, 'notes')

    const after = startCore(before.stateStore)

    expect(tabView(after.core, before.tabId).title).toBe('notes')
  })
})

describe("the Rename Tab suggestion from a Pane's Program Title", () => {
  // A Session whose only Pane runs the program.
  function startRunning (program: string, config?: string) {
    const started = startCore(undefined, config)
    const sessionId = started.core.state().sessions[0].id
    const tab = started.core.state().sessions[0].tabs[0]
    started.shellHost.changeRunningProgram(tab.panes[0].id, program)
    return { ...started, sessionId, tabId: tab.id, paneId: tab.panes[0].id }
  }

  it("suggests Claude Code's title, without its status glyph", () => {
    const { core, shellHost, windowMessages, sessionId, paneId } = startRunning('claude')

    shellHost.setTitle(paneId, '✳ triage-39')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'triage-39' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it("leaves out any other program's title by default", () => {
    const { core, shellHost, windowMessages, sessionId, paneId } = startRunning('nvim')

    shellHost.setTitle(paneId, 'notes.md')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'nvim' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it("set to all, suggests any program's title", () => {
    const { core, shellHost, windowMessages, sessionId, paneId } = startRunning(
      'nvim',
      '{ "tab": { "renameSuggestion": "all" } }'
    )

    shellHost.setTitle(paneId, 'notes.md')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'notes.md' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it('is claude by default', () => {
    const { core } = startCore()

    expect(core.settings().tab.renameSuggestion).toBe('claude')
  })

  it('rejects anything else, keeping claude', () => {
    const { core, effects } = startCore(undefined, '{ "tab": { "renameSuggestion": "nvim" } }')

    expect(core.settings().tab.renameSuggestion).toBe('claude')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['tab.renameSuggestion'] }])
  })

  it('ignores a title set while the Shell is idle at its prompt, such as a zsh theme sets', () => {
    const { core, shellHost, windowMessages } = startCore(undefined, '{ "tab": { "renameSuggestion": "all" } }')
    const session = core.state().sessions[0]
    const tab = session.tabs[0]

    shellHost.setTitle(tab.panes[0].id, 'me@mac: ~')
    shellHost.changeRunningProgram(tab.panes[0].id, 'htop')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, session.id)).toEqual({ asks: tabTitlePrompt, text: 'htop' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it('drops the title once its program stops, even when the same program starts again', () => {
    const { core, shellHost, windowMessages, sessionId, paneId } = startRunning('claude')

    shellHost.setTitle(paneId, '✳ triage-39')
    shellHost.changeRunningProgram(paneId, undefined)
    shellHost.changeRunningProgram(paneId, 'claude')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'claude' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it('drops the title the program clears', () => {
    const { core, shellHost, windowMessages, sessionId, paneId } = startRunning('claude')

    shellHost.setTitle(paneId, '✳ triage-39')
    shellHost.setTitle(paneId, '')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'claude' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it("changes no state when only Claude Code's status glyph turns", () => {
    const { core, shellHost, paneId } = startRunning('claude')
    shellHost.setTitle(paneId, '◐ triage-39')
    const changes: unknown[] = []
    core.onStateChange((state) => changes.push(state))

    shellHost.setTitle(paneId, '◑ triage-39')

    expect(changes).toEqual([])
  })

  it("leaves the Tab's title as it was, in the Tab bar and the Command Palette", () => {
    const { core, shellHost, tabId, paneId } = startRunning('claude')

    shellHost.setTitle(paneId, '✳ triage-39')

    expect(tabView(core, tabId).title).toBe('claude')
  })

  it('suggests the title over the fixed title the Tab was renamed to', () => {
    const { core, shellHost, windowMessages, sessionId, tabId, paneId } = startRunning('claude')

    renameTab(core, tabId, 'notes')
    shellHost.setTitle(paneId, '✳ triage-39')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'triage-39' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it("takes the focused Pane's title alone", () => {
    const { core, shellHost, windowMessages, sessionId, paneId } = startRunning('claude')

    runAppAction(core, 'splitPaneVertically')
    shellHost.setTitle(paneId, '✳ triage-39')
    chooseAction(core, 'Rename Tab')

    expect(prompted(core, sessionId)).toEqual({ asks: tabTitlePrompt, text: 'me' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it('brings no title back on Restore', () => {
    const config = '{ "tab": { "renameSuggestion": "all" } }'
    const before = startRunning('claude', config)
    before.shellHost.setTitle(before.paneId, '✳ triage-39')

    const after = startCore(before.stateStore, config)
    chooseAction(after.core, 'Rename Tab')

    expect(prompted(after.core, before.sessionId)).toEqual({ asks: tabTitlePrompt, text: 'me' })
    expect(toldWindows(after.windowMessages)).toEqual([])
  })
})

describe('state changes', () => {
  it('are announced for Tab commands and Shell events, with the new state', () => {
    const { core, shellHost } = startCore()
    const paneId = core.state().sessions[0].tabs[0].panes[0].id
    const announced: unknown[] = []
    core.onStateChange((state) => announced.push(state))

    runAppAction(core, 'newTab')
    runAppAction(core, 'previousTab')
    shellHost.changeWorkingDirectory(paneId, '/Users/me/code')
    shellHost.changeRunningProgram(paneId, 'vim')

    expect(announced).toHaveLength(4)
    expect(announced.at(-1)).toBe(core.state())
  })

  it("aren't announced for the Hotkey, which doesn't touch Sessions", () => {
    const { core } = startCore()
    const announced: unknown[] = []
    core.onStateChange((state) => announced.push(state))

    core.hotkeyPressed()

    expect(announced).toEqual([])
  })
})

describe("a Session's window", () => {
  // Two Open Sessions, with nothing recorded yet of what their windows were sent, nor of the effects.
  function startWithTwoSessions () {
    const started = startCore()
    runAppAction(started.core, 'newSession')
    started.effects.length = 0
    started.windowMessages.length = 0
    return { ...started, sessionIds: started.core.state().sessions.map((session) => session.id) }
  }

  it('gets its window settings, the Theme, the Command Palette position and its Session view, in that order, once loaded', () => {
    const { core, windowMessages, sessionIds: [first] } = startWithTwoSessions()

    core.windowLoaded(first)

    expect(windowMessages.map(({ sessionId, message }) => [sessionId, message.type])).toEqual([
      [first, 'windowSettings'],
      [first, 'theme'],
      [first, 'palettePosition'],
      [first, 'sessionView'],
    ])
  })

  it("gets its Session view whenever the state changes, as every Open Session's window does, and a Closed Session's doesn't", () => {
    const { core, windowMessages } = startCore()
    const closed = core.state().sessions[0].id
    renameSession(core, closed, 'kept')
    runAppAction(core, 'newSession')
    runAppAction(core, 'newSession')
    const [, second, third] = core.state().sessions.map((session) => session.id)
    chooseSession(core, closed)
    runAppAction(core, 'closeSession')
    windowMessages.length = 0

    runAppAction(core, 'newTab')

    expect(sentOfType(windowMessages, 'sessionView').map(({ sessionId }) => sessionId).toSorted()).toEqual(
      [second, third].toSorted()
    )
  })

  it("gets the settings it follows, and no others, as every Open Session's window does, when the settings change", () => {
    const { core, windowMessages, sessionIds } = startWithTwoSessions()

    core.settingsChanged(`{
      "pane": { "scrollbackLines": 500, "padding": "none", "scrollBar": "visible", "startDirectory": "home" },
      "background": { "transparency": 60, "blurRadius": 30 },
      "activitySidebar": { "side": "left" },
      "activity": { "ring": "always" }
    }`)

    const settings = {
      pane: { scrollbackLines: 500, padding: 'none', scrollBar: 'visible' },
      background: { transparency: 60 },
      activitySidebar: { side: 'left' },
    }
    expect(windowMessages).toEqual(
      sessionIds.map((sessionId) => ({ sessionId, message: { type: 'windowSettings', settings } }))
    )
  })

  it("gets the Theme, as every Open Session's window does, when the Theme in effect changes", () => {
    const { core, windowMessages, sessionIds } = startWithTwoSessions()
    searchThemes(core, '')
    windowMessages.length = 0

    previewTheme(core, 'Gruvbox')

    expect(windowMessages.filter(({ message }) => message.type !== 'paletteView')).toEqual(
      sessionIds.map((sessionId) => ({
        sessionId,
        message: { type: 'theme', theme: expect.objectContaining({ name: 'Gruvbox' }) },
      }))
    )
  })

  it("gets the Command Palette's position, as every Open Session's window does, when the user drags it, which is saved", () => {
    const { core, effects, windowMessages, sessionIds } = startWithTwoSessions()

    movePalette(core, 0.4)

    expect(windowMessages).toEqual(
      sessionIds.map((sessionId) => ({ sessionId, message: { type: 'palettePosition', position: 0.4 } }))
    )
    expect(effects).toEqual([{ type: 'savePalettePosition', position: 0.4 }])
  })

  it("gets the Command Palette's starting position, 15% down, as every Open Session's window does, once it's reset", () => {
    const { core, effects, windowMessages, sessionIds } = startWithTwoSessions()
    movePalette(core, 0.4)
    effects.length = 0
    windowMessages.length = 0

    chooseAction(core, 'Reset Command Palette Position')

    expect(sentOfType(windowMessages, 'palettePosition')).toEqual(
      sessionIds.map((sessionId) => ({ sessionId, message: { type: 'palettePosition', position: 0.15 } }))
    )
    expect(effects).toEqual([{ type: 'clearPalettePosition' }])
  })

  it('gets the Command Palette position saved before the app launched, once loaded', () => {
    const core = createCore({
      shellHost: createFakeShellHost({ blindSpotBuild: appBuild }),
      stateStore: createInMemoryStateStore(),
      clock: createControllableClock(1_000),
      homeDirectory: '/Users/me',
      build: appBuild,
      updateScript,
      palettePosition: 0.3,
    })
    const windowMessages = recordWindowMessages(core)
    core.start({ atLogin: false })

    core.windowLoaded(core.state().currentSessionId!)

    expect(sentOfType(windowMessages, 'palettePosition').map(({ message }) => message.position)).toEqual([0.3])
  })

  it('draws the Session from its label, Activity, chips, Tabs, Activity Sidebar and Overview', () => {
    const { core } = startCore()
    const other = core.state().sessions[0]
    renameSession(core, other.id, 'api')
    runAppAction(core, 'newSession')
    const sessionId = core.state().currentSessionId!
    renameSession(core, sessionId, 'web')
    runAppAction(core, 'newTab')
    runAppAction(core, 'focusTab1')
    runAppAction(core, 'splitPaneVertically')
    runAppAction(core, 'focusTab2')
    runAppAction(core, 'hideTab')
    const [shown, hidden] = core.state().sessions[1].tabs
    const [left, right] = shown.panes.map((pane) => pane.id)
    const hiddenPane = hidden.panes[0].id
    const otherPane = other.tabs[0].panes[0].id

    reportNotification(core, left)
    reportNotification(core, hiddenPane)
    reportNotification(core, otherPane)

    expect(sessionView(core, sessionId)).toEqual({
      sessionLabel: 'web',
      sessionActivity: true,
      activityChips: ['api'],
      tabs: [
        {
          id: shown.id,
          title: 'me',
          panes: [
            { paneId: left, x: 0, y: 0, width: 0.5, height: 1 },
            { paneId: right, x: 0.5, y: 0, width: 0.5, height: 1 },
          ],
          focusedPaneId: right,
          activity: true,
          hidden: false,
        },
        {
          id: hidden.id,
          title: 'me',
          panes: [{ paneId: hiddenPane, x: 0, y: 0, width: 1, height: 1 }],
          focusedPaneId: hiddenPane,
          activity: true,
          hidden: true,
        },
      ],
      focusedTabId: shown.id,
      hiddenTabsWithActivity: 1,
      activitySidebar: [
        { label: 'Open Sessions', level: 0, group: true },
        { label: 'api', level: 0 },
        { label: 'me', level: 1, paneId: otherPane },
        { label: 'web', level: 0 },
        { label: 'me', level: 1, paneId: hiddenPane, hiddenTab: true },
        { label: 'me', level: 1, paneId: left },
      ],
      overview: [
        { label: 'api', level: 0 },
        { label: 'me', level: 1 },
        { label: 'web', level: 0 },
        { label: 'me', level: 1 },
        { label: 'me', level: 1, hiddenTab: true },
      ],
    })
  })
})

describe('a Shell exiting', () => {
  it('closes its Pane, and as the last Pane, closes the Session and requests its window to close', () => {
    const { core, shellHost, effects } = startCore(undefined, keepingWithoutNameOrRoot)
    const session = core.state().sessions[0]

    shellHost.exit(session.tabs[0].panes[0].id)

    expect(core.state().sessions[0].status).toBe('closed')
    expect(core.state().sessions[0].tabs).toEqual([])
    expect(effects[0]).toEqual({ type: 'closeWindow', sessionId: session.id })
  })

  it('closing the focused Tab focuses the Tab that takes its place, or the new last Tab', () => {
    const { core, shellHost } = startCore()
    runAppAction(core, 'newTab')
    runAppAction(core, 'newTab')
    const [first, second, third] = core.state().sessions[0].tabs
    runAppAction(core, 'focusTab2')

    shellHost.exit(second.panes[0].id)
    expect(core.state().sessions[0].focusedTabId).toBe(third.id)

    shellHost.exit(third.panes[0].id)
    expect(core.state().sessions[0].focusedTabId).toBe(first.id)
  })

  it('closing another Tab keeps the focused Tab', () => {
    const { core, shellHost } = startCore()
    runAppAction(core, 'newTab')
    const [first, second] = core.state().sessions[0].tabs

    shellHost.exit(first.panes[0].id)

    expect(core.state().sessions[0].focusedTabId).toBe(second.id)
  })
})

describe('a Failed Pane', () => {
  it('stays in its Tab, in an Open Session as in a Closed one', () => {
    const { core, shellHost, tabId, left } = startWithThreePanes()
    const closed = startWithClosedSession()

    shellHost.failToStart(left)
    closed.shellHost.failToStart(closed.left)

    expect(tabView(core, tabId).panes.map(({ paneId }) => paneId)).toContain(left)
    expect(sessionWithPane(closed.core.state(), closed.left)).toMatchObject({ id: closed.sessionId, status: 'closed' })
  })

  it('raises Activity, cleared as it becomes the Current Pane', () => {
    const { core, shellHost, tabId, left } = startWithThreePanes()

    shellHost.failToStart(left)
    expect(tabView(core, tabId).activity).toBe(true)

    focusPane(core, left)
    expect(tabView(core, tabId).activity).toBe(false)
  })

  it("starts its Shell again on Enter, with the shell program setting as it is and the Pane's working directory", () => {
    const { core, shellHost, left } = startWithThreePanes()
    shellHost.changeWorkingDirectory(left, '/Users/me/api')
    shellHost.failToStart(left)
    core.settingsChanged('{ "shell": { "program": "/bin/fish" } }')
    shellHost.started.length = 0

    core.paneTyped(left, 'ls')
    expect(shellHost.started).toEqual([])
    core.paneTyped(left, 'x\r')

    expect(shellHost.started).toEqual([{ paneId: left, workingDirectory: '/Users/me/api', shell: '/bin/fish' }])
    expect(shellHost.written).toEqual([])
    core.paneTyped(left, 'ls')
    expect(shellHost.written).toEqual([{ paneId: left, data: 'ls' }])
  })

  it('has no running Shell, so what it would report and typing that is not Enter reach nothing', () => {
    const { core, shellHost, left } = startWithThreePanes()
    shellHost.failToStart(left)

    shellHost.changeRunningProgram(left, 'vim')
    core.paneTyped(left, 'q')

    expect(panesIn(core.state()).find((pane) => pane.id === left)?.runningProgram).toBeUndefined()
    expect(shellHost.written).toEqual([])
    expect(shellHost.started.filter(({ paneId }) => paneId === left)).toHaveLength(1)
  })

  it('gets a fresh Shell when the Shells are lost', () => {
    const { shellHost, left } = startWithThreePanes()
    shellHost.failToStart(left)
    shellHost.started.length = 0

    shellHost.lose()

    expect(shellHost.started.map(({ paneId }) => paneId)).toContain(left)
  })

  it('gets a fresh Shell when its Closed Session reopens', () => {
    const { core, shellHost, sessionId, left } = startWithClosedSession()
    shellHost.failToStart(left)
    shellHost.started.length = 0

    reopenSession(core, sessionId)

    expect(shellHost.started.map(({ paneId }) => paneId)).toContain(left)
  })

  it('is saved as any other Pane is, and gets a fresh Shell on Restore', () => {
    const before = startWithThreePanes()
    const saved = before.core.state()
    before.shellHost.failToStart(before.left)

    const after = startCore(before.stateStore)

    expect(after.core.state()).toEqual(saved)
    expect(after.shellHost.started.map(({ paneId }) => paneId)).toContain(before.left)
  })
})

describe('Restore', () => {
  // An `api` Session with two Tabs, the first split in two, and an Unnamed Session, each Pane somewhere of its own.
  function startWithWork () {
    const started = startCore()
    const { core, shellHost } = started
    const api = core.state().sessions[0].id
    renameSession(core, api, 'api')
    runAppAction(core, 'splitPaneVertically')
    runAppAction(core, 'newTab')
    runAppAction(core, 'newSession')
    const directories = ['/Users/me/code/api', '/Users/me/code/api/src', '/tmp', '/Users/me/code/web']
    panesIn(core.state()).forEach((pane, index) => shellHost.changeWorkingDirectory(pane.id, directories[index]))
    return started
  }

  it('brings back every Session with its Tabs, Pane layout and working directories, starting a fresh Shell per Pane', () => {
    const before = startWithWork()

    const after = startCore(before.stateStore)

    expect(after.core.state()).toEqual(before.core.state())
    expect(after.shellHost.started).toEqual([
      { paneId: expect.any(String), workingDirectory: '/Users/me/code/api' },
      { paneId: expect.any(String), workingDirectory: '/Users/me/code/api/src' },
      { paneId: expect.any(String), workingDirectory: '/tmp' },
      { paneId: expect.any(String), workingDirectory: '/Users/me/code/web' },
    ])
  })

  it("doesn't bring back the running program, since the Shells start fresh", () => {
    const before = startCore()
    const tab = before.core.state().sessions[0].tabs[0]
    before.shellHost.changeRunningProgram(tab.panes[0].id, 'vim')

    const after = startCore(before.stateStore)

    expect(after.core.state().sessions[0].tabs[0].panes[0].runningProgram).toBeUndefined()
    expect(tabView(after.core, tab.id).title).toBe('me')
  })

  it('makes the most recently used Open Session the Current Session', () => {
    const before = startCore()
    before.clock.advance(1_000)
    runAppAction(before.core, 'newSession')
    before.clock.advance(1_000)
    runAppAction(before.core, 'nextSession')

    const after = startCore(before.stateStore)

    expect(after.core.state().currentSessionId).toBe(before.core.state().sessions[0].id)
  })

  it('keeps Closed Sessions closed, without starting Shells for them', () => {
    const before = startCore(undefined, keepingWithoutNameOrRoot)
    const closed = before.core.state().sessions[0]
    runAppAction(before.core, 'newSession')
    before.shellHost.exit(closed.tabs[0].panes[0].id)

    const after = startCore(before.stateStore)

    expect(after.core.state().sessions[0]).toEqual({ ...closed, status: 'closed', tabs: [], focusedTabId: undefined })
    expect(after.shellHost.started).toHaveLength(1)
  })

  it('with no Open Sessions saved, opens a new Session at the home directory as the Current Session', () => {
    const before = startCore(undefined, keepingWithoutNameOrRoot)
    const closed = before.core.state().sessions[0]
    before.shellHost.changeWorkingDirectory(closed.tabs[0].panes[0].id, '/Users/me/code/api')
    before.shellHost.exit(closed.tabs[0].panes[0].id)

    const after = startCore(before.stateStore)

    const [, session] = after.core.state().sessions
    expect(session.status).toBe('open')
    expect(after.core.state().currentSessionId).toBe(session.id)
    expect(after.core.sessionLabel(session.id)).toBe('Session 2 (~)')
    expect(after.shellHost.started).toEqual([{ paneId: session.tabs[0].panes[0].id, workingDirectory: '/Users/me' }])
  })

  it('gives Sessions, Tabs and Panes opened afterwards ids no restored one holds', () => {
    const before = startWithWork()
    const after = startCore(before.stateStore)
    const sessionId = after.core.state().currentSessionId!

    runAppAction(after.core, 'newSession')
    runAppAction(after.core, 'newTab', sessionId)
    runAppAction(after.core, 'splitPaneVertically', sessionId)

    const ids = idsIn(after.core.state())
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("brings back each Pane's scrollback as its terminal last reported it, with the clock's time of that report", () => {
    const before = startWithThreePanes()
    reportScrollback(before.core, before.left, '$ ls\r\nsrc')
    before.clock.advance(60_000)
    reportScrollback(before.core, before.left, '$ ls\r\nsrc\r\n$ pwd\r\n/Users/me')

    const after = startCore(before.stateStore)

    expect(after.core.scrollback(before.left)).toEqual({ text: '$ ls\r\nsrc\r\n$ pwd\r\n/Users/me', savedAt: 61_000 })
    expect(after.core.scrollback(before.topRight)).toBeUndefined()
  })

  it("caps a Pane's scrollback at its last 10,000 lines", () => {
    const { core } = startCore()
    const paneId = core.state().sessions[0].tabs[0].panes[0].id
    const lines = Array.from({ length: 10_005 }, (_, index) => `line ${index + 1}`)

    reportScrollback(core, paneId, lines.join('\r\n'))

    const kept = core.scrollback(paneId)!.text.split('\r\n')
    expect(kept).toHaveLength(10_000)
    expect(kept[0]).toBe('line 6')
    expect(kept.at(-1)).toBe('line 10005')
  })

  it("drops a closed Pane's scrollback, even when its terminal reports it after the close", () => {
    const before = startWithThreePanes()
    reportScrollback(before.core, before.bottomRight, '$ ls')

    runAppAction(before.core, 'closePane')
    reportScrollback(before.core, before.bottomRight, '$ ls\r\nsrc')
    const after = startCore(before.stateStore)

    expect(after.core.scrollback(before.bottomRight)).toBeUndefined()
  })
})

describe('quitting', () => {
  // A program as the quit confirmation names it, running in one Pane.
  const oneVim = { program: 'vim', count: 1 }
  const oneClaude = { program: 'claude', count: 1 }

  // Sessions `api`, open, running `vim` and an idle Shell; `web`, closed, running `claude` in a Hidden Tab; and `docs`,
  // closed, with an idle Shell.
  function startWithPrograms (config?: string) {
    const started = startCore(undefined, config)
    const { core, shellHost } = started
    const api = core.state().sessions[0].id
    renameSession(core, api, 'api')
    runAppAction(core, 'splitPaneVertically')
    const [vim] = paneIdsIn(core, api)
    shellHost.changeRunningProgram(vim, 'vim')
    runAppAction(core, 'newSession')
    const web = core.state().sessions[1].id
    renameSession(core, web, 'web')
    runAppAction(core, 'newTab')
    const [, claude] = paneIdsIn(core, web)
    shellHost.changeRunningProgram(claude, 'claude')
    runAppAction(core, 'hideTab')
    runAppAction(core, 'newSession')
    const docs = core.state().sessions[2].id
    renameSession(core, docs, 'docs')
    chooseSession(core, web)
    runAppAction(core, 'closeSession')
    chooseSession(core, docs)
    runAppAction(core, 'closeSession')
    started.effects.length = 0
    return { ...started, api, web, docs }
  }

  it('quits without asking when it deletes no Session, the Shells running on', () => {
    const { core, effects } = startWithPrograms()

    core.quitRequested()

    expect(effects).toEqual([{ type: 'saveForQuit' }])
  })

  it('once confirmed, leaves every Shell running, Closed Sessions\' too', () => {
    const { core, shellHost } = startWithPrograms()

    core.quitConfirmed()

    expect(shellHost.stopped).toEqual([])
  })

  it('once confirmed, writes everything pending to the state store before quitting', () => {
    const calls: string[] = []
    const inMemory = createInMemoryStateStore()
    const stateStore: StateStore = {
      load: inMemory.load,
      save: (snapshot) => inMemory.save(snapshot),
      flush: () => calls.push('flush'),
    }
    const { core } = startCore(stateStore)
    core.onEffect((effect) => calls.push(effect.type))

    core.quitConfirmed()

    expect(calls).toEqual(['flush', 'quit'])
  })

  it('shows the app first when it asks while hidden, as the confirmation shows over the Current Session', () => {
    const { core, effects, api } = startWithPrograms('{ "shell": { "onQuit": "end" } }')
    core.hotkeyPressed()
    effects.length = 0

    core.quitRequested()
    core.hotkeyPressed()

    expect(effects).toEqual([
      { type: 'showApp', sessionId: api },
      { type: 'confirmQuit', endShells: true, runningClosed: [{ label: 'web', programs: [oneClaude] }] },
      { type: 'hideApp' },
    ])
  })

  it('always asks before a restart, which anything can ask for, saying it is one', () => {
    const { core, effects } = startCore(undefined, keepingWithoutNameOrRoot)

    core.restartRequested()

    expect(effects).toEqual([{ type: 'confirmQuit', restart: true }])
  })

  describe('while shell.onQuit ends the Shells', () => {
    const endShells = '{ "shell": { "onQuit": "end" } }'

    it('has the confirmation name the Closed Sessions running programs, with the programs quitting ends', () => {
      const { core, effects } = startWithPrograms(endShells)

      core.quitRequested()

      expect(effects).toEqual([
        { type: 'confirmQuit', endShells: true, runningClosed: [{ label: 'web', programs: [oneClaude] }] },
      ])
    })

    it('quits without asking when no Closed Session runs a program and none is deleted', () => {
      const { core, shellHost, effects, web } = startWithPrograms(endShells)
      shellHost.changeRunningProgram(paneIdsIn(core, web)[1], undefined)

      core.quitRequested()

      expect(effects).toEqual([{ type: 'saveForQuit', endShells: true }])
    })

    it('once confirmed, ends every Shell, Closed Sessions\' too', () => {
      const { core, shellHost, api, web, docs } = startWithPrograms(endShells)

      core.quitConfirmed({ endShells: true })

      expect(shellHost.stopped).toEqual([...paneIdsIn(core, api), ...paneIdsIn(core, web), ...paneIdsIn(core, docs)])
    })

    it('ends every Shell on quitting unasked, e.g. when told to stop', () => {
      const { core, shellHost } = startWithPrograms(endShells)

      core.quitConfirmed()

      expect(shellHost.stopped).toHaveLength(5)
    })
  })

  describe('and ending the Shells', () => {
    it('is offered by the Command Palette and the menu bar icon after quitting, while the Shells run on', () => {
      const { core } = startCore()

      expect(actionLabels(core).slice(-2)).toEqual(['Quit Blind', 'Quit and End Shells'])
      expect(core.menuBar().actions.at(-1)).toEqual({ action: 'quitAndEndShells', label: 'Quit and End Shells' })
    })

    it('is offered by neither while shell.onQuit ends the Shells anyway', () => {
      const { core } = startCore(undefined, '{ "shell": { "onQuit": "end" } }')

      expect(actionLabels(core)).not.toContain('Quit and End Shells')
      expect(core.menuBar().actions.map((action) => action.action)).not.toContain('quitAndEndShells')
    })

    it('names the programs it ends, by Session in cycle order, Open and Closed', () => {
      const { core, effects } = startWithPrograms()

      chooseAction(core, 'Quit and End Shells')

      expect(effects).toEqual([
        {
          type: 'confirmQuit',
          endShells: true,
          running: [
            { label: 'api', programs: [oneVim] },
            { label: 'web', programs: [oneClaude] },
          ],
        },
      ])
    })

    it('quits without asking when no program runs', () => {
      const { core, effects } = startCore(undefined, keepingWithoutNameOrRoot)

      core.menuBarActionChosen('quitAndEndShells')

      expect(effects).toEqual([{ type: 'saveForQuit', endShells: true }])
    })

    it('once confirmed, ends every Shell', () => {
      const { core, shellHost } = startWithPrograms()
      chooseAction(core, 'Quit and End Shells')

      core.quitConfirmed({ endShells: true })

      expect(shellHost.stopped).toHaveLength(5)
    })

    it('has no shortcut by default, and takes one from the keyboard shortcuts file', () => {
      const { core, effects } = startCore(undefined, keepingWithoutNameOrRoot)
      const sessionId = core.state().sessions[0].id

      expect(core.keyPressed(sessionId, press('q', 'KeyQ', 'meta', 'alt'))).toBe(false)
      core.keyboardShortcutsChanged('{ "quitAndEndShells": "Cmd+Alt+Q" }')
      core.keyPressed(sessionId, press('q', 'KeyQ', 'meta', 'alt'))

      expect(effects).toEqual([{ type: 'saveForQuit', endShells: true }])
    })
  })
})

describe('launching with Shells still running from before the app quit', () => {
  // Session `api`, open, with two Panes, `vim` running in the first, and Session `web`, closed, with one Pane; quit and
  // launched again with the Shells given running, by their Panes' positions among `api`'s, then `web`'s, and those given
  // as `exited` having run on and exited since.
  function relaunch (live: number[], { exited = [], missed = () => [], saved = () => ({}), config }: {
    exited?: number[];
    missed?: (paneIds: string[]) => ShellFromBefore['missed'];
    saved?: (paneIds: string[]) => Record<string, SavedScrollback>;
    config?: string;
  } = {}) {
    const before = startCore()
    const api = before.core.state().sessions[0].id
    renameSession(before.core, api, 'api')
    runAppAction(before.core, 'splitPaneVertically')
    runAppAction(before.core, 'newSession')
    const web = before.core.state().sessions[1].id
    renameSession(before.core, web, 'web')
    runAppAction(before.core, 'closeSession')
    const paneIds = [...paneIdsIn(before.core, api), ...paneIdsIn(before.core, web)]
    before.shellHost.changeRunningProgram(paneIds[0], 'vim')
    before.shellHost.setTitle(paneIds[0], 'notes.md')
    reportScrollback(before.core, paneIds[1], '$ ls')
    before.core.quitConfirmed()
    const after = startCore(before.stateStore, config, false, {
      fromBefore: [
        ...live.map((position) => ({ paneId: paneIds[position], missed: missed(paneIds) })),
        ...exited.map((position) => ({ paneId: paneIds[position], missed: missed(paneIds), exited: true as const })),
      ],
      saved: saved(paneIds),
    })
    return { ...after, api, web, paneIds }
  }

  it('shows each Pane whose Shell ran on as it is, starting fresh Shells only in the others', () => {
    const { core, shellHost, paneIds } = relaunch([0])

    expect(shellHost.started.map((started) => started.paneId)).toEqual([paneIds[1]])
    expect(shellHost.stopped).toEqual([])
    expect(core.state().sessions.find((session) => session.name === 'api')!.tabs[0].panes[0]).toMatchObject({
      runningProgram: 'vim',
      programTitle: 'notes.md',
    })
  })

  it("keeps a Closed Session's running Shells for when it's opened again, which starts none in their Panes", () => {
    const { core, shellHost, web, paneIds } = relaunch([2])
    shellHost.started.length = 0

    reopenSession(core, web)

    expect(shellHost.started).toEqual([])
    expect(paneIdsIn(core, web)).toEqual([paneIds[2]])
  })

  it('takes what each Pane reported while the app was gone, in order', () => {
    const { core, paneIds } = relaunch([0], {
      missed: ([vim]) => [
        { type: 'workingDirectoryChanged', paneId: vim, workingDirectory: '/Users/me/api' },
        { type: 'runningProgramChanged', paneId: vim, runningProgram: 'claude' },
        { type: 'titleChanged', paneId: vim, title: '✳ Fix the build' },
      ],
    })

    const pane = core.state().sessions[0].tabs[0].panes.find((candidate) => candidate.id === paneIds[0])
    expect(pane).toMatchObject({ workingDirectory: '/Users/me/api', runningProgram: 'claude', programTitle: 'Fix the build' })
  })

  it('raises the Activity Panes asked for while the app was gone, playing no sound for it', () => {
    const { core, effects, paneIds } = relaunch([0, 2], {
      missed: ([vim, , closed]) => [
        { type: 'notification', paneId: vim },
        { type: 'programStatus', paneId: closed, report: { id: 'build', state: 'done' } },
      ].filter((report) => [vim, closed].includes(report.paneId)) as ShellFromBefore['missed'],
      config: '{ "activity": { "ring": "always" } }',
    })

    expect(activitySidebar(core).flatMap((row) => (row.paneId ? [row.paneId] : []))).toEqual([paneIds[0], paneIds[2]])
    expect(effects).not.toContainEqual(expect.objectContaining({ type: 'playActivitySound' }))
  })

  it('ends Shells running for Panes no saved Session has', () => {
    const before = startCore()
    before.core.quitConfirmed()

    const { shellHost } = startCore(before.stateStore, undefined, false, {
      fromBefore: [{ paneId: 'pane-99', missed: [] }],
    })

    expect(shellHost.stopped).toEqual(['pane-99'])
  })

  it('takes what a Shell that exited while the app was gone reported, starting its fresh Shell where it was last', () => {
    const { core, shellHost, effects, paneIds } = relaunch([], {
      exited: [0],
      missed: ([vim]) => [
        { type: 'workingDirectoryChanged', paneId: vim, workingDirectory: '/Users/me/api' },
        { type: 'notification', paneId: vim },
      ],
      config: '{ "activity": { "ring": "always" } }',
    })

    expect(shellHost.started).toEqual([
      { paneId: paneIds[0], workingDirectory: '/Users/me/api' },
      { paneId: paneIds[1], workingDirectory: '/Users/me' },
    ])
    expect(core.state().sessions[0].tabs[0].panes[0].runningProgram).toBeUndefined()
    expect(activitySidebar(core).flatMap((row) => (row.paneId ? [row.paneId] : []))).toEqual([paneIds[0]])
    expect(effects).not.toContainEqual(expect.objectContaining({ type: 'playActivitySound' }))
    expect(shellHost.stopped).toEqual([])
  })

  it('takes the scrollback saved while the app was gone over the older scrollback it saved itself', () => {
    const { core, paneIds } = relaunch([], {
      saved: ([vim, ls]) => ({
        [vim]: { text: '$ vim', savedAt: 9_000 },
        [ls]: { text: '$ ls -la', savedAt: 500 },
      }),
    })

    expect(core.scrollback(paneIds[0])).toEqual({ text: '$ vim', savedAt: 9_000 })
    expect(core.scrollback(paneIds[1])).toEqual({ text: '$ ls', savedAt: 1_000 })
  })

  describe('then losing every Shell at once', () => {
    it("keeps every Pane, starting fresh Shells in the Open Sessions'", () => {
      const { core, shellHost, api, web, paneIds } = relaunch([0, 1, 2])
      const before = core.state()

      shellHost.lose()

      expect(shellHost.started.map((started) => started.paneId)).toEqual(paneIdsIn(core, api))
      expect(paneIdsIn(core, api)).toEqual(paneIds.slice(0, 2))
      expect(paneIdsIn(core, web)).toEqual(paneIds.slice(2))
      expect(core.state().sessions[0].tabs[0].panes[0].runningProgram).toBeUndefined()
      expect(core.state().sessions.map((session) => session.status)).toEqual(before.sessions.map((session) => session.status))
    })

    it("starts a Closed Session's fresh Shells once it's opened again", () => {
      const { core, shellHost, web, paneIds } = relaunch([0, 1, 2])
      shellHost.lose()
      shellHost.started.length = 0

      reopenSession(core, web)

      expect(shellHost.started.map((started) => started.paneId)).toEqual([paneIds[2]])
    })
  })
})

// The ids of the Session's Panes, its Tabs' in order.
function paneIdsIn (core: ReturnType<typeof startCore>['core'], sessionId: string) {
  return core.state().sessions.find((session) => session.id === sessionId)!.tabs.flatMap((tab) => tab.panes.map((pane) => pane.id))
}

// The app actions the Command Palette offers, by label, in order.
function actionLabels (core: ReturnType<typeof startCore>['core']) {
  return searchPalette(core, '').flatMap((row) => (typeOfRow(row) === 'action' ? [row.label] : []))
}

describe('the settings file', () => {
  // Sessions `b`, then `a`, so the cycle order shows whether `created` took effect.
  function startWithTwoSessions () {
    const started = startCore()
    const { core } = started
    renameSession(core, core.state().sessions[0].id, 'b')
    runAppAction(core, 'newSession')
    renameSession(core, core.state().sessions[1].id, 'a')
    started.effects.length = 0
    return started
  }

  it('accepts comments and trailing commas, leaving comment markers inside strings alone', () => {
    const { core, effects } = startWithTwoSessions()

    core.settingsChanged(`{
      // How Sessions are cycled.
      "session": { "cycleOrder": /* by creation */ "created" },
      "shell": { "program": "/opt/homebrew/bin/fish // not a comment" },
    }`)

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['b', 'a'])
    expect(effects).toEqual([])
  })

  it('falls back to the default for an invalid value, telling the user which settings were rejected', () => {
    const { core, effects } = startWithTwoSessions()

    core.settingsChanged('{ "session": { "cycleOrder": "random" }, "colour": "blue" }')

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['a', 'b'])
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['session.cycleOrder', 'colour'] }])
  })

  it('takes a group setting only some of its settings, the rest at their defaults', () => {
    const { core, effects } = startWithTwoSessions()

    core.settingsChanged('{ "pane": { "scrollBar": "visible" } }')

    expect(core.settings().pane).toEqual({ ...defaultSettings.pane, scrollBar: 'visible' })
    expect(core.settings().session).toEqual(defaultSettings.session)
    expect(effects).toEqual([])
  })

  it('rejects a group that is no object by its name, keeping its settings at their defaults', () => {
    const { core, effects } = startWithTwoSessions()

    core.settingsChanged('{ "pane": "x", "session": { "cycleOrder": "created" } }')

    expect(core.settings().pane).toEqual(defaultSettings.pane)
    expect(openSessionLabelsInCycleOrder(core)).toEqual(['b', 'a'])
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['pane'] }])
  })

  it("rejects a group's invalid and unknown settings by dotted name, keeping the group's others", () => {
    const { core, effects } = startWithTwoSessions()

    core.settingsChanged('{ "pane": { "scrollBar": 3, "padding": "none", "foo": 1 } }')

    expect(core.settings().pane).toEqual({ ...defaultSettings.pane, padding: 'none' })
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['pane.scrollBar', 'pane.foo'] }])
  })

  it('rejects a setting by its name from before settings were grouped', () => {
    const { core, effects } = startWithTwoSessions()

    core.settingsChanged('{ "paneScrollBar": "visible", "loginLaunch": "shown" }')

    expect(core.settings().pane.scrollBar).toBe('none')
    expect(core.settings().loginLaunch).toEqual(defaultSettings.loginLaunch)
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['paneScrollBar', 'loginLaunch'] }])
  })

  // A save caught halfway through an edit mustn't reset every setting, e.g. shrinking unlimited scrollback.
  it("keeps the settings from before for a file that isn't a JSON object, telling the user", () => {
    for (const config of ['{ "session": { "cycleOrder": "created" } ', '["created"]', 'null']) {
      const { core, effects } = startWithTwoSessions()
      core.settingsChanged('{ "session": { "cycleOrder": "created" }, "pane": { "scrollbackLines": "unlimited" } }')

      core.settingsChanged(config)

      expect(openSessionLabelsInCycleOrder(core)).toEqual(['b', 'a'])
      expect(core.settings().pane.scrollbackLines).toBe(1_000_000)
      expect(effects).toEqual([{ type: 'settingsUnreadable' }])
    }
  })

  it("starts with every default when the file can't be read at launch, telling the user", () => {
    const { core, effects } = startCore(undefined, '{ broken')

    expect(core.settings().session.cycleOrder).toBe('alphabetical')
    expect(effects).toEqual([{ type: 'settingsUnreadable' }])
  })

  it("keeps the settings from before when the file exists but can't be opened, telling the user", () => {
    const { core, effects } = startWithTwoSessions()
    core.settingsChanged('{ "session": { "cycleOrder": "created" } }')

    core.settingsUnreadable()

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['b', 'a'])
    expect(effects).toEqual([{ type: 'settingsUnreadable' }])
  })
})

describe('the shell program setting', () => {
  it('starts restored Shells with the configured program', () => {
    const before = startCore()
    runAppAction(before.core, 'newSession')

    const { shellHost } = startCore(before.stateStore, '{ "shell": { "program": "/opt/homebrew/bin/fish" } }')

    expect(shellHost.started.map((started) => started.shell)).toEqual([
      '/opt/homebrew/bin/fish',
      '/opt/homebrew/bin/fish',
    ])
  })

  it('starts new Shells with the program configured at the time, leaving running ones alone', () => {
    const { core, shellHost } = startCore()

    core.settingsChanged('{ "shell": { "program": "/bin/bash" } }')
    runAppAction(core, 'newTab')
    core.settingsChanged(undefined)
    runAppAction(core, 'splitPaneVertically')

    expect(shellHost.started.map((started) => started.shell)).toEqual([undefined, '/bin/bash', undefined])
    expect(shellHost.stopped).toEqual([])
  })

  it("rejects a program that isn't a non-empty string, starting the login shell instead", () => {
    const { core, shellHost, effects } = startCore(undefined, '{ "shell": { "program": " " } }')

    core.settingsChanged('{ "shell": { "program": 42 } }')

    expect(shellHost.started[0].shell).toBeUndefined()
    expect(effects).toEqual([
      { type: 'settingsRejected', settings: ['shell.program'] },
      { type: 'settingsRejected', settings: ['shell.program'] },
    ])
  })

  it('rejects the shell setting given as a program alone, as it was before it held onQuit too', () => {
    const { shellHost, core, effects } = startCore(undefined, '{ "shell": "/bin/bash" }')

    expect(shellHost.started[0].shell).toBeUndefined()
    expect(core.settings().shell.onQuit).toBe('keepRunning')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['shell'] }])
  })
})

describe('the shell onQuit setting', () => {
  it('keeps Shells running after the app quits by default', () => {
    const { core } = startCore()

    expect(core.settings().shell.onQuit).toBe('keepRunning')
  })

  it('takes end', () => {
    const { core, effects } = startCore(undefined, '{ "shell": { "onQuit": "end" } }')

    expect(core.settings().shell.onQuit).toBe('end')
    expect(effects).toEqual([])
  })

  it('rejects anything else, keeping Shells running', () => {
    const { core, effects } = startCore(undefined, '{ "shell": { "onQuit": "stop" } }')

    expect(core.settings().shell.onQuit).toBe('keepRunning')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['shell.onQuit'] }])
  })
})

describe('the scrollback lines setting', () => {
  // Reports `count` numbered lines as the first Pane's scrollback and answers the lines kept.
  function reportLines (core: ReturnType<typeof startCore>['core'], count: number) {
    const paneId = core.state().sessions[0].tabs[0].panes[0].id
    reportScrollback(core, paneId, Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\r\n'))
    return core.scrollback(paneId)!.text.split('\r\n')
  }

  it("caps each Pane's scrollback at the configured number of lines from the next report on", () => {
    const { core } = startCore()

    core.settingsChanged('{ "pane": { "scrollbackLines": 3 }}')

    expect(reportLines(core, 5)).toEqual(['line 3', 'line 4', 'line 5'])
    expect(core.settings().pane.scrollbackLines).toBe(3)
  })

  it('keeps up to 1,000,000 lines when unlimited', () => {
    const { core } = startCore(undefined, '{ "pane": { "scrollbackLines": "unlimited" } }')

    expect(reportLines(core, 10_005)).toHaveLength(10_005)
    expect(core.settings().pane.scrollbackLines).toBe(1_000_000)
  })

  it('rejects anything but a whole number from 0 to 1,000,000 or unlimited, keeping 10,000 lines', () => {
    for (const lines of ['-1', '2.5', '"lots"', '1000001']) {
      const { core, effects } = startCore(undefined, `{ "pane": { "scrollbackLines": ${lines} } }`)

      expect(reportLines(core, 10_005)).toHaveLength(10_000)
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['pane.scrollbackLines'] }])
    }
  })
})

describe('the Pane padding setting', () => {
  it('pads Panes by default, and can leave them unpadded', () => {
    const { core, effects } = startCore(undefined, '{ "pane": { "padding": "wide" } }')
    expect(core.settings().pane.padding).toBe('padded')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['pane.padding'] }])

    core.settingsChanged('{ "pane": { "padding": "none" } }')

    expect(core.settings().pane.padding).toBe('none')
  })
})

describe('the Pane scroll bar setting', () => {
  it('hides the scroll bar by default, and can show it', () => {
    const { core, effects } = startCore(undefined, '{ "pane": { "scrollBar": "auto" } }')
    expect(core.settings().pane.scrollBar).toBe('none')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['pane.scrollBar'] }])

    core.settingsChanged('{ "pane": { "scrollBar": "visible" } }')

    expect(core.settings().pane.scrollBar).toBe('visible')
  })
})

describe('the background settings', () => {
  it('shows the background 25% transparent by default, and as transparent as configured', () => {
    const { core } = startCore()
    expect(core.settings().background.transparency).toBe(25)

    core.settingsChanged('{ "background": { "transparency": 60 } }')

    expect(core.settings().background.transparency).toBe(60)
  })

  it('rejects a transparency that is not a whole number from 0 to 100, keeping 25', () => {
    for (const transparency of ['-1', '101', '12.5', '"half"']) {
      const { core, effects } = startCore(undefined, `{ "background": { "transparency": ${transparency} } }`)

      expect(core.settings().background.transparency).toBe(25)
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['background.transparency'] }])
    }
  })

  it('blurs what is behind the background by default, and can show it unblurred', () => {
    const { core, effects } = startCore(undefined, '{ "background": { "effect": "frosted" } }')
    expect(core.settings().background.effect).toBe('blur')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['background.effect'] }])

    core.settingsChanged('{ "background": { "effect": "none" } }')

    expect(core.settings().background.effect).toBe('none')
  })

  it('blurs at a radius of 15 by default, and at any whole radius from 1 to 64', () => {
    const { core } = startCore()
    expect(core.settings().background.blurRadius).toBe(15)

    for (const radius of [1, 64]) {
      core.settingsChanged(`{ "background": { "blurRadius": ${radius} } }`)

      expect(core.settings().background.blurRadius).toBe(radius)
    }
  })

  // A radius of 0 is reported to stop macOS blurring the window for good.
  it('rejects a blur radius of 0, or anything else outside 1 to 64, keeping 15', () => {
    for (const radius of ['0', '65', '7.5', '"soft"']) {
      const { core, effects } = startCore(undefined, `{ "background": { "blurRadius": ${radius} } }`)

      expect(core.settings().background.blurRadius).toBe(15)
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['background.blurRadius'] }])
    }
  })
})

describe('Themes', () => {
  it("starts with the Default Theme, the iTerm2 profile's font, steady block cursor and colours", () => {
    const { core } = startCore()

    expect(core.theme()).toMatchObject({
      name: 'Default',
      font: { family: 'Andale Mono', size: 14 },
      cursor: { style: 'block', blink: false },
      terminal: {
        foreground: '#bbbbbb',
        background: '#000000',
        cursor: '#bbbbbb',
        cursorText: '#ffffff',
        selection: '#b5d5ff',
        selectionText: '#000000',
        black: '#000000',
        red: '#bb0000',
        green: '#00bb00',
        yellow: '#bbbb00',
        blue: '#0000bb',
        magenta: '#bb00bb',
        cyan: '#00bbbb',
        white: '#bbbbbb',
        brightBlack: '#555555',
        brightRed: '#ff5555',
        brightGreen: '#55ff55',
        brightYellow: '#ffff55',
        brightBlue: '#5555ff',
        brightMagenta: '#ff55ff',
        brightCyan: '#55ffff',
        brightWhite: '#ffffff',
      },
    })
  })

  it("applies the Theme the settings file's theme setting names, edited by hand", () => {
    const { core, effects } = startCore()

    core.settingsChanged('{ "theme": "Tokyo Night" }')

    expect(core.theme()).toMatchObject({ name: 'Tokyo Night', terminal: { background: '#1a1b26' } })
    expect(themesSent(core)).toEqual([core.theme()])
    expect(effects).toEqual([])
  })

  it("matches the theme setting to a Theme's name ignoring case, as Theme names are unique", () => {
    const { core, effects } = startCore(undefined, '{ "theme": "rosé PINE" }')

    expect(core.theme().name).toBe('Rosé Pine')
    expect(core.settings().theme).toBe('Rosé Pine')
    expect(effects).toEqual([])
    core.windowLoaded(core.state().currentSessionId!)
    expect(themesSent(core).map((theme) => theme.name)).toEqual(['Rosé Pine'])
  })

  it('falls back to the Default Theme for a theme setting that names no Theme, telling the user', () => {
    const { core, effects } = startCore(undefined, '{ "theme": "Gruvbox" }')
    effects.length = 0

    core.settingsChanged('{ "theme": "Dracula", "session": { "cycleOrder": "random" } }')

    expect(core.theme().name).toBe('Default')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['theme', 'session.cycleOrder'] }])
    expect(themesSent(core).map((theme) => theme.name)).toEqual(['Default'])
  })

  it("lists the built-in Themes, the Default Theme first, then the Theme files' Themes by name", () => {
    const { core } = startCore()

    core.themeFilesChanged([
      { fileName: 'nord.jsonc', text: '{ "name": "Nord" }' },
      { fileName: 'dracula.jsonc', text: '{ "name": "Dracula" }' },
    ])

    expect(summarize(searchThemes(core, ''))).toEqual([
      'theme Default',
      'theme Catppuccin',
      'theme Tokyo Night',
      'theme Rosé Pine',
      'theme Gruvbox',
      'theme Dracula',
      'theme Nord',
    ])
    expect(summarize(searchThemes(core, 'no'))).toEqual(['theme Nord'])
  })

  it("takes the Default Theme's value for anything a Theme file leaves out", () => {
    const { core, effects } = startCore()

    core.themeFilesChanged([
      {
        fileName: 'dracula.jsonc',
        text: `{
          // Only what differs from the Default Theme.
          "$schema": "./theme.schema.json",
          "name": "Dracula",
          "font": { "size": 13 },
          "terminal": { "background": "#282a36", "foreground": "#f8f8f2" },
          "chrome": { "divider": "#44475a80" },
        }`,
      },
    ])
    core.settingsChanged('{ "theme": "Dracula" }')

    expect(core.theme()).toEqual({
      name: 'Dracula',
      font: { family: 'Andale Mono', size: 13 },
      cursor: { style: 'block', blink: false },
      terminal: { ...defaultTheme.terminal, background: '#282a36', foreground: '#f8f8f2' },
      chrome: { ...defaultTheme.chrome, divider: '#44475a80' },
    })
    expect(themesSent(core)).toEqual([core.theme()])
    expect(effects).toEqual([])
  })

  it("takes the Default Theme's value for anything a Theme file gives an invalid value or doesn't define, telling the user", () => {
    const { core, effects } = startCore()
    const dracula = {
      name: 'Dracula',
      font: { family: ' ', size: 100 },
      cursor: { style: 'beam', blink: true },
      terminal: { background: '#282a36', foreground: 'white', selection: '#44475a80', purple: '#bd93f9' },
      chrome: 'dark',
      opacity: 0.9,
    }

    core.themeFilesChanged([{ fileName: 'dracula.jsonc', text: JSON.stringify(dracula) }])
    core.settingsChanged('{ "theme": "Dracula" }')

    expect(core.theme()).toEqual({
      name: 'Dracula',
      font: { family: 'Andale Mono', size: 14 },
      cursor: { style: 'block', blink: true },
      terminal: { ...defaultTheme.terminal, background: '#282a36', selection: '#44475a80' },
      chrome: defaultTheme.chrome,
    })
    expect(effects[0]).toEqual({
      type: 'themesRejected',
      rejected: [
        'dracula.jsonc: font.family',
        'dracula.jsonc: font.size',
        'dracula.jsonc: cursor.style',
        'dracula.jsonc: terminal.foreground',
        'dracula.jsonc: terminal.purple',
        'dracula.jsonc: chrome',
        'dracula.jsonc: opacity',
      ],
    })
  })

  it("gives each built-in Theme an accent, for the Session's label and the focused Tab, and a text colour on it", () => {
    const { core } = startCore()
    const accents = ['Default', 'Catppuccin', 'Tokyo Night', 'Rosé Pine', 'Gruvbox'].map((name) => {
      core.settingsChanged(JSON.stringify({ theme: name }))
      const { accent, accentText } = core.theme().chrome
      return { name, accent, accentText }
    })

    expect(accents).toEqual([
      { name: 'Default', accent: '#ffffffd9', accentText: '#000000' },
      { name: 'Catppuccin', accent: '#89b4fa', accentText: '#1e1e2e' },
      { name: 'Tokyo Night', accent: '#7aa2f7', accentText: '#1a1b26' },
      { name: 'Rosé Pine', accent: '#c4a7e7', accentText: '#191724' },
      { name: 'Gruvbox', accent: '#d79921', accentText: '#282828' },
    ])
  })

  it("gives each built-in Theme light Session Banner colours, taking the Default Theme's for a Theme file without them", () => {
    const { core } = startCore()
    core.themeFilesChanged([{ fileName: 'nord.jsonc', text: '{ "name": "Nord" }' }])
    const banners = ['Default', 'Catppuccin', 'Tokyo Night', 'Rosé Pine', 'Gruvbox', 'Nord'].map((name) => {
      core.settingsChanged(JSON.stringify({ theme: name }))
      const { sessionBannerBackground, sessionBannerText } = core.theme().chrome
      return { name, sessionBannerBackground, sessionBannerText }
    })

    expect(banners).toEqual([
      { name: 'Default', sessionBannerBackground: '#ffffffe6', sessionBannerText: '#000000' },
      { name: 'Catppuccin', sessionBannerBackground: '#cdd6f4', sessionBannerText: '#1e1e2e' },
      { name: 'Tokyo Night', sessionBannerBackground: '#c0caf5', sessionBannerText: '#1a1b26' },
      { name: 'Rosé Pine', sessionBannerBackground: '#e0def4', sessionBannerText: '#191724' },
      { name: 'Gruvbox', sessionBannerBackground: '#ebdbb2', sessionBannerText: '#282828' },
      { name: 'Nord', sessionBannerBackground: '#ffffffe6', sessionBannerText: '#000000' },
    ])
  })

  it("rejects the focused Tab colours the accent replaced, taking the Default Theme's accent, telling the user", () => {
    const { core, effects } = startCore()
    const nord = {
      name: 'Nord',
      chrome: { focusedTabText: '#eceff4', focusedTabBackground: '#3b4252' },
    }

    core.themeFilesChanged([{ fileName: 'nord.jsonc', text: JSON.stringify(nord) }])
    core.settingsChanged('{ "theme": "Nord" }')

    expect(core.theme().chrome).toMatchObject({ accent: '#ffffffd9', accentText: '#000000' })
    expect(core.theme().chrome).not.toHaveProperty('focusedTabText')
    expect(effects[0]).toEqual({
      type: 'themesRejected',
      rejected: ['nord.jsonc: chrome.focusedTabText', 'nord.jsonc: chrome.focusedTabBackground'],
    })
  })

  it("skips a Theme file that isn't a JSON object or whose name is missing or taken, ignoring case, telling the user", () => {
    const { core, effects } = startCore()

    core.themeFilesChanged([
      { fileName: 'nord-copy.jsonc', text: '{ "name": "NORD" }' },
      { fileName: 'nord.jsonc', text: '{ "name": "Nord" }' },
      { fileName: 'half-saved.jsonc', text: '{ "name": "Dracula", ' },
      { fileName: 'list.jsonc', text: '["Dracula"]' },
      { fileName: 'nameless.jsonc', text: '{ "terminal": {} }' },
      { fileName: 'blank.jsonc', text: '{ "name": " " }' },
      { fileName: 'gruvbox.jsonc', text: '{ "name": "gruvbox" }' },
    ])

    expect(summarize(searchThemes(core, '')).slice(5)).toEqual(['theme NORD'])
    expect(effects).toEqual([
      {
        type: 'themesRejected',
        rejected: ['blank.jsonc', 'gruvbox.jsonc', 'half-saved.jsonc', 'list.jsonc', 'nameless.jsonc', 'nord.jsonc'],
      },
    ])
  })

  it('applies the Theme the setting names once its file appears, and falls back once it goes, telling the user', () => {
    const { core, effects } = startCore(undefined, '{ "theme": "Dracula", "pane": { "scrollbackLines": 5 }}')
    const dracula = { fileName: 'dracula.jsonc', text: '{ "name": "Dracula" }' }
    effects.length = 0

    core.themeFilesChanged([dracula])
    expect(core.theme().name).toBe('Dracula')
    core.themeFilesChanged([dracula])
    core.themeFilesChanged([])

    expect(core.theme().name).toBe('Default')
    expect(core.settings().pane.scrollbackLines).toBe(5)
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['theme'] }])
    expect(themesSent(core).map((theme) => theme.name)).toEqual(['Dracula', 'Default'])
  })

  it("choosing Change Theme asks for a Theme over the Current Session's window", () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    chooseAction(core, 'Change Theme')

    expect(toldWindows(windowMessages)).toEqual([])
    expect(paletteShowing(core, 'Theme')).toBe(true)
    expect(paletteView(core, sessionId)).toMatchObject({ selected: 0 })
    expect(paletteRows(core)[0]).toMatchObject({ label: 'Default', inEffect: true })
    expect(effects).toEqual([])
  })

  it('starts the Themes at the Theme in effect, previewing nothing until the selection moves', () => {
    const { core } = startCore(undefined, '{ "theme": "Tokyo Night" }')

    chooseAction(core, 'Change Theme')

    const view = paletteView(core)!
    expect(view.rows[view.selected]).toMatchObject({ label: 'Tokyo Night', inEffect: true })
    expect(themesSent(core)).toEqual([])
  })

  it('previews each Theme browsed, restoring the Theme from before when the Command Palette is dismissed', () => {
    const { core, effects } = startCore(undefined, '{ "theme": "Catppuccin" }')
    effects.length = 0

    previewTheme(core, 'Gruvbox')
    previewTheme(core, 'Tokyo Night')
    expect(core.theme().name).toBe('Tokyo Night')
    dismissPalette(core)

    expect(core.theme().name).toBe('Catppuccin')
    expect(core.settings().theme).toBe('Catppuccin')
    expect(effects).toEqual([])
    expect(themesSent(core).map((theme) => theme.name)).toEqual(['Gruvbox', 'Tokyo Night', 'Catppuccin'])
  })

  it("shows the setting's Theme once the previewed Theme's file goes, and choosing that Theme then ends the preview", () => {
    const { core, effects } = startCore(undefined, '{ "theme": "Catppuccin" }')
    const nord = { fileName: 'nord.jsonc', text: '{ "name": "Nord" }' }
    core.themeFilesChanged([nord])

    previewTheme(core, 'Nord')
    core.themeFilesChanged([])
    expect(core.theme().name).toBe('Catppuccin')
    chooseTheme(core, 'Nord')
    core.themeFilesChanged([nord])

    expect(core.theme().name).toBe('Catppuccin')
    expect((effects as Effect[]).some((effect) => effect.type === 'writeSettings')).toBe(false)
  })

  it('marks the Theme the theme setting puts in effect, not the one previewed', () => {
    const { core } = startCore(undefined, '{ "theme": "Gruvbox" }')

    previewTheme(core, 'Catppuccin')

    expect(inEffect(searchThemes(core, ''))).toEqual(['theme Gruvbox'])
    expect(inEffect(searchThemes(core, 'cat'))).toEqual([])
  })

  it('marks the Default Theme when the theme setting names no Theme', () => {
    const { core } = startCore(undefined, '{ "theme": "Missing" }')

    expect(inEffect(searchThemes(core, ''))).toEqual(['theme Default'])
  })

  it("choosing a Theme keeps it, setting it in the settings file with the file's comments and other settings kept", () => {
    const { core, effects } = startCore(
      undefined,
      `{
  // Mine.
  "theme": /* was */ "Catppuccin",
  "session": { "cycleOrder": "created" },
}
`
    )
    effects.length = 0

    previewTheme(core, 'Gruvbox')
    choosePaletteResult(core, searchThemes(core, 'gruv')[0])
    const written = `{
  // Mine.
  "theme": /* was */ "Gruvbox",
  "session": { "cycleOrder": "created" },
}
`
    core.settingsChanged(written)

    expect(core.theme().name).toBe('Gruvbox')
    expect(core.settings().theme).toBe('Gruvbox')
    expect(effects).toEqual([{ type: 'writeSettings', text: written }])
    expect(themesSent(core).map((theme) => theme.name)).toEqual(['Gruvbox'])
  })

  it("choosing a Theme adds the theme setting to a settings file without it, or writes a file with it when there's none", () => {
    const { core, effects } = startCore(undefined, '{\n  // Mine.\n    "session": { "cycleOrder": "created" } // by creation\n}\n')
    const writes = () => (effects as Effect[]).flatMap((effect) => (effect.type === 'writeSettings' ? [effect.text] : []))

    chooseTheme(core, 'Gruvbox')
    core.settingsChanged(undefined)
    chooseTheme(core, 'Rosé Pine')
    core.settingsChanged('{}')
    chooseTheme(core, 'Catppuccin')

    expect(writes()).toEqual([
      '{\n  // Mine.\n    "session": { "cycleOrder": "created" }, // by creation\n    "theme": "Gruvbox"\n}\n',
      `{
  // Your editor suggests every setting and its default from the schema.
  "$schema": "./settings.schema.json",
  "theme": "Rosé Pine"
}
`,
      '{\n  "theme": "Catppuccin"\n}',
    ])
  })

  it('keeps the Theme chosen when the Theme files change before the settings file is read again', () => {
    const { core } = startCore(undefined, '{ "theme": "Catppuccin" }')

    chooseTheme(core, 'Gruvbox')
    core.themeFilesChanged([{ fileName: 'nord.jsonc', text: '{ "name": "Nord" }' }])

    expect(core.theme().name).toBe('Gruvbox')
  })

  // A save caught halfway through an edit mustn't be written over with the settings from before it.
  it("choosing a Theme while the settings file can't be read applies it without writing the file, telling the user", () => {
    const { core, effects } = startCore(undefined, '{ "session": { "cycleOrder": "created" } }')

    core.settingsChanged('{ "cycleOrder": ')
    effects.length = 0
    chooseTheme(core, 'Gruvbox')
    core.settingsUnreadable()
    chooseTheme(core, 'Catppuccin')

    expect(core.theme().name).toBe('Catppuccin')
    expect(effects).toEqual([{ type: 'settingsUnreadable' }, { type: 'settingsUnreadable' }, { type: 'settingsUnreadable' }])
    expect(themesSent(core).map((theme) => theme.name)).toEqual(['Gruvbox', 'Catppuccin'])
  })

  it("keeps the Theme chosen while the settings file can't be read when the Theme files change", () => {
    const { core } = startCore(undefined, '{ "theme": "Tokyo Night" }')
    core.settingsUnreadable()

    chooseTheme(core, 'Gruvbox')
    core.themeFilesChanged([{ fileName: 'nord.jsonc', text: '{ "name": "Nord" }' }])

    expect(core.theme().name).toBe('Gruvbox')
  })
})

// Dracula as a Kitty theme.
const kittyDracula = `foreground #f8f8f2
background #282a36
color0 #21222c
color1 #ff5555
color2 #50fa7b
color3 #f1fa8c
color4 #bd93f9
color5 #ff79c6
color6 #8be9fd
color7 #f8f8f2
color8 #6272a4
color9 #ff6e6e
color10 #69ff94
color11 #ffffa5
color12 #d6acff
color13 #ff92df
color14 #a4ffff
color15 #ffffff
`

describe('importing a Theme', () => {
  it("choosing Import Theme asks for a file over the Current Session's window", () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id

    chooseAction(core, 'Import Theme')

    expect(effects).toEqual([{ type: 'pickThemeImport', sessionId }])
  })

  it("shows the Theme file a picked file makes in the Session's window, to be saved", () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    core.themeImportPicked(sessionId, { fileName: 'dracula.conf', text: kittyDracula })

    expect(importShown(core, sessionId)).toEqual({
      label: 'Import Theme › dracula',
      panel: { type: 'theme', theme: expect.objectContaining({ name: 'dracula' }), fileName: 'dracula.jsonc' },
    })
    expect(toldWindows(windowMessages)).toEqual([])
    expect(effects).toEqual([])
  })

  it('saving writes the Theme file, leaving the Theme in effect and the theme setting alone', () => {
    const { core, effects } = startCore(undefined, '{ "theme": "Gruvbox" }')
    core.themeImportPicked(core.state().sessions[0].id, { fileName: 'dracula.conf', text: kittyDracula })
    effects.length = 0

    enterInPalette(core)

    expect(effects).toEqual([
      { type: 'writeThemeFile', fileName: 'dracula.jsonc', text: expect.stringContaining('"name": "dracula"') },
    ])
    expect(core.theme().name).toBe('Gruvbox')
    expect(core.settings().theme).toBe('Gruvbox')
  })

  it('dismissing the Command Palette cancels the Import, so nothing is saved', () => {
    const { core, effects } = startCore()
    core.themeImportPicked(core.state().sessions[0].id, { fileName: 'dracula.conf', text: kittyDracula })
    effects.length = 0

    dismissPalette(core)
    enterInPalette(core)

    expect(effects).toEqual([])
  })

  it('Escape and Cmd+K cancel the Import too, closing the Command Palette', () => {
    for (const close of [escapeInPalette, (core: Core) => runAppAction(core, 'openCommandPalette', currentSession(core))]) {
      const { core, effects } = startCore()
      core.themeImportPicked(core.state().sessions[0].id, { fileName: 'dracula.conf', text: kittyDracula })
      expect(paletteShows(core)).toBe(true)
      effects.length = 0

      close(core)
      enterInPalette(core)

      expect(paletteShows(core)).toBe(false)
      expect(effects).toEqual([])
    }
  })

  it('saving closes the Command Palette', () => {
    const { core } = startCore()
    core.themeImportPicked(core.state().sessions[0].id, { fileName: 'dracula.conf', text: kittyDracula })

    enterInPalette(core)

    expect(paletteShows(core)).toBe(false)
  })

  it('Enter on a refused Import asks for another file, closing the Command Palette', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id
    core.themeImportPicked(sessionId, { fileName: 'notes.txt', text: 'not colours' })
    effects.length = 0

    enterInPalette(core)

    expect(effects).toEqual([{ type: 'pickThemeImport', sessionId }])
    expect(paletteShows(core)).toBe(false)
  })

  it("refuses the name of a Theme file's Theme, and the name of any file in the themes folder", () => {
    const { core, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id
    core.themeFilesChanged([
      { fileName: 'nord.jsonc', text: '{ "name": "Nord" }' },
      { fileName: 'broken.jsonc', text: 'not a Theme' },
    ])

    core.themeImportPicked(sessionId, { fileName: 'nord.conf', text: kittyDracula })
    const nameTaken = importShown(core, sessionId)
    core.themeImportPicked(sessionId, { fileName: 'broken.conf', text: kittyDracula })
    const fileTaken = importShown(core, sessionId)

    expect(nameTaken).toEqual({
      label: 'Import Theme › nord.conf',
      panel: {
        type: 'refused',
        title: "Couldn't import nord.conf",
        detail: 'The Theme file nord.jsonc already has the name Nord. Rename nord.conf and import it again.',
      },
    })
    expect(fileTaken).toEqual({
      label: 'Import Theme › broken.conf',
      panel: {
        type: 'refused',
        title: "Couldn't import broken.conf",
        detail: 'The themes folder already has broken.jsonc. Rename broken.conf and import it again.',
      },
    })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it('saves nothing for a refused Import, nor for the one before it', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id
    core.themeImportPicked(sessionId, { fileName: 'dracula.conf', text: kittyDracula })
    core.themeImportPicked(sessionId, { fileName: 'notes.txt', text: 'Buy milk.' })
    effects.length = 0

    enterInPalette(core)

    expect(effects).toEqual([{ type: 'pickThemeImport', sessionId }])
  })
})

// Relaunches from the saved snapshot with each Session changed by `update`, standing in for what later commands do,
// such as closing a Session with its Tabs or setting its Root directory.
function relaunchWith (stateStore: StateStore, update: (session: Session) => Session) {
  const { state, scrollback } = stateStore.load()!
  stateStore.save({ state: { ...state, sessions: state.sessions.map(update) }, scrollback })
  return startCore(stateStore)
}

describe('reopening a Closed Session', () => {
  // A closed `api` Session with two Tabs, the first split in two, and an Open Unnamed Session that is current.
  function startWithClosedApi () {
    const before = startCore()
    const { core, shellHost } = before
    const api = core.state().sessions[0].id
    renameSession(core, api, 'api')
    runAppAction(core, 'splitPaneVertically')
    runAppAction(core, 'newTab')
    runAppAction(core, 'newSession')
    const panes = core.state().sessions[0].tabs.flatMap((tab) => tab.panes);
    ['/Users/me/code/api', '/Users/me/code/api/src', '/tmp'].forEach((directory, index) =>
      shellHost.changeWorkingDirectory(panes[index].id, directory)
    )
    reportScrollback(core, panes[0].id, '$ ls\r\nsrc')
    const after = relaunchWith(before.stateStore, (session) =>
      session.id === api ? { ...session, status: 'closed' } : session
    )
    after.effects.length = 0
    return { ...after, api, saved: before.core.state().sessions[0], firstPaneId: panes[0].id }
  }

  it('brings back its Tabs, Pane layout and working directories with fresh Shells, as the Current Session', () => {
    const { core, shellHost, clock, effects, api, saved } = startWithClosedApi()
    expect(shellHost.started).toHaveLength(1)
    clock.advance(1_000)

    reopenSession(core, api)

    expect(core.state().sessions[0]).toEqual({ ...saved, lastUsedAt: 2_000 })
    expect(core.state().currentSessionId).toBe(api)
    expect(shellHost.started.slice(1)).toEqual([
      { paneId: expect.any(String), workingDirectory: '/Users/me/code/api' },
      { paneId: expect.any(String), workingDirectory: '/Users/me/code/api/src' },
      { paneId: expect.any(String), workingDirectory: '/tmp' },
    ])
    expect(effects).toEqual([{ type: 'showSession', sessionId: api }])
  })

  it('brings back its scrollback', () => {
    const { core, api, firstPaneId } = startWithClosedApi()

    reopenSession(core, api)

    expect(core.scrollback(firstPaneId)).toEqual({ text: '$ ls\r\nsrc', savedAt: 1_000 })
  })

  it('closed through its last Tab, gives it one fresh Tab at the home directory', () => {
    const { core, shellHost } = startCore(undefined, keepingWithoutNameOrRoot)
    const closed = core.state().sessions[0]
    shellHost.changeWorkingDirectory(closed.tabs[0].panes[0].id, '/Users/me/code/api')
    runAppAction(core, 'newSession')
    shellHost.exit(closed.tabs[0].panes[0].id)

    reopenSession(core, closed.id)

    const session = core.state().sessions[0]
    expect(session.status).toBe('open')
    expect(session.tabs).toHaveLength(1)
    expect(session.focusedTabId).toBe(session.tabs[0].id)
    expect(session.tabs[0].panes[0].workingDirectory).toBe('/Users/me')
    expect(shellHost.started.at(-1)).toEqual({ paneId: session.tabs[0].panes[0].id, workingDirectory: '/Users/me' })
    expect(core.state().currentSessionId).toBe(closed.id)
  })

  it('closed through its last Tab, starts that Tab at its Root directory when it has one', () => {
    const before = startCore(undefined, keepingWithoutNameOrRoot)
    const closed = before.core.state().sessions[0]
    runAppAction(before.core, 'newSession')
    before.shellHost.exit(closed.tabs[0].panes[0].id)
    const after = relaunchWith(before.stateStore, (session) =>
      session.id === closed.id ? { ...session, rootDirectory: '/Users/me/code/api' } : session
    )

    reopenSession(after.core, closed.id)

    const session = after.core.state().sessions[0]
    expect(session.tabs[0].panes[0].workingDirectory).toBe('/Users/me/code/api')
    expect(after.shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/api')
  })
})

// Sessions named `api` and `api 2`, and an Unnamed Session at ~/code/api, which is current.
function startWithTakenNames () {
  const started = startCore()
  const { core, shellHost } = started
  renameSession(core, core.state().sessions[0].id, 'api')
  runAppAction(core, 'newSession')
  renameSession(core, core.state().sessions[1].id, 'api 2')
  runAppAction(core, 'newSession')
  const unnamed = core.state().sessions[2]
  shellHost.changeWorkingDirectory(unnamed.tabs[0].panes[0].id, '/Users/me/code/api')
  started.effects.length = 0
  return { ...started, unnamed: unnamed.id }
}

describe('renaming a Session', () => {
  it("asks for a name, suggesting the current Pane's folder name", () => {
    const { core, shellHost, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id
    shellHost.changeWorkingDirectory(core.state().sessions[0].tabs[0].panes[0].id, '/some/dir/somewhere')

    chooseAction(core, 'Rename Session')

    expect(paletteView(core, sessionId)).toMatchObject({
      shown: true,
      input: { text: 'somewhere', placeholder: sessionNamePrompt, readOnly: false },
      rows: [],
    })
    expect(toldWindows(windowMessages)).toEqual([])
    expect(effects).toEqual([])
  })

  it('closes the Command Palette once answered, and on Escape or Cmd+K unanswered', () => {
    const closings = [
      (core: Core) => renameSession(core, currentSession(core), 'web'),
      escapeInPalette,
      (core: Core) => runAppAction(core, 'openCommandPalette', currentSession(core)),
    ]
    for (const close of closings) {
      const { core } = startCore()
      chooseAction(core, 'Rename Session')

      close(core)

      expect(paletteShows(core)).toBe(false)
    }
  })

  it('suggests the folder name with the next free number when other Sessions hold it', () => {
    const { core, windowMessages, unnamed } = startWithTakenNames()

    chooseAction(core, 'Rename Session')

    expect(prompted(core, unnamed)).toEqual({ asks: sessionNamePrompt, text: 'api 3' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it("suggests the Session's own name without a number", () => {
    const { core, shellHost, windowMessages } = startCore()
    const session = core.state().sessions[0]
    shellHost.changeWorkingDirectory(session.tabs[0].panes[0].id, '/Users/me/code/api')
    renameSession(core, session.id, 'api')

    chooseAction(core, 'Rename Session')

    expect(prompted(core, session.id)).toEqual({ asks: sessionNamePrompt, text: 'api' })
    expect(toldWindows(windowMessages)).toEqual([])
  })

  it('gives a name another Session holds the next free number, keeping names unique', () => {
    const { core, unnamed } = startWithTakenNames()

    renameSession(core, unnamed, 'api')

    expect(core.state().sessions.map((session) => session.name)).toEqual(['api', 'api 2', 'api 3'])
  })

  it("keeps a Session's name when it's renamed to the name it already has", () => {
    const { core } = startWithTakenNames()
    chooseSession(core, core.state().sessions[1].id)

    renameSession(core, core.state().sessions[1].id, 'api 2')

    expect(core.state().sessions[1].name).toBe('api 2')
  })

  it('ignores a blank name, leaving the Session as it was', () => {
    const { core, unnamed } = startWithTakenNames()

    renameSession(core, unnamed, '   ')

    expect(core.sessionLabel(unnamed)).toBe('Session 1 (~/code/api)')
  })
})

// The Session's Root directory set at ~/code/api, with its Pane moved on to ~/code/api/src. A settings file's text is read
// before starting, as `startCore` reads it.
function startWithRoot (config?: string) {
  const started = startCore(undefined, config)
  const { core, shellHost } = started
  const session = core.state().sessions[0]
  const paneId = session.tabs[0].panes[0].id
  shellHost.changeWorkingDirectory(paneId, '/Users/me/code/api')
  chooseAction(core, 'Set Session Root')
  shellHost.changeWorkingDirectory(paneId, '/Users/me/code/api/src')
  return { ...started, sessionId: session.id }
}

describe("a Session's Root directory", () => {
  it("is set to the current Pane's working directory", () => {
    const { core } = startWithRoot()

    expect(core.state().sessions[0].rootDirectory).toBe('/Users/me/code/api')
  })

  it('is where new Tabs start once set', () => {
    const { core, shellHost } = startWithRoot()

    runAppAction(core, 'newTab')

    const tab = core.state().sessions[0].tabs[1]
    expect(tab.panes[0].workingDirectory).toBe('/Users/me/code/api')
    expect(shellHost.started.at(-1)).toEqual({ paneId: tab.panes[0].id, workingDirectory: '/Users/me/code/api' })
  })

  it("doesn't change where splits start, which is the current Pane's working directory", () => {
    const { core, shellHost } = startWithRoot()

    runAppAction(core, 'splitPaneVertically')

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/api/src')
  })

  it("once cleared, is gone, and new Tabs start in the current Pane's working directory again", () => {
    const { core, shellHost } = startWithRoot()

    chooseAction(core, 'Clear Session Root')
    runAppAction(core, 'newTab')

    expect(core.state().sessions[0].rootDirectory).toBeUndefined()
    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/api/src')
  })

  it("once set, names an Unnamed Session after the last segment of its path, freeing the Session's label number", () => {
    const { core } = startWithRoot()

    expect(core.state().sessions[0].name).toBe('api')
    expect(core.state().sessions[0].labelNumber).toBeUndefined()
  })

  it('once set, gives a name another Session holds the number 2', () => {
    const { core, shellHost } = startCore()
    renameSession(core, core.state().sessions[0].id, 'api')
    runAppAction(core, 'newSession')
    shellHost.changeWorkingDirectory(core.state().sessions[1].tabs[0].panes[0].id, '/Users/me/code/api')

    chooseAction(core, 'Set Session Root')

    expect(core.state().sessions.map((session) => session.name)).toEqual(['api', 'api 2'])
  })

  it('once set, gives a name other Sessions hold the next free number, keeping names unique', () => {
    const { core } = startWithTakenNames()

    chooseAction(core, 'Set Session Root')

    expect(core.state().sessions.map((session) => session.name)).toEqual(['api', 'api 2', 'api 3'])
  })

  // Only a Closed Session can be left without Tabs, and a Closed Session has no window, so production sends no key press
  // for it. The key press here guards the App Action runner's check that an App Action needing a Tab does nothing
  // without one.
  it("can't be set on a Session without Tabs, which stays unnamed", () => {
    const { core, shellHost } = startWithKeyboardShortcuts('{ "setSessionRoot": "Cmd+Shift+R" }')
    core.settingsChanged(keepingWithoutNameOrRoot)
    const closed = core.state().sessions[0].id
    const session = () => core.state().sessions.find(({ id }) => id === closed)!
    runAppAction(core, 'newSession')
    shellHost.exit(session().tabs[0].panes[0].id)
    expect(session().status).toBe('closed')
    expect(session().tabs).toEqual([])

    core.keyPressed(closed, press('R', 'KeyR', 'meta', 'shift'))

    expect(session().rootDirectory).toBeUndefined()
    expect(session().name).toBeUndefined()
  })

  it('once set at the filesystem root, names an Unnamed Session `/`', () => {
    const { core, shellHost } = startCore()
    shellHost.changeWorkingDirectory(core.state().sessions[0].tabs[0].panes[0].id, '/')

    chooseAction(core, 'Set Session Root')

    expect(core.state().sessions[0].name).toBe('/')
  })

  it('once set, moves the Session it names among the named Sessions in cycle order', () => {
    const { core, shellHost } = startCore()
    renameSession(core, core.state().sessions[0].id, 'zed')
    runAppAction(core, 'newSession')
    shellHost.changeWorkingDirectory(core.state().sessions[1].tabs[0].panes[0].id, '/Users/me/code/api')

    chooseAction(core, 'Set Session Root')

    expect(openSessionLabelsInCycleOrder(core)).toEqual(['api', 'zed'])
  })

  it('keeps the name it gave when cleared, or when set somewhere else', () => {
    const { core, shellHost, sessionId } = startWithRoot()

    chooseAction(core, 'Clear Session Root')
    expect(core.sessionLabel(sessionId)).toBe('api')

    shellHost.changeWorkingDirectory(core.state().sessions[0].tabs[0].panes[0].id, '/Users/me/code/web')
    chooseAction(core, 'Set Session Root')
    expect(core.sessionLabel(sessionId)).toBe('api')
  })

  it("once set, leaves a named Session's name alone, whether it had a Root directory or not", () => {
    const { core, shellHost } = startCore()
    const session = core.state().sessions[0]
    const paneId = session.tabs[0].panes[0].id
    renameSession(core, session.id, 'backend')
    shellHost.changeWorkingDirectory(paneId, '/Users/me/code/api')

    chooseAction(core, 'Set Session Root')
    expect(core.state().sessions[0].name).toBe('backend')

    shellHost.changeWorkingDirectory(paneId, '/Users/me/code/web')
    chooseAction(core, 'Set Session Root')
    expect(core.state().sessions[0].name).toBe('backend')
  })

  // Relaunched with an Unnamed Session at ~/code/api whose Root directory is ~/code/api, as saved before setting a Root
  // directory named Sessions.
  function relaunchWithUnnamedRoot () {
    const before = startCore()
    const paneId = before.core.state().sessions[0].tabs[0].panes[0].id
    before.shellHost.changeWorkingDirectory(paneId, '/Users/me/code/api')
    return relaunchWith(before.stateStore, (session) => ({ ...session, rootDirectory: '/Users/me/code/api' }))
  }

  it("isn't what names an Unnamed Session that already had it at relaunch", () => {
    const { core } = relaunchWithUnnamedRoot()

    expect(core.sessionLabel(core.state().sessions[0].id)).toBe('Session 1 (~/code/api)')
  })

  it('names an Unnamed Session that already had it when set again', () => {
    const { core } = relaunchWithUnnamedRoot()

    chooseAction(core, 'Set Session Root')

    expect(core.state().sessions[0].name).toBe('api')
  })
})

describe('closing a Session', () => {
  // A Session with two Tabs, the first split in two with scrollback in its left Pane, and a second Session, created
  // later, that is current. The first Session is made current again.
  function startWithSessionToClose () {
    const started = startWithThreePanes()
    const { core, clock, left } = started
    core.settingsChanged(keepingWithoutNameOrRoot)
    runAppAction(core, 'closePane')
    runAppAction(core, 'newTab')
    reportScrollback(core, left, '$ ls\r\nsrc')
    clock.advance(1_000)
    runAppAction(core, 'newSession')
    const other = core.state().sessions[1].id
    clock.advance(1_000)
    runAppAction(core, 'nextSession')
    started.shellHost.stopped.length = 0
    started.effects.length = 0
    return { ...started, other, saved: core.state().sessions[0] }
  }

  it('makes it a Closed Session that keeps its Tabs and Panes, keeping every Shell running and closing its window', () => {
    const { core, shellHost, effects, sessionId, saved, other } = startWithSessionToClose()

    chooseAction(core, 'Close Session')

    expect(core.state().sessions[0]).toEqual({ ...saved, status: 'closed' })
    expect(shellHost.stopped).toEqual([])
    expect(core.state().currentSessionId).toBe(other)
    expect(effects).toEqual([
      { type: 'closeWindow', sessionId },
      { type: 'showSession', sessionId: other },
    ])
  })

  it('follows the working directories its running Shells report', () => {
    const { core, shellHost, left } = startWithSessionToClose()
    runAppAction(core, 'closeSession')

    shellHost.changeWorkingDirectory(left, '/tmp')

    expect(core.state().sessions[0].tabs[0].panes[0]).toMatchObject({ id: left, workingDirectory: '/tmp' })
  })

  it('keeps the Pane of a Shell that exits while it is closed, with its scrollback, and starts a fresh Shell there when reopened', () => {
    const { core, shellHost, sessionId, saved, left } = startWithSessionToClose()
    runAppAction(core, 'closeSession')
    const startedBefore = shellHost.started.length

    shellHost.exit(left)

    expect(core.state().sessions[0]).toEqual({ ...saved, status: 'closed' })
    expect(core.scrollback(left)).toEqual({ text: '$ ls\r\nsrc', savedAt: 1_000 })

    reopenSession(core, sessionId)

    expect(shellHost.started.slice(startedBefore)).toEqual([{ paneId: left, workingDirectory: '/Users/me' }])
  })

  it('brings back its Tabs, Panes and scrollback when reopened, with the Shells still running', () => {
    const { core, shellHost, clock, sessionId, saved, left } = startWithSessionToClose()
    runAppAction(core, 'closeSession')
    const startedBefore = shellHost.started.length
    clock.advance(1_000)

    reopenSession(core, sessionId)

    expect(core.state().sessions[0]).toEqual({ ...saved, lastUsedAt: 4_000 })
    expect(shellHost.started).toHaveLength(startedBefore)
    expect(core.scrollback(left)).toEqual({ text: '$ ls\r\nsrc', savedAt: 1_000 })
  })

  it('as the last Open Session, leaves no Current Session and hides the app', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id

    runAppAction(core, 'closeSession')

    expect(core.state().currentSessionId).toBeUndefined()
    expect(effects).toEqual([{ type: 'closeWindow', sessionId }, { type: 'hideApp' }])
  })
})

describe('deleting a Session', () => {
  it('asks for confirmation, leaving the Session as it was', () => {
    const { core, shellHost, effects } = startCore()
    const before = core.state()

    chooseAction(core, 'Delete Session')

    expect(effects).toEqual([{ type: 'confirmDelete', sessionId: before.sessions[0].id }])
    expect(core.state()).toBe(before)
    expect(shellHost.stopped).toEqual([])
  })

  it("names the programs deleting ends, Hidden Tabs' too, each once in the order of its Panes, counting repeats", () => {
    const { core, shellHost, effects, sessionId, left, topRight, bottomRight } = startWithThreePanes()
    runAppAction(core, 'newTab')
    const lastTab = core.state().sessions[0].tabs[1]
    runAppAction(core, 'hideTab')
    shellHost.changeRunningProgram(left, 'vim')
    shellHost.changeRunningProgram(topRight, 'claude')
    shellHost.changeRunningProgram(bottomRight, 'vim')
    shellHost.changeRunningProgram(lastTab.panes[0].id, 'less')
    effects.length = 0

    chooseAction(core, 'Delete Session')

    expect(effects).toEqual([
      {
        type: 'confirmDelete',
        sessionId,
        programs: [
          { program: 'vim', count: 2 },
          { program: 'claude', count: 1 },
          { program: 'less', count: 1 },
        ],
      },
    ])
  })

  it('once confirmed, removes an Open Session for good, stopping its Shells and closing its window', () => {
    const before = startWithThreePanes()
    const { core, shellHost, effects, sessionId, left, topRight, bottomRight } = before
    reportScrollback(core, left, '$ ls')
    runAppAction(core, 'newSession')
    const other = core.state().sessions[1].id
    runAppAction(core, 'nextSession')
    effects.length = 0

    core.deleteConfirmed(sessionId)

    expect(core.state().sessions.map((session) => session.id)).toEqual([other])
    expect(core.state().currentSessionId).toBe(other)
    expect(shellHost.stopped).toEqual([left, topRight, bottomRight])
    expect(effects).toEqual([
      { type: 'closeWindow', sessionId },
      { type: 'showSession', sessionId: other },
    ])
    const after = startCore(before.stateStore)
    expect(after.core.state().sessions.map((session) => session.id)).toEqual([other])
    expect(after.core.scrollback(left)).toBeUndefined()
  })

  it('never announces a state whose Current Session is gone', () => {
    const { core } = startCore()
    const deleted = core.state().sessions[0].id
    runAppAction(core, 'newSession')
    runAppAction(core, 'nextSession')
    const currentSessionIds: unknown[] = []
    core.onStateChange((state) => currentSessionIds.push(state.currentSessionId))

    core.deleteConfirmed(deleted)

    expect(currentSessionIds).not.toContain(deleted)
    expect(currentSessionIds.at(-1)).toBe(core.state().sessions[0].id)
  })

  it('once confirmed, removes a Closed Session, stopping the Shells still running in it, with no window to close', () => {
    const { core, shellHost, effects } = startCore()
    renameSession(core, core.state().sessions[0].id, 'api')
    runAppAction(core, 'splitPaneVertically')
    const closed = core.state().sessions[0]
    const [exited, running] = closed.tabs[0].panes.map((pane) => pane.id)
    runAppAction(core, 'newSession')
    chooseSession(core, closed.id)
    runAppAction(core, 'closeSession')
    shellHost.exit(exited)
    effects.length = 0

    core.deleteConfirmed(closed.id)

    expect(core.state().sessions).toHaveLength(1)
    expect(shellHost.stopped).toEqual([running])
    expect(effects).toEqual([])
  })

  it('once confirmed, removes a Closed Session without anything to stop or close', () => {
    const { core, shellHost, effects } = startCore()
    const closed = core.state().sessions[0]
    runAppAction(core, 'newSession')
    shellHost.exit(closed.tabs[0].panes[0].id)
    effects.length = 0

    core.deleteConfirmed(closed.id)

    expect(core.state().sessions).toHaveLength(1)
    expect(shellHost.stopped).toEqual([])
    expect(effects).toEqual([])
  })

  it("frees an Unnamed Session's label number", () => {
    const { core } = startCore()
    const first = core.state().sessions[0].id
    runAppAction(core, 'newSession')
    core.deleteConfirmed(first)

    runAppAction(core, 'newSession')

    expect(core.sessionLabel(core.state().sessions[1].id)).toBe('Session 1 (~)')
  })
})

describe('the new Tab directory setting', () => {
  it('set to home, starts new Tabs at the home directory, even in a Session with a Root directory', () => {
    const { core, shellHost } = startWithRoot('{ "tab": { "startDirectory": "home" } }')

    runAppAction(core, 'newTab')

    const tab = core.state().sessions[0].tabs[1]
    expect(tab.panes[0].workingDirectory).toBe('/Users/me')
    expect(shellHost.started.at(-1)).toEqual({ paneId: tab.panes[0].id, workingDirectory: '/Users/me' })
  })

  it("set to current, starts new Tabs in the current Pane's working directory, even in a Session with a Root directory", () => {
    const { core, shellHost } = startWithRoot('{ "tab": { "startDirectory": "current" } }')

    runAppAction(core, 'newTab')

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/api/src')
  })

  it('is root by default', () => {
    const { core } = startCore()

    expect(core.settings().tab.startDirectory).toBe('root')
  })

  it('rejects anything else, keeping root', () => {
    const { core, effects } = startCore(undefined, '{ "tab": { "startDirectory": "/Users/me/code" } }')

    expect(core.settings().tab.startDirectory).toBe('root')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['tab.startDirectory'] }])
  })

  it('set to home, starts the fresh Tab of a Session reopened after closing through its last Tab at the home directory', () => {
    const { core, shellHost, sessionId } = startWithRoot('{ "tab": { "startDirectory": "home" } }')
    const paneId = core.state().sessions[0].tabs[0].panes[0].id
    runAppAction(core, 'newSession')
    shellHost.exit(paneId)

    reopenSession(core, sessionId)

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me')
  })

  it('set to current, starts the fresh Tab of a Session reopened after closing through its last Tab at its Root directory', () => {
    const { core, shellHost, sessionId } = startWithRoot('{ "tab": { "startDirectory": "current" } }')
    const paneId = core.state().sessions[0].tabs[0].panes[0].id
    runAppAction(core, 'newSession')
    shellHost.exit(paneId)

    reopenSession(core, sessionId)

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/api')
  })

  it('set to current, starts the fresh Tab of a Session without a Root directory, reopened after closing through its last Tab, at the home directory', () => {
    const { core, shellHost } = startCore(
      undefined,
      '{ "tab": { "startDirectory": "current" }, "session": { "withoutNameOrRootOnClose": "keep" } }'
    )
    const closed = core.state().sessions[0]
    shellHost.changeWorkingDirectory(closed.tabs[0].panes[0].id, '/Users/me/code/api')
    runAppAction(core, 'newSession')
    shellHost.exit(closed.tabs[0].panes[0].id)

    reopenSession(core, closed.id)

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me')
  })

  it('applies to the next Tab once changed', () => {
    const { core, shellHost } = startWithRoot()

    core.settingsChanged('{ "tab": { "startDirectory": "home" } }')
    runAppAction(core, 'newTab')

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me')
  })
})

describe('the split Pane directory setting', () => {
  it('set to root, starts the new Pane at the Root directory', () => {
    const { core, shellHost } = startWithRoot('{ "pane": { "startDirectory": "root" } }')

    runAppAction(core, 'splitPaneVertically')

    const tab = core.state().sessions[0].tabs[0]
    expect(tab.panes[1].workingDirectory).toBe('/Users/me/code/api')
    expect(shellHost.started.at(-1)).toEqual({ paneId: tab.panes[1].id, workingDirectory: '/Users/me/code/api' })
  })

  it("set to root, starts the new Pane in the split Pane's working directory in a Session without a Root directory", () => {
    const { core, shellHost } = startCore(undefined, '{ "pane": { "startDirectory": "root" } }')
    const session = core.state().sessions[0]
    shellHost.changeWorkingDirectory(session.tabs[0].panes[0].id, '/Users/me/code/api')

    runAppAction(core, 'splitPaneVertically')

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/api')
  })

  it('set to home, starts the new Pane at the home directory', () => {
    const { core, shellHost } = startWithRoot('{ "pane": { "startDirectory": "home" } }')

    runAppAction(core, 'splitPaneVertically')

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me')
  })

  it('is current by default', () => {
    const { core } = startCore()

    expect(core.settings().pane.startDirectory).toBe('current')
  })

  it('rejects anything else, keeping current', () => {
    const { core, effects } = startCore(undefined, '{ "pane": { "startDirectory": "parent" } }')

    expect(core.settings().pane.startDirectory).toBe('current')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['pane.startDirectory'] }])
  })

  it('applies to the next split once changed', () => {
    const { core, shellHost } = startWithRoot()

    core.settingsChanged('{ "pane": { "startDirectory": "root" } }')
    runAppAction(core, 'splitPaneVertically')

    expect(shellHost.started.at(-1)?.workingDirectory).toBe('/Users/me/code/api')
  })
})

describe('the setting for closing Sessions with neither a name nor a Root directory', () => {
  it('deletes them by default', () => {
    const { core } = startCore()
    const kept = core.state().sessions[0].id
    runAppAction(core, 'newSession')

    chooseAction(core, 'Close Session')

    expect(core.state().sessions.map((session) => session.id)).toEqual([kept])
  })

  it('takes keep', () => {
    const { core } = startCore(undefined, '{ "session": { "withoutNameOrRootOnClose": "keep" } }')

    expect(core.settings().session.withoutNameOrRootOnClose).toBe('keep')
  })

  it('rejects anything else, deleting them', () => {
    const { core, effects } = startCore(undefined, '{ "session": { "withoutNameOrRootOnClose": "archive" } }')

    expect(core.settings().session.withoutNameOrRootOnClose).toBe('delete')
    expect(effects).toEqual([{ type: 'settingsRejected', settings: ['session.withoutNameOrRootOnClose'] }])
  })

  describe('set to delete', () => {
    // An Unnamed Session split in two with scrollback, current, and a second Unnamed Session, created earlier.
    function startDeleting (stateStore?: StateStore) {
      const started = startCore(stateStore, '{ "session": { "withoutNameOrRootOnClose": "delete" } }')
      const { core, clock } = started
      const other = core.state().sessions[0].id
      clock.advance(1_000)
      runAppAction(core, 'newSession')
      const session = core.state().sessions[1]
      runAppAction(core, 'splitPaneVertically')
      const paneIds = core.state().sessions[1].tabs[0].panes.map((pane) => pane.id)
      reportScrollback(core, paneIds[0], '$ ls')
      started.shellHost.stopped.length = 0
      started.effects.length = 0
      return { ...started, sessionId: session.id, other, paneIds }
    }

    function sessionIds (core: ReturnType<typeof startCore>['core']) {
      return core.state().sessions.map((session) => session.id)
    }

    it('deletes one closed by Close Session, stopping its Shells and closing its window', () => {
      const started = startDeleting()
      const { core, shellHost, effects, sessionId, other, paneIds } = started

      chooseAction(core, 'Close Session')

      expect(sessionIds(core)).toEqual([other])
      expect(core.state().currentSessionId).toBe(other)
      expect(shellHost.stopped).toEqual(paneIds)
      expect(effects).toEqual([
        { type: 'closeWindow', sessionId },
        { type: 'showSession', sessionId: other },
      ])
      const after = startCore(started.stateStore)
      expect(sessionIds(after.core)).toEqual([other])
      expect(after.core.scrollback(paneIds[0])).toBeUndefined()
    })

    it('deletes one whose last Pane is closed, stopping each Shell once', () => {
      const started = startDeleting()
      const { core, shellHost, effects, sessionId, other, paneIds } = started

      runAppAction(core, 'closePane')
      runAppAction(core, 'closePane')

      expect(sessionIds(core)).toEqual([other])
      expect(shellHost.stopped).toEqual([paneIds[1], paneIds[0]])
      expect(effects).toEqual([
        { type: 'closeWindow', sessionId },
        { type: 'showSession', sessionId: other },
      ])
      expect(sessionIds(startCore(started.stateStore).core)).toEqual([other])
    })

    it("deletes one whose last Pane's Shell exits", () => {
      const started = startDeleting()
      const { core, shellHost, sessionId, other, paneIds } = started

      for (const paneId of paneIds) shellHost.exit(paneId)

      expect(sessionIds(core)).toEqual([other])
      expect(started.effects).toContainEqual({ type: 'closeWindow', sessionId })
      expect(sessionIds(startCore(started.stateStore).core)).toEqual([other])
    })

    // A restart or shutdown confirms the quit without asking, so this covers it too.
    it('deletes Open and Closed ones on quitting, Closed ones from before it was set included', () => {
      const before = startCore(undefined, keepingWithoutNameOrRoot)
      const { core } = before
      runAppAction(core, 'newSession')
      runAppAction(core, 'closeSession')
      runAppAction(core, 'newSession')
      const named = core.state().sessions[2].id
      renameSession(core, named, 'api')
      runAppAction(core, 'newSession')
      const rooted = core.state().sessions[3].id
      chooseAction(core, 'Set Session Root')
      core.settingsChanged('{ "session": { "withoutNameOrRootOnClose": "delete" } }')
      before.effects.length = 0

      core.quitConfirmed()

      expect(before.effects).toEqual([{ type: 'quit' }])
      const after = startCore(before.stateStore)
      expect(sessionIds(after.core)).toEqual([named, rooted])
      expect(after.core.state().currentSessionId).toBe(rooted)
    })

    it('on quitting, passes the Current Session on to the most recently used Open Session left', () => {
      const before = startDeleting()
      const { core, clock, other } = before
      chooseSession(core, other)
      renameSession(core, other, 'api')
      clock.advance(1_000)
      runAppAction(core, 'newSession')
      const web = core.state().sessions[2].id
      renameSession(core, web, 'web')
      clock.advance(1_000)
      runAppAction(core, 'newSession')
      before.effects.length = 0

      core.quitConfirmed()

      expect(before.effects).toEqual([{ type: 'quit' }])
      const after = startCore(before.stateStore)
      expect(sessionIds(after.core)).toEqual([other, web])
      expect(after.core.state().currentSessionId).toBe(web)
    })

    it('has the quit confirmation name the Sessions quitting deletes, by their labels, with the programs it ends', () => {
      const { core, shellHost, effects, paneIds } = startDeleting()
      shellHost.changeRunningProgram(paneIds[1], 'vim')

      core.quitRequested()

      expect(effects).toEqual([
        {
          type: 'confirmQuit',
          deleted: [
            { label: 'Session 1 (~)', programs: [] },
            { label: 'Session 2 (~)', programs: [{ program: 'vim', count: 1 }] },
          ],
        },
      ])
    })

    it('has the restart confirmation name the Sessions restarting deletes', () => {
      const { core, effects } = startDeleting()

      core.restartRequested()

      expect(effects).toEqual([
        {
          type: 'confirmQuit',
          restart: true,
          deleted: [
            { label: 'Session 1 (~)', programs: [] },
            { label: 'Session 2 (~)', programs: [] },
          ],
        },
      ])
    })

    it('quits without asking when quitting deletes none', () => {
      const { core, effects, sessionId, other } = startDeleting()
      renameSession(core, sessionId, 'api')
      chooseSession(core, other)
      renameSession(core, other, 'web')
      effects.length = 0

      core.quitRequested()

      expect(effects).toEqual([{ type: 'saveForQuit' }])
    })

    it('on quitting, ends the Shells of the Sessions it deletes alone', () => {
      const { core, shellHost, other, paneIds } = startDeleting()
      chooseSession(core, other)
      renameSession(core, other, 'web')

      core.quitConfirmed()

      expect(shellHost.stopped).toEqual(paneIds)
    })

    it('makes a named one a Closed Session as usual', () => {
      const { core, sessionId } = startDeleting()
      renameSession(core, sessionId, 'api')

      runAppAction(core, 'closeSession')

      expect(core.state().sessions[1].status).toBe('closed')
    })

    it('makes one with a Root directory a Closed Session as usual', () => {
      const { core } = startDeleting()
      chooseAction(core, 'Set Session Root')

      runAppAction(core, 'closeSession')

      expect(core.state().sessions[1].status).toBe('closed')
    })

    // An Unnamed Session with a Root directory, as saved before setting a Root directory named Sessions.
    it('deletes an Unnamed one whose Root directory was cleared', () => {
      const before = startCore()
      const other = before.core.state().sessions[0].id
      runAppAction(before.core, 'newSession')
      const unnamed = before.core.state().sessions[1].id
      const { core } = relaunchWith(before.stateStore, (session) =>
        session.id === unnamed ? { ...session, rootDirectory: '/Users/me/code/api' } : session
      )
      core.settingsChanged('{ "session": { "withoutNameOrRootOnClose": "delete" } }')
      chooseAction(core, 'Clear Session Root')

      runAppAction(core, 'closeSession')

      expect(sessionIds(core)).toEqual([other])
    })

    // Named, or given a Root directory.
    const kept = [
      (core: ReturnType<typeof startCore>['core'], sessionId: string) => renameSession(core, sessionId, 'api'),
      (core: ReturnType<typeof startCore>['core']) => chooseAction(core, 'Set Session Root'),
    ]

    it('makes a kept one whose last Pane is closed a Closed Session as usual', () => {
      for (const keep of kept) {
        const { core, sessionId } = startDeleting()
        keep(core, sessionId)

        runAppAction(core, 'closePane')
        runAppAction(core, 'closePane')

        expect(core.state().sessions[1].status).toBe('closed')
      }
    })

    it("makes a kept one whose last Pane's Shell exits a Closed Session as usual", () => {
      for (const keep of kept) {
        const { core, shellHost, sessionId, paneIds } = startDeleting()
        keep(core, sessionId)

        for (const paneId of paneIds) shellHost.exit(paneId)

        expect(core.state().sessions[1].status).toBe('closed')
      }
    })
  })
})

describe('the Command Palette', () => {
  // `web` with a Tab at ~/code/web and a second Tab split in two at ~/code/web/src, the right Pane running vim; `api`
  // at ~/code/api; `old`, closed through its last Tab; and an Unnamed Session at the home directory, which is current.
  function startWithPaletteSessions () {
    const started = startCore()
    const { core, shellHost, clock } = started
    const web = core.state().sessions[0].id
    renameSession(core, web, 'web')
    shellHost.changeWorkingDirectory(core.state().sessions[0].tabs[0].panes[0].id, '/Users/me/code/web')
    runAppAction(core, 'newTab')
    shellHost.changeWorkingDirectory(core.state().sessions[0].tabs[1].panes[0].id, '/Users/me/code/web/src')
    runAppAction(core, 'splitPaneVertically')
    shellHost.changeRunningProgram(core.state().sessions[0].tabs[1].panes[1].id, 'vim')
    for (const name of ['api', 'old', undefined]) {
      clock.advance(1_000)
      runAppAction(core, 'newSession')
      if (name) renameSession(core, core.state().sessions.at(-1)!.id, name)
    }
    const [, api, old, unnamed] = core.state().sessions.map((session) => session.id)
    shellHost.changeWorkingDirectory(core.state().sessions[1].tabs[0].panes[0].id, '/Users/me/code/api')
    shellHost.exit(core.state().sessions[2].tabs[0].panes[0].id)
    started.effects.length = 0
    return { ...started, web, api, old, unnamed }
  }

  // The palette Sessions with two Hidden Tabs: web's vim, and api's api, api keeping a new Tab shown.
  function startWithHiddenPaletteTabs () {
    const started = startWithPaletteSessions()
    const { core, web, api } = started
    runAppAction(core, 'hideTab', web)
    runAppAction(core, 'newTab', api)
    runAppAction(core, 'focusTab1', api)
    runAppAction(core, 'hideTab', api)
    return started
  }

  it('narrows to every Session with `ss `, the Open ones in cycle order and then the Closed ones, marking them', () => {
    const { core, web, api, old } = startWithPaletteSessions()

    expect(searchPalette(core, 'ss ')).toEqual([
      paletteRow({ label: 'api', kind: 'Session' }),
      paletteRow({ label: 'web', kind: 'Session' }),
      paletteRow({ label: 'Session 1 (~)', kind: 'Current Session', current: true }),
      paletteRow({ label: 'old', detail: 'Closed', kind: 'Session' }),
    ])

    core.settingsChanged('{ "session": { "cycleOrder": "created" } }')
    expect(summarize(searchPalette(core, 'ss '))).toEqual([
      'session web',
      'session api',
      'session Session 1 (~)',
      'session old',
    ])
    for (const [row, sessionId] of [[0, web], [1, api], [3, old]] as const) {
      choosePaletteResult(core, searchPalette(core, 'ss ')[row])
      expect(core.state().currentSessionId).toBe(sessionId)
    }
  })

  it('searches with `ss ` the Open Sessions first, a Closed Session coming after any Open match however well it matches', () => {
    const { core } = startWithPaletteSessions()

    expect(summarize(searchPalette(core, 'ss o'))).toEqual(['session Session 1 (~)', 'session old'])
  })

  it('narrows with `ss ` to the Closed Sessions in cycle order too', () => {
    const { core, web } = startWithPaletteSessions()
    chooseSession(core, web)
    runAppAction(core, 'closeSession')

    expect(summarize(searchPalette(core, 'ss '))).toEqual([
      'session api',
      'session Session 1 (~)',
      'session old',
      'session web',
    ])

    core.settingsChanged('{ "session": { "cycleOrder": "created" } }')
    expect(summarize(searchPalette(core, 'ss '))).toEqual([
      'session api',
      'session Session 1 (~)',
      'session web',
      'session old',
    ])
  })

  it('searches with `ss ` the Open Sessions best match first, keeping cycle order on ties', () => {
    const { core, web, api, unnamed } = startWithPaletteSessions()
    for (const [sessionId, name] of [[api, 'docs'], [web, 'ops']]) {
      chooseSession(core, sessionId)
      renameSession(core, sessionId, name)
    }
    chooseSession(core, unnamed)

    expect(summarize(searchPalette(core, 'ss o'))).toEqual([
      'session ops',
      'session docs',
      'session Session 1 (~)',
      'session old',
    ])
  })

  describe('the Session search order setting', () => {
    it('set to cycle, narrows with `ss ` to every Session in cycle order alone, Open and Closed together', () => {
      const { core } = startWithPaletteSessions()
      core.settingsChanged('{ "commandPalette": { "sessionSearchOrder": "cycle" } }')

      expect(summarize(searchPalette(core, 'ss '))).toEqual([
        'session api',
        'session old',
        'session web',
        'session Session 1 (~)',
      ])
      expect(summarize(searchPalette(core, 'ss o'))).toEqual(['session old', 'session Session 1 (~)'])
    })

    it('rejects anything else, keeping openFirst', () => {
      const { core, effects } = startCore(undefined, '{ "commandPalette": { "sessionSearchOrder": "closedFirst" } }')

      expect(core.settings().commandPalette.sessionSearchOrder).toBe('openFirst')
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['commandPalette.sessionSearchOrder'] }])
    })
  })

  it('narrows to the Tabs of Open Sessions with `tt `, by their titles, Session by Session in cycle order', () => {
    const { core } = startWithPaletteSessions()
    const [web, api] = core.state().sessions

    expect(searchPalette(core, 'tt ')).toEqual([
      paletteRow({ label: 'api', detail: 'api', kind: 'Tab' }),
      paletteRow({ label: 'web', detail: 'web', kind: 'Tab' }),
      paletteRow({ label: 'vim', detail: 'web', kind: 'Tab' }),
      paletteRow({ label: 'me', detail: 'Session 1 (~)', kind: 'Current Tab', current: true }),
    ])
    for (const [row, tab] of [[0, api.tabs[0]], [1, web.tabs[0]], [2, web.tabs[1]]] as const) {
      choosePaletteResult(core, searchPalette(core, 'tt ')[row])
      expect(focusedTabId(core)).toBe(tab.id)
    }
  })

  it('narrows to the Hidden Tabs of Open Sessions with `hh `, by their titles, Session by Session in cycle order', () => {
    const { core } = startWithHiddenPaletteTabs()

    expect(searchPalette(core, 'hh ')).toEqual([
      paletteRow({ label: 'api', detail: 'api', kind: 'Tab', hiddenTab: true }),
      paletteRow({ label: 'vim', detail: 'web', kind: 'Tab', hiddenTab: true }),
    ])
    expect(summarize(searchPalette(core, 'hh v'))).toEqual(['tab vim'])

    const vim = core.state().sessions[0].tabs[1]
    choosePaletteResult(core, searchPalette(core, 'hh vim')[0])
    expect(focusedTabId(core)).toBe(vim.id)
    expect(summarize(searchPalette(core, 'hh '))).toEqual(['tab api'])
  })

  it('narrows to the Panes of Open Sessions with `pp `, by running program or folder name, with their directories', () => {
    const { core } = startWithPaletteSessions()
    const [web, api] = core.state().sessions
    const pane = (label: string, workingDirectory: string, sessionLabel: string, current = false) =>
      paletteRow({ label, detail: `${workingDirectory} · ${sessionLabel}`, kind: current ? 'Current Pane' : 'Pane', current })

    expect(searchPalette(core, 'pp ')).toEqual([
      pane('api', '~/code/api', 'api'),
      pane('web', '~/code/web', 'web'),
      pane('src', '~/code/web/src', 'web'),
      pane('vim', '~/code/web/src', 'web'),
      pane('me', '~', 'Session 1 (~)', true),
    ])
    const panes = [api.tabs[0].panes[0], web.tabs[0].panes[0], web.tabs[1].panes[0], web.tabs[1].panes[1]]
    for (const [row, { id }] of panes.entries()) {
      choosePaletteResult(core, searchPalette(core, 'pp ')[row])
      expect(focusedTabOfCurrentSession(core)?.focusedPaneId).toBe(id)
    }
  })

  describe('disabling where the user already is', () => {
    // The results marked as the Current Session, Current Tab or Current Pane, in the order they're offered.
    function currentIn (rows: PaletteRow[]) {
      return summarize(rows.filter((row) => row.current))
    }

    it('marks the Current Session, Current Tab and Current Pane wherever they are listed, and nothing else', () => {
      const { core } = startWithPaletteSessions()
      core.settingsChanged(listingFlat)

      expect(currentIn(searchPalette(core, ''))).toEqual(['session Session 1 (~)', 'tab me', 'pane me'])
      expect(currentIn(searchPalette(core, 'ss '))).toEqual(['session Session 1 (~)'])
      expect(currentIn(searchPalette(core, 'tt '))).toEqual(['tab me'])
      expect(currentIn(searchPalette(core, 'pp '))).toEqual(['pane me'])
      expect(currentIn(searchPalette(core, 'ss me'))).toEqual([])
    })

    it('keeps a marked result where a search ranks it', () => {
      const { core, web } = startWithPaletteSessions()
      runAppAction(core, 'nextSession')
      runAppAction(core, 'nextSession')
      expect(core.state().currentSessionId).toBe(web)

      expect(summarize(searchPalette(core, 'tt w'))).toEqual(['tab web', 'tab vim'])
      expect(currentIn(searchPalette(core, 'tt w'))).toEqual(['tab vim'])

      runAppAction(core, 'previousTab')
      expect(summarize(searchPalette(core, 'tt w'))).toEqual(['tab web', 'tab vim'])
      expect(currentIn(searchPalette(core, 'tt w'))).toEqual(['tab web'])
    })

    it("leaves the Current Session's other Tabs and the Current Tab's other Panes unmarked, under every scope", () => {
      const { core, web } = startWithPaletteSessions()
      runAppAction(core, 'nextSession')
      runAppAction(core, 'nextSession')
      expect(core.state().currentSessionId).toBe(web)

      expect(currentIn(searchPalette(core, 'ss '))).toEqual(['session web'])
      expect(currentIn(searchPalette(core, 'tt '))).toEqual(['tab vim'])
      expect(currentIn(searchPalette(core, 'pp '))).toEqual(['pane vim'])

      core.settingsChanged('{ "commandPalette": { "paneSearchScope": "currentSession" } }')
      expect(summarize(searchPalette(core, 'pp '))).toEqual(['pane web', 'pane src', 'pane vim'])
      expect(currentIn(searchPalette(core, 'pp '))).toEqual(['pane vim'])

      core.settingsChanged('{ "commandPalette": { "tabSearchScope": "currentSession", "paneSearchScope": "currentTab" } }')
      expect(summarize(searchPalette(core, 'tt '))).toEqual(['tab web', 'tab vim'])
      expect(currentIn(searchPalette(core, 'tt '))).toEqual(['tab vim'])
      expect(summarize(searchPalette(core, 'pp '))).toEqual(['pane src', 'pane vim'])
      expect(currentIn(searchPalette(core, 'pp '))).toEqual(['pane vim'])
    })

    it('follows the Current Session, Current Tab and Current Pane as they change', () => {
      const { core } = startWithPaletteSessions()
      core.settingsChanged(listingFlat)
      const [webSession] = core.state().sessions

      runAppAction(core, 'nextSession')
      expect(currentIn(searchPalette(core, ''))).toEqual(['session api', 'tab api', 'pane api'])

      runAppAction(core, 'nextSession')
      focusPane(core, webSession.tabs[1].panes[0].id)
      expect(currentIn(searchPalette(core, ''))).toEqual(['session web', 'tab src', 'pane src'])

      runAppAction(core, 'previousTab')
      expect(currentIn(searchPalette(core, ''))).toEqual(['session web', 'tab web', 'pane web'])
    })
  })

  describe('the palette nesting setting', () => {
    it('hides the Tabs and Panes by default, offering only the Sessions and the app actions', () => {
      const { core } = startWithPaletteSessions()

      const kinds = new Set(searchPalette(core, '').map(typeOfRow))

      expect([...kinds]).toEqual(['session', 'action'])
    })

    it('set to nested, nests them, going back to hidden once the settings file is gone', () => {
      const { core } = startCore(undefined, '{ "commandPalette": { "nesting": "nested" } }')
      expect(core.settings().commandPalette.nesting).toBe('nested')

      core.settingsChanged(undefined)

      expect(core.settings().commandPalette.nesting).toBe('hidden')
    })

    it('set to flat, lists them flat, going back to hidden once the settings file is gone', () => {
      const { core, effects } = startCore(undefined, '{ "commandPalette": { "nesting": "flat" } }')
      expect(core.settings().commandPalette.nesting).toBe('flat')
      expect(effects).toEqual([])

      core.settingsChanged(undefined)

      expect(core.settings().commandPalette.nesting).toBe('hidden')
    })

    it('rejects anything else, keeping hidden, telling the user', () => {
      const { core, effects } = startCore(undefined, '{ "commandPalette": { "nesting": "tree" } }')

      expect(core.settings().commandPalette.nesting).toBe('hidden')
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['commandPalette.nesting'] }])
    })

    it("set to nested, offers each Session with an Open Session's Tabs and their Panes under it, then every app action", () => {
      const { core } = startWithPaletteSessions()
      const actions = summarize(searchPalette(core, ''))
        .filter((result) => result.startsWith('action '))
        .map((result) => `0 ${result}`)

      core.settingsChanged('{ "commandPalette": { "nesting": "nested" } }')

      expect(outline(searchPalette(core, ''))).toEqual([
        '0 session api',
        '0 session old',
        '0 session web',
        '1 tab web',
        '1 tab vim',
        '2 pane src',
        '2 pane vim',
        '0 session Session 1 (~)',
        ...actions,
      ])
    })

    it('set to hidden, offers every Session, then every app action, with no Tab or Pane', () => {
      const { core } = startWithPaletteSessions()
      const flat = searchPalette(core, '')
      const actions = summarize(flat)
        .filter((result) => result.startsWith('action '))
        .map((result) => `- ${result}`)

      core.settingsChanged('{ "commandPalette": { "nesting": "hidden" } }')

      const results = searchPalette(core, '')
      expect(results).toEqual(flat.filter((row) => typeOfRow(row) === 'session' || typeOfRow(row) === 'action'))
      expect(outline(results)).toEqual([
        '- session api',
        '- session old',
        '- session web',
        '- session Session 1 (~)',
        ...actions,
      ])
    })

    it('set to hidden, keeps searches and the `ss `, `tt ` and `pp ` prefixes as flat lists them, scopes included', () => {
      const { core } = startWithPaletteSessions()
      const queries = ['w', 'ss ', 'tt ', 'pp ', 'pp src']
      const scoped = '"tabSearchScope": "currentSession", "paneSearchScope": "currentTab"'
      core.settingsChanged(`{ "commandPalette": { ${scoped} } }`)
      const flat = queries.map((query) => searchPalette(core, query))
      const empty = searchPalette(core, '')

      core.settingsChanged(`{ "commandPalette": { "nesting": "hidden", ${scoped} } }`)

      expect(queries.map((query) => searchPalette(core, query))).toEqual(flat)
      core.settingsChanged(`{ "commandPalette": { ${scoped} } }`)
      expect(searchPalette(core, '')).toEqual(empty)
    })

    it('set to nested, follows a Tab with two Panes by its Panes, and a Tab with one Pane by none', () => {
      const { core } = startCore(undefined, '{ "commandPalette": { "nesting": "nested" } }')
      const sessionId = core.state().sessions[0].id
      renameSession(core, sessionId, 'a')
      runAppAction(core, 'splitPaneVertically')
      runAppAction(core, 'newTab')
      const [t1, t2] = core.state().sessions[0].tabs

      const results = searchPalette(core, '').slice(0, 6)

      expect(outline(results)).toEqual(['0 session a', '1 tab me', '2 pane me', '2 pane me', '1 tab me', '0 action New Session'])
      expect(results.map((row) => row.parent)).toEqual([true, false, false, false, false, false])
      const chosen = [1, 2, 3, 4].map((row) => {
        choosePaletteResult(core, searchPalette(core, '')[row])
        return [focusedTabId(core), focusedTabOfCurrentSession(core)!.focusedPaneId]
      })
      expect(chosen).toEqual([
        [t1.id, t1.panes[1].id],
        [t1.id, t1.panes[0].id],
        [t1.id, t1.panes[1].id],
        [t2.id, t2.panes[0].id],
      ])
    })

    it("set to nested, leaves out a Session's only Tab, its Panes in its place under the Session", () => {
      const { core, left, topRight, bottomRight } = startWithThreePanes()

      core.settingsChanged('{ "commandPalette": { "nesting": "nested" } }')

      const results = searchPalette(core, '')
      expect(outline(results.slice(0, 4))).toEqual([
        '0 session Session 1 (~)',
        '1 pane me',
        '1 pane me',
        '1 pane me',
      ])
      expect(typeOfRow(results[4])).toBe('action')
      const chosen = [1, 2, 3].map((row) => {
        choosePaletteResult(core, searchPalette(core, '')[row])
        return focusedTabOfCurrentSession(core)!.focusedPaneId
      })
      expect(chosen).toEqual([left, topRight, bottomRight])
    })

    it('set to nested, keeps searches and the `ss `, `tt ` and `pp ` prefixes flat', () => {
      const { core } = startWithPaletteSessions()
      const queries = ['w', 'ss ', 'tt ', 'pp ', 'pp src']
      const flat = queries.map((query) => searchPalette(core, query))

      core.settingsChanged('{ "commandPalette": { "nesting": "nested" } }')

      expect(queries.map((query) => searchPalette(core, query))).toEqual(flat)
      expect(outline(searchPalette(core, 'tt '))).toEqual(['- tab api', '- tab web', '- tab vim', '- tab me'])
    })

    it('set to nested, marks the Current Tab and Current Pane among the nested results', () => {
      const { core } = startCore(undefined, '{ "commandPalette": { "nesting": "nested" } }')
      const web = core.state().sessions[0].id
      renameSession(core, web, 'web')
      runAppAction(core, 'newTab')
      runAppAction(core, 'splitPaneVertically')

      const rows = searchPalette(core, '')
      const current = rows.filter((row) => row.current)

      // The second Tab, and its second Pane.
      expect(outline(current)).toEqual(['0 session web', '1 tab me', '2 pane me'])
      expect(outline(rows.slice(0, 5))).toEqual(['0 session web', '1 tab me', '1 tab me', '2 pane me', '2 pane me'])
      expect(current.map((row) => rows.indexOf(row))).toEqual([0, 2, 4])
    })

    it('set to nested, choosing a nested Tab or Pane in another Session makes it current, as choosing it flat does', () => {
      const { core, effects, web } = startWithPaletteSessions()
      core.settingsChanged('{ "commandPalette": { "nesting": "nested" } }')
      const nested = (type: string, label: string) =>
        searchPalette(core, '').find((row) => typeOfRow(row) === type && row.label === label && row.level !== undefined)!

      choosePaletteResult(core, nested('tab', 'web'))
      const session = core.state().sessions[0]
      expect(core.state().currentSessionId).toBe(web)
      expect(session.focusedTabId).toBe(session.tabs[0].id)
      expect(effects).toEqual([{ type: 'showSession', sessionId: web }])

      choosePaletteResult(core, nested('pane', 'src'))
      expect(core.state().sessions[0].focusedTabId).toBe(session.tabs[1].id)
      expect(core.state().sessions[0].tabs[1].focusedPaneId).toBe(session.tabs[1].panes[0].id)
    })
  })

  describe('the palette kind markers setting', () => {
    it('is off by default, and on once set, going back to off once the settings file is gone', () => {
      const { core, effects } = startCore(undefined, '{ "commandPalette": { "kindMarkers": true } }')
      expect(core.settings().commandPalette.kindMarkers).toBe(true)
      expect(effects).toEqual([])

      core.settingsChanged(undefined)

      expect(core.settings().commandPalette.kindMarkers).toBe(false)
    })

    it('rejects anything but true or false, keeping off, telling the user', () => {
      const { core, effects } = startCore(undefined, '{ "commandPalette": { "kindMarkers": "yes" } }')

      expect(core.settings().commandPalette.kindMarkers).toBe(false)
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['commandPalette.kindMarkers'] }])
    })

    it('set on, marks each Session with Ⓢ, Tab with Ⓣ and Pane with Ⓟ, the Current ones too, and no app action', () => {
      const { core } = startWithPaletteSessions()

      core.settingsChanged('{ "commandPalette": { "nesting": "flat", "kindMarkers": true } }')

      const results = searchPalette(core, '')
      expect(outline(results.filter((row) => typeOfRow(row) !== 'action'), 'marker')).toEqual([
        'Ⓢ session api',
        'Ⓢ session old',
        'Ⓢ session web',
        'Ⓢ session Session 1 (~)',
        'Ⓣ tab api',
        'Ⓣ tab web',
        'Ⓣ tab vim',
        'Ⓣ tab me',
        'Ⓟ pane api',
        'Ⓟ pane web',
        'Ⓟ pane src',
        'Ⓟ pane vim',
        'Ⓟ pane me',
      ])
      expect(results.filter((row) => typeOfRow(row) === 'action').every((row) => row.marker === undefined)).toBe(true)
    })

    it('set on with the palette nesting setting hidden, marks nothing, searches and prefixes included', () => {
      const { core } = startWithPaletteSessions()
      const queries = ['', 'w', 'ss ', 'tt ', 'pp ', 'pp src']

      core.settingsChanged('{ "commandPalette": { "kindMarkers": true, "nesting": "hidden" } }')

      for (const query of queries) {
        expect(searchPalette(core, query).filter((row) => row.marker !== undefined)).toEqual([])
      }
    })

    it('set on with the palette nesting setting nested, marks the nested Tabs and Panes too', () => {
      const { core } = startWithPaletteSessions()

      core.settingsChanged('{ "commandPalette": { "kindMarkers": true, "nesting": "nested" } }')

      expect(outline(searchPalette(core, '').filter((row) => typeOfRow(row) !== 'action'), 'marker')).toEqual([
        'Ⓢ session api',
        'Ⓢ session old',
        'Ⓢ session web',
        'Ⓣ tab web',
        'Ⓣ tab vim',
        'Ⓟ pane src',
        'Ⓟ pane vim',
        'Ⓢ session Session 1 (~)',
      ])
    })

    it('set on with the palette nesting setting flat or nested, marks searches and the `ss `, `tt ` and `pp ` prefixes', () => {
      const { core } = startWithPaletteSessions()
      const expected: Record<string, string> = { session: 'Ⓢ', tab: 'Ⓣ', pane: 'Ⓟ', action: '-' }

      for (const nesting of ['flat', 'nested']) {
        core.settingsChanged(`{ "commandPalette": { "kindMarkers": true, "nesting": "${nesting}" } }`)

        const searched = searchPalette(core, 'w')
        expect(new Set(searched.map(typeOfRow))).toEqual(new Set(['session', 'tab', 'pane', 'action']))
        expect(outline(searched, 'marker')).toEqual(searched.map((row) => `${expected[typeOfRow(row)]} ${typeOfRow(row)} ${row.label}`))
        expect(outline(searchPalette(core, 'ss o'), 'marker')).toEqual(['Ⓢ session Session 1 (~)', 'Ⓢ session old'])
        expect(outline(searchPalette(core, 'tt vim'), 'marker')).toEqual(['Ⓣ tab vim'])
        expect(outline(searchPalette(core, 'pp vim'), 'marker')).toEqual(['Ⓟ pane vim'])
      }
    })
  })

  describe('the Tab search scope setting', () => {
    it('set to currentSession, narrows with `tt ` to the Tabs of the Current Session alone', () => {
      const { core } = startWithPaletteSessions()
      core.settingsChanged('{ "commandPalette": { "tabSearchScope": "currentSession" } }')

      expect(summarize(searchPalette(core, 'tt '))).toEqual(['tab me'])

      runAppAction(core, 'nextSession')
      runAppAction(core, 'nextSession')
      expect(summarize(searchPalette(core, 'tt '))).toEqual(['tab web', 'tab vim'])
      expect(summarize(searchPalette(core, 'tt v'))).toEqual(['tab vim'])
      expect(summarize(searchPalette(core, 'me'))).toContain('tab me')
    })

    it('set to currentSession, narrows with `hh ` to the Hidden Tabs of the Current Session alone', () => {
      const { core } = startWithHiddenPaletteTabs()
      core.settingsChanged('{ "commandPalette": { "tabSearchScope": "currentSession" } }')

      expect(summarize(searchPalette(core, 'hh '))).toEqual([])

      runAppAction(core, 'nextSession')
      runAppAction(core, 'nextSession')
      expect(summarize(searchPalette(core, 'hh '))).toEqual(['tab vim'])
    })

    it('rejects anything else, currentTab included, keeping all', () => {
      const { core, effects } = startCore(undefined, '{ "commandPalette": { "tabSearchScope": "currentTab" } }')

      expect(core.settings().commandPalette.tabSearchScope).toBe('all')
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['commandPalette.tabSearchScope'] }])
    })
  })

  describe('the Pane search scope setting', () => {
    it('set to currentSession, narrows with `pp ` to the Panes of the Current Session alone', () => {
      const { core } = startWithPaletteSessions()
      core.settingsChanged('{ "commandPalette": { "paneSearchScope": "currentSession" } }')

      expect(summarize(searchPalette(core, 'pp '))).toEqual(['pane me'])

      runAppAction(core, 'nextSession')
      runAppAction(core, 'nextSession')
      expect(summarize(searchPalette(core, 'pp '))).toEqual(['pane web', 'pane src', 'pane vim'])
      expect(summarize(searchPalette(core, 'pp vim'))).toEqual(['pane vim'])
      expect(summarize(searchPalette(core, 'me'))).toContain('pane me')
    })

    it('set to currentTab, narrows with `pp ` to the Panes of the Current Tab alone', () => {
      const { core } = startWithPaletteSessions()
      core.settingsChanged('{ "commandPalette": { "paneSearchScope": "currentTab" } }')
      runAppAction(core, 'nextSession')
      runAppAction(core, 'nextSession')

      expect(summarize(searchPalette(core, 'pp '))).toEqual(['pane src', 'pane vim'])
      expect(summarize(searchPalette(core, 'pp vim'))).toEqual(['pane vim'])

      runAppAction(core, 'focusTab1')
      expect(summarize(searchPalette(core, 'pp '))).toEqual(['pane web'])
      expect(summarize(searchPalette(core, 'me'))).toContain('pane me')
    })

    it('rejects anything else, keeping all', () => {
      const { core, effects } = startCore(undefined, '{ "commandPalette": { "paneSearchScope": "currentPane" } }')

      expect(core.settings().commandPalette.paneSearchScope).toBe('all')
      expect(effects).toEqual([{ type: 'settingsRejected', settings: ['commandPalette.paneSearchScope'] }])
    })
  })

  it('without a prefix, offers every Session, then every Tab and Pane of Open Sessions, then every app action', () => {
    const { core } = startWithPaletteSessions()
    core.settingsChanged(listingFlat)

    expect(summarize(searchPalette(core, ''))).toEqual([
      'session api',
      'session old',
      'session web',
      'session Session 1 (~)',
      'tab api',
      'tab web',
      'tab vim',
      'tab me',
      'pane api',
      'pane web',
      'pane src',
      'pane vim',
      'pane me',
      'action New Session',
      'action Rename Session',
      'action Set Session Root',
      'action Clear Session Root',
      'action Close Session',
      'action Delete Session',
      'action New Tab',
      'action Rename Tab',
      'action Clear Tab Title',
      'action Hide Tab',
      'action Split Pane Vertically',
      'action Split Pane Horizontally',
      'action Close Pane',
      'action Next Session',
      'action Previous Session',
      'action Next Tab',
      'action Previous Tab',
      'action Next Pane',
      'action Previous Pane',
      'action Focus Pane Left',
      'action Focus Pane Right',
      'action Focus Pane Above',
      'action Focus Pane Below',
      'action Toggle Activity Sidebar',
      'action Toggle Overview',
      'action Find in Pane',
      'action Clear Screen',
      'action New Workflow',
      'action Import Workflow',
      'action Change Theme',
      'action Import Theme',
      'action Change Menu Bar Icon',
      'action Change Activity Sound',
      'action Reset Command Palette Position',
      'action Open Settings',
      'action Open Settings (JSON)',
      'action Open Keyboard Shortcuts (JSON)',
      'action Show Build',
      'action Check for Updates',
      'action Quit Blind',
      'action Quit and End Shells',
    ])
  })

  it('choosing Open Settings has the Command Palette list the settings', () => {
    const { core, effects, windowMessages } = startCore()

    chooseAction(core, 'Open Settings')

    expect(toldWindows(windowMessages)).toEqual([])
    expect(paletteShowing(core, 'Setting')).toBe(true)
    expect(new Set(paletteRows(core).map(typeOfRow))).toEqual(new Set(['setting']))
    expect(paletteView(core)!.selected).toBe(0)
    expect(effects).toEqual([])
  })

  it('choosing Open Settings (JSON) opens the settings file', () => {
    const { core, effects } = startCore()

    chooseAction(core, 'Open Settings (JSON)')

    expect(effects).toEqual([{ type: 'openSettingsFile' }])
  })

  it('choosing Reset Command Palette Position puts the Command Palette back where it starts', () => {
    const { core, effects } = startCore()

    chooseAction(core, 'Reset Command Palette Position')

    expect(effects).toEqual([{ type: 'clearPalettePosition' }])
  })

  it("keeps the results whose labels hold the query's letters in order, ignoring case", () => {
    const { core } = startWithPaletteSessions()

    expect(summarize(searchPalette(core, 'SPLI'))).toEqual([
      'action Split Pane Vertically',
      'action Split Pane Horizontally',
      'action Reset Command Palette Position',
    ])
  })

  it("matches Tabs by their Session's label too, and Panes by their working directory and Session's label", () => {
    const { core } = startWithPaletteSessions()

    expect(summarize(searchPalette(core, 'tt web'))).toEqual(['tab web', 'tab vim'])
    expect(summarize(searchPalette(core, 'pp src'))).toEqual(['pane src', 'pane vim'])
    expect(summarize(searchPalette(core, 'pp session'))).toEqual(['pane me'])
  })

  it('ranks letters at word starts and letters in a run above scattered ones, keeping the offered order on ties', () => {
    const { core } = startWithPaletteSessions()

    expect(summarize(searchPalette(core, 'nt'))).toEqual([
      'action New Tab',
      'action Next Tab',
      'action Split Pane Horizontally',
      'action Rename Tab',
      'action Next Session',
      'action Next Pane',
      'action Change Theme',
      'action Set Session Root',
      'action Clear Session Root',
      'action Split Pane Vertically',
      'action Focus Pane Left',
      'action Focus Pane Right',
      'action Change Activity Sound',
      'action Reset Command Palette Position',
      'action Open Settings',
      'action Open Settings (JSON)',
      'action Open Keyboard Shortcuts (JSON)',
    ])
    expect(summarize(searchPalette(core, 'ab'))).toEqual([
      'action Focus Pane Above',
      'action New Tab',
      'action Rename Tab',
      'action Clear Tab Title',
      'action Hide Tab',
      'action Next Tab',
      'action Previous Tab',
      'action Focus Pane Below',
      'action Toggle Activity Sidebar',
      'action Change Menu Bar Icon',
    ])
  })

  it('choosing a Tab in another Session makes that Session the Current Session with the Tab focused', () => {
    const { core, effects, web } = startWithPaletteSessions()
    const tab = searchPalette(core, 'tt ').find((row) => typeOfRow(row) === 'tab' && row.label === 'web')!

    choosePaletteResult(core, tab)

    expect(core.state().currentSessionId).toBe(web)
    expect(core.state().sessions[0].focusedTabId).toBe(core.state().sessions[0].tabs[0].id)
    expect(effects).toEqual([{ type: 'showSession', sessionId: web }])
  })

  it('choosing a Pane in another Session makes that Session the Current Session with the Pane and its Tab focused', () => {
    const { core, effects, web } = startWithPaletteSessions()
    runAppAction(core, 'focusTab1', web)
    effects.length = 0
    const pane = searchPalette(core, 'pp ').find((row) => typeOfRow(row) === 'pane' && row.label === 'src')!

    choosePaletteResult(core, pane)

    const session = core.state().sessions[0]
    expect(core.state().currentSessionId).toBe(web)
    expect(session.focusedTabId).toBe(session.tabs[1].id)
    expect(session.tabs[1].focusedPaneId).toBe(session.tabs[1].panes[0].id)
    expect(effects).toEqual([{ type: 'showSession', sessionId: web }])
  })

  it('choosing a Closed Session reopens it as the Current Session', () => {
    const { core, shellHost, effects, old } = startWithPaletteSessions()
    const closed = searchPalette(core, 'ss old')[0]

    choosePaletteResult(core, closed)

    const session = core.state().sessions[2]
    expect(session.status).toBe('open')
    expect(core.state().currentSessionId).toBe(old)
    expect(shellHost.started.at(-1)).toEqual({ paneId: session.tabs[0].panes[0].id, workingDirectory: '/Users/me' })
    expect(effects).toEqual([{ type: 'showSession', sessionId: old }])
  })

  it('choosing a Closed Session that kept its Tabs brings them back with a Restore', () => {
    const before = startCore()
    const api = before.core.state().sessions[0].id
    renameSession(before.core, api, 'api')
    runAppAction(before.core, 'splitPaneVertically')
    runAppAction(before.core, 'newSession')
    const saved = before.core.state().sessions[0]
    const { core, shellHost } = relaunchWith(before.stateStore, (session) =>
      session.id === api ? { ...session, status: 'closed' } : session
    )

    choosePaletteResult(core, searchPalette(core, 'ss api')[0])

    expect(core.state().sessions[0]).toEqual({ ...saved, lastUsedAt: 1_000 })
    expect(core.state().currentSessionId).toBe(api)
    expect(shellHost.started.slice(1).map((started) => started.paneId)).toEqual(
      saved.tabs[0].panes.map((pane) => pane.id)
    )
  })

  it('choosing an Open Session makes it the Current Session', () => {
    const { core, effects, api } = startWithPaletteSessions()

    choosePaletteResult(core, searchPalette(core, 'ss api')[0])

    expect(core.state().currentSessionId).toBe(api)
    expect(effects).toEqual([{ type: 'showSession', sessionId: api }])
  })

  it('choosing an app action runs it on the Current Session', () => {
    const { core, effects, unnamed } = startWithPaletteSessions()
    core.settingsChanged(keepingWithoutNameOrRoot)
    const choose = (label: string) =>
      choosePaletteResult(core, searchPalette(core, '').find((result) => result.label === label)!)
    const current = () => core.state().sessions.find((session) => session.id === unnamed)!

    choose('New Tab')
    expect(current().tabs).toHaveLength(2)
    expect(current().focusedTabId).toBe(current().tabs[1].id)

    choose('Split Pane Horizontally')
    expect(current().tabs[1].layout).toMatchObject({ type: 'split', direction: 'horizontal' })

    choose('Previous Pane')
    expect(current().tabs[1].focusedPaneId).toBe(current().tabs[1].panes[0].id)

    choose('Focus Pane Below')
    expect(current().tabs[1].focusedPaneId).toBe(current().tabs[1].panes[1].id)

    choose('Close Pane')
    expect(current().tabs[1].panes).toHaveLength(1)

    choose('Previous Tab')
    expect(current().focusedTabId).toBe(current().tabs[0].id)

    choose('Next Session')
    expect(core.state().currentSessionId).not.toBe(unnamed)

    choose('New Session')
    expect(core.state().sessions).toHaveLength(5)

    choose('Quit Blind')
    expect(effects.at(-1)).toEqual({ type: 'saveForQuit' })
  })

  it('chooses on Enter from the rows for the newest text, with no wait for a search', () => {
    const { core, api } = startWithPaletteSessions()
    searchPalette(core, '')

    typeInPalette(core, 's')
    typeInPalette(core, 'ss api')
    enterInPalette(core)

    expect(core.state().currentSessionId).toBe(api)
    expect(paletteShows(core, api)).toBe(false)
  })

  it('moves the selection by the step the window sends, wrapping around, and chooses the row selected', () => {
    const { core, web } = startWithPaletteSessions()
    searchPalette(core, 'ss ')

    moveInPalette(core, -1)
    moveInPalette(core, -2)
    expect(paletteView(core)!.selected).toBe(1)
    enterInPalette(core)

    expect(core.state().currentSessionId).toBe(web)
  })

  it('keeps the entry while typing and moving, so the window leaves the text typed alone', () => {
    const { core } = startWithPaletteSessions()
    searchPalette(core, '')
    const { entry } = paletteView(core)!

    typeInPalette(core, 'ss')
    moveInPalette(core, 1)

    expect(paletteView(core)).toMatchObject({ entry, input: { text: 'ss' } })
  })

  it('leaves the palette open on Enter on where the user already is', () => {
    const { core, unnamed } = startWithPaletteSessions()
    searchPalette(core, 'ss Session 1')

    enterInPalette(core)

    expect(paletteShows(core, unnamed)).toBe(true)
    expect(core.state().currentSessionId).toBe(unnamed)
  })

  it('closes on Escape, and as its window closes it', () => {
    const { core } = startWithPaletteSessions()
    searchPalette(core, '')

    escapeInPalette(core)
    expect(paletteShows(core)).toBe(false)

    searchPalette(core, '')
    dismissPalette(core)
    expect(paletteShows(core)).toBe(false)
  })

  it('draws no rows anew while it shows, as the app changes under it, until something is typed', () => {
    const { core, shellHost, unnamed } = startWithPaletteSessions()
    const before = searchPalette(core, 'ss ')

    shellHost.changeWorkingDirectory(sessionView(core, unnamed).tabs[0].panes[0].paneId, '/tmp')

    expect(paletteRows(core)).toBe(before)
    typeInPalette(core, 'ss ')
    expect(summarize(paletteRows(core))).toContain('session Session 1 (/tmp)')
  })

  describe('one at a time', () => {
    it("opened over another Session's window, closes over the first", () => {
      const { core, web, unnamed } = startWithPaletteSessions()
      searchPalette(core, '')

      runAppAction(core, 'openCommandPalette', web)

      expect(paletteShows(core, unnamed)).toBe(false)
      expect(paletteShows(core, web)).toBe(true)
    })

    it("opened over another Session's window, ends the first one's Theme preview", () => {
      const { core, web } = startWithPaletteSessions()
      previewTheme(core, 'Gruvbox')
      expect(core.theme().name).toBe('Gruvbox')

      runAppAction(core, 'openCommandPalette', web)

      expect(core.theme().name).toBe('Default')
      expect(themesSent(core).map((theme) => theme.name)).toEqual(['Gruvbox', 'Default'])
    })

    it('closes on its opening App Action in its own window, whatever it shows', () => {
      const { core, unnamed } = startWithPaletteSessions()
      runAppAction(core, 'openSettings')
      expect(paletteShows(core, unnamed)).toBe(true)

      runAppAction(core, 'openCommandPalette', unnamed)

      expect(paletteShows(core, unnamed)).toBe(false)
    })

    it("ignores what another Session's window sends it", () => {
      const { core, web, unnamed, windowMessages } = startWithPaletteSessions()
      searchPalette(core, '')
      windowMessages.length = 0

      core.windowRequested(web, { type: 'paletteEscaped' })

      expect(paletteShows(core, unnamed)).toBe(true)
      expect(sentOfType(windowMessages, 'paletteView')).toEqual([])
    })
  })
})

describe("the menu bar icon's menu", () => {
  // Each Session as its label, Open and Closed apart.
  function menuLabels (core: ReturnType<typeof startCore>['core']) {
    const { open, closed } = core.menuBar()
    return { open: open.map((session) => session.label), closed: closed.map((session) => session.label) }
  }

  it('lists the Open Sessions and the Closed Sessions apart, each in cycle order, Unnamed Sessions by their labels', () => {
    const { core, shellHost } = startCore(undefined, keepingWithoutNameOrRoot)
    for (const name of ['web', undefined, 'api', 'zed']) {
      runAppAction(core, 'newSession')
      if (name) renameSession(core, core.state().sessions.at(-1)!.id, name)
    }
    const [first, , unnamed, , zed] = core.state().sessions
    shellHost.changeWorkingDirectory(first.tabs[0].panes[0].id, '/Users/me/code/api')
    chooseSession(core, first.id)
    runAppAction(core, 'closeSession')
    chooseSession(core, zed.id)
    runAppAction(core, 'closeSession')
    shellHost.changeWorkingDirectory(unnamed.tabs[0].panes[0].id, '/tmp')

    expect(menuLabels(core)).toEqual({ open: ['api', 'web', 'Session 2 (/tmp)'], closed: ['zed', 'Session 1 (~/code/api)'] })
  })

  it('shows the app with an Open Session chosen from it as the Current Session', () => {
    const { core, clock, effects } = startCore()
    const first = core.state().sessions[0].id
    runAppAction(core, 'newSession')
    core.hotkeyPressed()
    clock.advance(500)
    effects.length = 0

    core.menuBarSessionChosen(first)

    expect(core.state().currentSessionId).toBe(first)
    expect(core.state().sessions[0].lastUsedAt).toBe(1_500)
    expect(effects).toEqual([{ type: 'showApp', sessionId: first }])
  })

  it('reopens a Closed Session chosen from it and shows it, with no Open Sessions left', () => {
    const { core, shellHost, effects } = startCore(undefined, keepingWithoutNameOrRoot)
    const session = core.state().sessions[0]
    runAppAction(core, 'closeSession')
    effects.length = 0

    core.menuBarSessionChosen(session.id)

    expect(core.state().sessions[0].status).toBe('open')
    expect(core.state().currentSessionId).toBe(session.id)
    expect(shellHost.started).toHaveLength(1)
    expect(effects).toEqual([{ type: 'showApp', sessionId: session.id }])
  })

  it('swaps in a Session chosen from it while the app is shown', () => {
    const { core, effects } = startCore()
    const first = core.state().sessions[0].id
    runAppAction(core, 'newSession')
    effects.length = 0

    core.menuBarSessionChosen(first)

    expect(core.state().currentSessionId).toBe(first)
    expect(effects).toEqual([{ type: 'showSession', sessionId: first }])
  })

  it('opens a new Session from it and shows the app with it', () => {
    const { core, effects } = startCore()
    core.hotkeyPressed()
    effects.length = 0

    core.menuBarActionChosen('newSession')

    const session = core.state().sessions[1]
    expect(session.status).toBe('open')
    expect(core.state().currentSessionId).toBe(session.id)
    expect(effects).toEqual([{ type: 'showApp', sessionId: session.id }])
  })

  it('offers New Session, Open Settings (JSON), Open Keyboard Shortcuts (JSON), Check for Updates, Quit Blind and Quit and End Shells after the Sessions, under their Command Palette labels', () => {
    const { core } = startCore()

    expect(core.menuBar().actions.map((action) => action.label)).toEqual([
      'New Session',
      'Open Settings (JSON)',
      'Open Keyboard Shortcuts (JSON)',
      'Check for Updates',
      'Quit Blind',
      'Quit and End Shells',
    ])
  })

  it('opens the settings file and the keyboard shortcuts file, and quits', () => {
    const { core, effects } = startCore(undefined, keepingWithoutNameOrRoot)

    core.menuBarActionChosen('openSettingsJson')
    core.menuBarActionChosen('openKeyboardShortcutsJson')
    core.menuBarActionChosen('quit')

    expect(effects).toEqual([
      { type: 'openSettingsFile' },
      { type: 'openKeyboardShortcutsFile' },
      { type: 'saveForQuit' },
    ])
  })
})

describe('the menu bar icon', () => {
  it('is monochrome by default, and the one the menuBarIcon setting names, edited by hand', () => {
    const { core, effects } = startCore()
    expect(core.menuBarIcon()).toBe('monochrome')

    core.settingsChanged('{ "menuBarIcon": "colour" }')
    core.settingsChanged('{ "menuBarIcon": "colour", "session": { "cycleOrder": "created" } }')

    expect(core.menuBarIcon()).toBe('colour')
    expect(effects).toEqual([{ type: 'applyMenuBarIcon', icon: 'colour' }])
  })

  it('falls back to monochrome for a menuBarIcon setting naming no icon, telling the user', () => {
    const { core, effects } = startCore(undefined, '{ "menuBarIcon": "colour" }')
    effects.length = 0

    core.settingsChanged('{ "menuBarIcon": "rainbow" }')

    expect(core.menuBarIcon()).toBe('monochrome')
    expect(effects).toEqual([
      { type: 'settingsRejected', settings: ['menuBarIcon'] },
      { type: 'applyMenuBarIcon', icon: 'monochrome' },
    ])
  })

  it("choosing Change Menu Bar Icon asks for an icon over the Current Session's window, starting at the icon in effect", () => {
    const { core, effects, windowMessages } = startCore(undefined, '{ "menuBarIcon": "colour" }')
    const sessionId = core.state().sessions[0].id
    effects.length = 0

    chooseAction(core, 'Change Menu Bar Icon')

    expect(toldWindows(windowMessages)).toEqual([])
    const view = paletteView(core, sessionId)!
    expect(view.input?.placeholder).toBe('Menu bar icon')
    expect(view.rows[view.selected]).toMatchObject({ label: 'Colour', inEffect: true })
    expect(effects).toEqual([])
  })

  it('lists the icons, previewing each one browsed and restoring the one from before when the Command Palette is dismissed', () => {
    const { core, effects } = startCore(undefined, '{ "menuBarIcon": "colour" }')
    effects.length = 0

    expect(summarize(searchMenuBarIcons(core, ''))).toEqual(['menuBarIcon Monochrome', 'menuBarIcon Colour'])
    expect(summarize(searchMenuBarIcons(core, 'col'))).toEqual(['menuBarIcon Colour'])
    previewMenuBarIcon(core, 'monochrome')
    expect(core.menuBarIcon()).toBe('monochrome')
    dismissPalette(core)

    expect(core.menuBarIcon()).toBe('colour')
    expect(core.settings().menuBarIcon).toBe('colour')
    expect(effects).toEqual([
      { type: 'applyMenuBarIcon', icon: 'monochrome' },
      { type: 'applyMenuBarIcon', icon: 'colour' },
    ])
  })

  it('marks the icon the menuBarIcon setting puts in effect, not the one previewed', () => {
    const { core } = startCore(undefined, '{ "menuBarIcon": "colour" }')

    previewMenuBarIcon(core, 'monochrome')

    expect(inEffect(searchMenuBarIcons(core, ''))).toEqual(['menuBarIcon Colour'])
  })

  it("choosing an icon keeps it, setting it in the settings file with the file's comments and other settings kept", () => {
    const { core, effects } = startCore(undefined, '{\n  // Mine.\n  "session": { "cycleOrder": "created" }\n}\n')
    effects.length = 0

    previewMenuBarIcon(core, 'colour')
    choosePaletteResult(core, searchMenuBarIcons(core, 'col')[0])
    const written = '{\n  // Mine.\n  "session": { "cycleOrder": "created" },\n  "menuBarIcon": "colour"\n}\n'
    core.settingsChanged(written)
    dismissPalette(core)

    expect(core.menuBarIcon()).toBe('colour')
    expect(core.settings().menuBarIcon).toBe('colour')
    expect(effects).toEqual([
      { type: 'applyMenuBarIcon', icon: 'colour' },
      { type: 'writeSettings', text: written },
    ])
  })

  it("choosing an icon while the settings file can't be read applies it without writing the file, telling the user", () => {
    const { core, effects } = startCore()
    core.settingsUnreadable()
    effects.length = 0

    choosePaletteResult(core, searchMenuBarIcons(core, 'col')[0])

    expect(core.menuBarIcon()).toBe('colour')
    expect(effects).toEqual([{ type: 'applyMenuBarIcon', icon: 'colour' }, { type: 'settingsUnreadable' }])
  })
})

describe('the Build', () => {
  it("choosing Show Build asks for the Build to be listed over the Current Session's window", () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    chooseAction(core, 'Show Build')

    expect(toldWindows(windowMessages)).toEqual([])
    expect(paletteView(core, sessionId)).toMatchObject({ shown: true, selected: 0, input: { placeholder: 'Build' } })
    expect(effects).toEqual([])
  })

  it("lists the version and the commit's short SHA, and nothing of Blind Spot's when it runs the same commit", () => {
    const { core } = startCore()

    expect(summarize(searchBuild(core, ''))).toEqual(['build Version: 1.0.0', 'build Commit: 45e9d74'])
  })

  it('marks the commit of a dev run', () => {
    const { core } = startCore(undefined, undefined, false, undefined, { ...appBuild, dev: true })

    expect(summarize(searchBuild(core, ''))).toEqual(['build Version: 1.0.0', 'build Commit: 45e9d74 (dev)'])
  })

  it("adds Blind Spot's version and commit when it runs another commit", () => {
    const blindSpotBuild = { version: '1.0.0', commit: 'b6c7143a9e8f7d6c5b4a3f2e1d0c9b8a7f6e5d4c' }
    const { core } = startCore(undefined, undefined, false, { blindSpotBuild })

    expect(summarize(searchBuild(core, ''))).toEqual([
      'build Version: 1.0.0',
      'build Commit: 45e9d74',
      'build Blind Spot Version: 1.0.0',
      'build Blind Spot Commit: b6c7143',
    ])
  })

  it('lists nothing of Blind Spot\'s when it reports no Build, as there would be nothing to copy', () => {
    const { core } = startCore(undefined, undefined, false, { blindSpotBuild: undefined })

    expect(summarize(searchBuild(core, ''))).toEqual(['build Version: 1.0.0', 'build Commit: 45e9d74'])
  })

  it.each([
    ['the version', 'Version', '1.0.0'],
    ["the commit's full SHA", 'Commit', '45e9d74b1c0a8f3e2d6b9a7c5e4f3d2c1b0a9e8f'],
    ["Blind Spot's version", 'Blind Spot Version', '0.1.0'],
    ["Blind Spot's full SHA", 'Blind Spot Commit', 'b6c7143a9e8f7d6c5b4a3f2e1d0c9b8a7f6e5d4c'],
  ])("choosing a row copies %s over the Current Session's window", (_, row, copied) => {
    const blindSpotBuild = { version: '0.1.0', commit: 'b6c7143a9e8f7d6c5b4a3f2e1d0c9b8a7f6e5d4c' }
    const { core, effects, windowMessages } = startCore(undefined, undefined, false, { blindSpotBuild })
    const sessionId = core.state().sessions[0].id

    choosePaletteResult(core, searchBuild(core, '').find((result) => result.label.startsWith(`${row}:`))!)

    expect(effects).toEqual([{ type: 'copyToClipboard', text: copied }])
    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'showCopyBanner' } }])
  })
})

describe('Activity', () => {
  it("is raised on a Pane that isn't the Current Pane by a notification, showing on its Tab", () => {
    const { core, tabId, left } = startWithThreePanes()

    expect(tabView(core, tabId).activity).toBe(false)
    reportNotification(core, left)

    expect(tabView(core, tabId).activity).toBe(true)
  })

  it('is never raised on the Current Pane, even while the app is hidden', () => {
    const { core, tabId, bottomRight } = startWithThreePanes()

    reportNotification(core, bottomRight)
    core.hotkeyPressed()
    reportNotification(core, bottomRight)

    expect(tabView(core, tabId).activity).toBe(false)
  })

  it('clears when its Pane becomes the Current Pane, and is raised again by a later notification', () => {
    const { core, tabId, left, bottomRight } = startWithThreePanes()
    reportNotification(core, left)

    focusPane(core, left)
    focusPane(core, bottomRight)
    expect(tabView(core, tabId).activity).toBe(false)

    reportNotification(core, left)
    expect(tabView(core, tabId).activity).toBe(true)
  })

  it('tells the state listeners when it is raised, so the windows show it', () => {
    const { core, left } = startWithThreePanes()
    let changes = 0
    core.onStateChange(() => (changes += 1))

    reportNotification(core, left)

    expect(changes).toBe(1)
  })

  it('goes with its Pane when the Pane closes', () => {
    const { core, shellHost, tabId, left } = startWithThreePanes()
    reportNotification(core, left)

    shellHost.exit(left)

    expect(tabView(core, tabId).activity).toBe(false)
  })

  it('stays when its Session closes, whose Shells keep running, so the Session reopens with it', () => {
    // Not startWithClosedSession(): the Activity has to be raised before the Session closes.
    const { core, sessionId, tabId, left } = startWithThreePanes()
    core.settingsChanged(keepingWithoutNameOrRoot)
    runAppAction(core, 'newSession')
    reportNotification(core, left)

    chooseSession(core, sessionId)
    runAppAction(core, 'closeSession')
    expect(activitySidebar(core)).toContainEqual(expect.objectContaining({ paneId: left }))

    reopenSession(core, sessionId)
    expect(tabView(core, tabId).activity).toBe(true)
  })

  it('is raised on a Pane of a Closed Session, whose Shell keeps running', () => {
    const { core, left } = startWithClosedSession()

    reportProgramStatus(core, left, { id: '', state: 'done' })

    expect(activitySidebar(core)).toContainEqual(expect.objectContaining({ paneId: left }))
  })

  it("on a Closed Session's Pane shows in neither the Session label row's chips nor the Command Palette", () => {
    const { core, current, left } = startWithClosedSession()

    reportNotification(core, left)

    expect(activitySidebar(core)).toContainEqual(expect.objectContaining({ paneId: left }))
    expect(sessionView(core, current).activityChips).toEqual([])
    expect(searchPalette(core, '').some((result) => 'activity' in result && result.activity)).toBe(false)
  })

  it("isn't raised on a Pane that's gone, or whose Shell has stopped, though the Shell can still report on its way out", () => {
    const { core, shellHost, sessionId, left } = startWithClosedSession()
    shellHost.exit(left)
    expect(core.state().sessions.find((session) => session.id === sessionId)!.status).toBe('closed')
    expect(paneIdsIn(core, sessionId)).toContain(left)

    let changes = 0
    core.onStateChange(() => (changes += 1))

    reportNotification(core, left)
    reportProgramStatus(core, 'missing', { id: '', state: 'done' })

    expect(changes).toBe(0)
    expect(activitySidebar(core)).toEqual([])
  })

  it("isn't brought back by Restore", () => {
    const { core, stateStore, tabId, left } = startWithThreePanes()
    reportNotification(core, left)

    const relaunched = startCore(stateStore).core

    expect(tabView(relaunched, tabId).activity).toBe(false)
  })

  describe("the Session label row's chips", () => {
    // Open Sessions `web`, `Session 2`, `api`, `Session 4` and `Session 5`, the last one current, each holding one Pane.
    function startWithFiveSessions () {
      const started = startCore()
      for (let count = 1; count < 5; count += 1) runAppAction(started.core, 'newSession')
      const sessions = started.core.state().sessions
      for (const [session, name] of [[sessions[0], 'web'], [sessions[2], 'api']] as const) {
        chooseSession(started.core, session.id)
        renameSession(started.core, session.id, name)
      }
      chooseSession(started.core, sessions[4].id)
      const [web, second, api, fourth] = sessions.map((session) => session.tabs[0].panes[0].id)
      return { ...started, web, second, api, fourth, current: sessions[4].id }
    }

    it('name the other Sessions with Activity in cycle order, by their Tab bar labels', () => {
      const { core, web, second, api, current } = startWithFiveSessions()
      reportNotification(core, second)
      reportNotification(core, api)
      reportNotification(core, web)

      expect(sessionView(core, current).activityChips).toEqual(['api', 'web', 'Session 2'])
    })

    it("leave out the Session's own Activity", () => {
      const { core, sessionId, left } = startWithThreePanes()
      reportNotification(core, left)

      expect(sessionView(core, sessionId).activityChips).toEqual([])
    })

    it('become a single `3+` past three Sessions', () => {
      const { core, web, second, api, fourth, current } = startWithFiveSessions()
      for (const paneId of [web, second, api, fourth]) reportNotification(core, paneId)

      expect(sessionView(core, current).activityChips).toEqual(['3+'])
    })
  })

  describe("the Session label's dot", () => {
    it('shows while a Pane of the Current Tab other than the Current Pane has Activity', () => {
      const { core, sessionId, left } = startWithThreePanes()
      expect(sessionView(core, sessionId).sessionActivity).toBe(false)

      reportNotification(core, left)

      expect(sessionView(core, sessionId).sessionActivity).toBe(true)
    })

    it('shows while a Pane of another shown Tab has Activity, alongside that Tab', () => {
      const { core } = startCore()
      const sessionId = core.state().sessions[0].id
      runAppAction(core, 'newTab')
      const first = core.state().sessions[0].tabs[0]

      reportNotification(core, first.panes[0].id)

      expect(sessionView(core, sessionId).sessionActivity).toBe(true)
      expect(tabView(core, first.id).activity).toBe(true)
    })

    it('shows while only a Hidden Tab has Activity, alongside the Hidden Tabs count', () => {
      const { core } = startCore()
      const sessionId = core.state().sessions[0].id
      runAppAction(core, 'newTab')
      runAppAction(core, 'focusTab1')
      runAppAction(core, 'hideTab')
      const hidden = core.state().sessions[0].tabs.find((tab) => tab.hidden)!

      reportNotification(core, hidden.panes[0].id)

      expect(sessionView(core, sessionId).sessionActivity).toBe(true)
      expect(sessionView(core, sessionId).hiddenTabsWithActivity).toBe(1)
    })

    it("shows the Session's own Activity only, and goes once its last Pane with Activity loses it", () => {
      const { core, sessionId, left } = startWithThreePanes()
      runAppAction(core, 'newSession')
      const other = core.state().currentSessionId!

      reportNotification(core, left)
      expect(sessionView(core, other).sessionActivity).toBe(false)
      expect(sessionView(core, sessionId).sessionActivity).toBe(true)

      chooseActivitySidebarPane(core, left)
      expect(sessionView(core, sessionId).sessionActivity).toBe(false)
    })

    it('never shows for a Closed Session, whose Activity shows only in the Activity Sidebar', () => {
      const { core, windowMessages, current, left } = startWithClosedSession()
      windowMessages.length = 0

      reportNotification(core, left)

      expect(sentOfType(windowMessages, 'sessionView').map((sent) => sent.sessionId)).toEqual([current])
      expect(sessionView(core, current).activityChips).toEqual([])
      expect(activitySidebar(core)).toContainEqual(expect.objectContaining({ paneId: left }))
    })
  })

  describe('the Activity Sidebar', () => {
    // Open Sessions `blind`, with Tabs `editor` (Panes `vim` and `zsh`) and `tests` (Pane `vitest`), and `infra`, with
    // Tabs `terraform` (Panes `plan` and `apply`) and `logs` (Pane `tail`), each Pane titled by its running program. The
    // Current Session is a third one, so none of their Panes is the Current Pane.
    function startWithTwoBusySessions () {
      const started = startCore()
      const { core, shellHost } = started
      const paneIds: Record<string, string> = {}
      // Names the Current Session and gives it the Tabs, its first Tab being the one it opened with.
      function fill (name: string, tabs: [title: string, programs: string[]][]) {
        const sessionId = core.state().currentSessionId!
        renameSession(core, sessionId, name)
        tabs.forEach(([title, programs], position) => {
          if (position > 0) runAppAction(core, 'newTab')
          const tab = core.state().sessions.find((session) => session.id === sessionId)!.tabs[position]
          for (let count = 1; count < programs.length; count += 1) runAppAction(core, 'splitPaneVertically')
          const panes = core.state().sessions.flatMap((session) => session.tabs).find(({ id }) => id === tab.id)!.panes
          panes.forEach((pane, index) => {
            shellHost.changeRunningProgram(pane.id, programs[index])
            paneIds[programs[index]] = pane.id
          })
          renameTab(core, tab.id, title)
        })
        return sessionId
      }
      const blind = fill('blind', [['editor', ['vim', 'zsh']], ['tests', ['vitest']]])
      runAppAction(core, 'newSession')
      const infra = fill('infra', [['terraform', ['plan', 'apply']], ['logs', ['tail']]])
      runAppAction(core, 'newSession')
      const programOf = (paneId: string) => Object.keys(paneIds).find((program) => paneIds[program] === paneId)
      // Each row indented by its level, a row standing for a Pane followed by the Pane's program, and a group's heading in
      // brackets.
      const sidebar = () =>
        activitySidebar(core).map((row) => {
          if (row.group) return `[${row.label}]`
          const indent = '  '.repeat(row.level)
          return row.paneId === undefined ? `${indent}${row.label}` : `${indent}${row.label} → ${programOf(row.paneId)}`
        })
      const raise = (...programs: string[]) => programs.forEach((program) => reportNotification(core, paneIds[program]))
      return { ...started, blind, infra, paneIds, sidebar, raise }
    }

    it('lists nothing while no Pane has Activity', () => {
      const { sidebar } = startWithTwoBusySessions()

      expect(sidebar()).toEqual([])
    })

    it("lists a Closed Session's Panes with Activity under a Closed Sessions heading, after the Open Sessions", () => {
      const { core, sidebar, raise, infra } = startWithTwoBusySessions()
      core.keyboardShortcutsChanged(closeSessionBound)
      core.keyPressed(infra, closeSessionKey)

      raise('plan', 'vitest')

      expect(sidebar()).toEqual(['[Open Sessions]', 'blind', '  tests → vitest', '[Closed Sessions]', 'infra', '  terraform → plan'])
    })

    it('leaves out the Open Sessions heading while no Open Session has a Pane with Activity', () => {
      const { core, sidebar, raise, infra } = startWithTwoBusySessions()
      core.keyboardShortcutsChanged(closeSessionBound)
      core.keyPressed(infra, closeSessionKey)

      raise('plan')

      expect(sidebar()).toEqual(['[Closed Sessions]', 'infra', '  terraform → plan'])
    })

    it("choosing a Closed Session's Pane reopens the Session with the Pane as the Current Pane, clearing its Activity", () => {
      const { core, sidebar, raise, infra, paneIds } = startWithTwoBusySessions()
      core.keyboardShortcutsChanged(closeSessionBound)
      core.keyPressed(infra, closeSessionKey)
      raise('plan')

      chooseActivitySidebarPane(core, paneIds.plan)

      const session = core.state().sessions.find(({ id }) => id === infra)!
      expect(session.status).toBe('open')
      expect(core.state().currentSessionId).toBe(infra)
      expect(session.tabs[0].focusedPaneId).toBe(paneIds.plan)
      expect(sidebar()).toEqual([])
    })

    it("lists a Session's one Pane with Activity as one row under the Session, labelled with its Tab's title", () => {
      const { sidebar, raise } = startWithTwoBusySessions()

      raise('zsh')

      expect(sidebar()).toEqual(['[Open Sessions]', 'blind', '  editor → zsh'])
    })

    it("lists a Tab's two Panes with Activity under the Session by their titles, when no other Tab has any", () => {
      const { sidebar, raise } = startWithTwoBusySessions()

      raise('vim', 'zsh')

      expect(sidebar()).toEqual(['[Open Sessions]', 'blind', '  zsh → zsh', '  vim → vim'])
    })

    it("lists two Tabs with Activity under the Session, each standing for its one Pane under the Tab's title", () => {
      const { sidebar, raise } = startWithTwoBusySessions()

      raise('zsh', 'vitest')

      expect(sidebar()).toEqual(['[Open Sessions]', 'blind', '  tests → vitest', '  editor → zsh'])
    })

    it("labels an Unnamed Session as the Command Palette does, with its focused Pane's working directory", () => {
      const { core, left } = startWithThreePanes()

      reportNotification(core, left)

      expect(activitySidebar(core)).toEqual([
        { label: 'Open Sessions', level: 0, group: true },
        { label: 'Session 1 (~)', level: 0 },
        { label: 'me', level: 1, paneId: left },
      ])
    })

    it("marks every row of a Hidden Tab: the Tab's own row, its heading, and its Panes' rows with or without a heading", () => {
      const { core, blind, infra, raise, sidebar } = startWithTwoBusySessions()
      runAppAction(core, 'hideTab', blind)
      runAppAction(core, 'focusTab1', infra)
      runAppAction(core, 'hideTab', infra)
      const marked = () => {
        const hidden = activitySidebar(core).map((row) => row.hiddenTab === true)
        return sidebar().map((row, index) => (hidden[index] ? `${row} (hidden)` : row))
      }

      raise('vitest', 'plan', 'apply', 'tail')
      expect(marked()).toEqual([
        '[Open Sessions]',
        'infra',
        '  logs → tail',
        '  terraform (hidden)',
        '    apply → apply (hidden)',
        '    plan → plan (hidden)',
        'blind',
        '  tests → vitest (hidden)',
      ])

      chooseActivitySidebarPane(core, core.state().sessions[1].tabs[1].panes[0].id)
      expect(marked()).toEqual([
        '[Open Sessions]',
        'infra',
        '  apply → apply (hidden)',
        '  plan → plan (hidden)',
        'blind',
        '  tests → vitest (hidden)',
      ])
    })

    it("is toggled over the Session's window by Cmd+B, and by the Command Palette's Toggle Activity Sidebar", () => {
      const { core, effects, windowMessages } = startCore()
      const sessionId = core.state().sessions[0].id

      expect(core.keyPressed(sessionId, press('b', 'KeyB', 'meta'))).toBe(true)
      chooseAction(core, 'Toggle Activity Sidebar')

      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'toggleActivitySidebar' } },
        { sessionId, message: { type: 'toggleActivitySidebar' } },
      ])
      expect(effects).toEqual([])
    })

    it('slides over the right by default, or the side activitySidebar.side names, falling back to the right for any other', () => {
      const { core, effects } = startCore()
      expect(core.settings().activitySidebar.side).toBe('right')

      core.settingsChanged('{ "activitySidebar": { "side": "left" } }')
      expect(core.settings().activitySidebar.side).toBe('left')

      core.settingsChanged('{ "activitySidebar": { "side": "top" } }')
      expect(core.settings().activitySidebar.side).toBe('right')
      expect(effectsOfType(effects, 'settingsRejected')).toEqual([
        { type: 'settingsRejected', settings: ['activitySidebar.side'] },
      ])
    })

    it('is toggled by Cmd+B whatever the keyboard shortcuts file gives toggleActivitySidebar, which it rejects by name', () => {
      for (const shortcut of ['"Cmd+Shift+A"', 'null']) {
        const { core, effects, windowMessages } = startWithKeyboardShortcuts(`{ "toggleActivitySidebar": ${shortcut} }`)
        const sessionId = core.state().sessions[0].id

        expect(core.keyPressed(sessionId, press('A', 'KeyA', 'meta', 'shift'))).toBe(false)
        expect(core.keyPressed(sessionId, press('b', 'KeyB', 'meta'))).toBe(true)

        expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'toggleActivitySidebar' } }])
        expect(effects).toEqual([{ type: 'keyboardShortcutsRejected', actions: ['toggleActivitySidebar'] }])
      }
    })

    it('keeps Cmd+B from any other action, which the keyboard shortcuts file rejects and leaves at its default', () => {
      const { core, effects, windowMessages } = startWithKeyboardShortcuts('{ "newTab": "Cmd+B" }')
      const sessionId = core.state().sessions[0].id

      expect(core.keyPressed(sessionId, press('b', 'KeyB', 'meta'))).toBe(true)
      expect(core.keyPressed(sessionId, press('t', 'KeyT', 'meta'))).toBe(true)

      expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'toggleActivitySidebar' } }])
      expect(core.state().sessions[0].tabs).toHaveLength(2)
      expect(effects).toEqual([{ type: 'keyboardShortcutsRejected', actions: ['newTab'] }])
    })

    it('leaves other shortcuts on B, such as Cmd+Shift+B, to bind', () => {
      const { core, effects, windowMessages } = startWithKeyboardShortcuts('{ "newTab": "Cmd+Shift+B" }')
      const sessionId = core.state().sessions[0].id

      expect(core.keyPressed(sessionId, press('B', 'KeyB', 'meta', 'shift'))).toBe(true)

      expect(core.state().sessions[0].tabs).toHaveLength(2)
      expect(toldWindows(windowMessages)).toEqual([])
      expect(effects).toEqual([])
    })

    it("choosing a row makes its Pane the Current Pane, in its Session and Tab, clearing the Pane's Activity", () => {
      const { core, effects, sidebar, raise, infra, paneIds } = startWithTwoBusySessions()
      raise('plan', 'vitest')
      effects.length = 0

      chooseActivitySidebarPane(core, paneIds.plan)

      const session = core.state().sessions.find(({ id }) => id === infra)!
      expect(core.state().currentSessionId).toBe(infra)
      expect(session.focusedTabId).toBe(session.tabs[0].id)
      expect(session.tabs[0].focusedPaneId).toBe(paneIds.plan)
      expect(effects).toEqual([{ type: 'showSession', sessionId: infra }])
      expect(sidebar()).toEqual(['[Open Sessions]', 'blind', '  tests → vitest'])
    })

    it('lists the Session whose Pane gained Activity last first, whatever the cycle order', () => {
      const { sidebar, raise } = startWithTwoBusySessions()

      raise('vitest', 'tail')

      expect(sidebar()).toEqual(['[Open Sessions]', 'infra', '  logs → tail', 'blind', '  tests → vitest'])
    })

    it('lists Tabs and Panes by when they gained Activity too, latest first', () => {
      const { sidebar, raise } = startWithTwoBusySessions()

      raise('plan', 'tail', 'apply')

      expect(sidebar()).toEqual([
        '[Open Sessions]',
        'infra',
        '  terraform',
        '    apply → apply',
        '    plan → plan',
        '  logs → tail',
      ])
    })

    it("keeps a Pane's place when it asks again while it has Activity, and moves it up once it regains it", () => {
      const { core, sidebar, raise, paneIds } = startWithTwoBusySessions()
      reportProgramStatus(core, paneIds.vitest, { id: 'a', state: 'done' })
      raise('tail')

      reportProgramStatus(core, paneIds.vitest, { id: 'b', state: 'blocked' })
      expect(sidebar()).toEqual(['[Open Sessions]', 'infra', '  logs → tail', 'blind', '  tests → vitest'])

      reportProgramStatus(core, paneIds.vitest, { id: '', state: 'clear' })
      reportProgramStatus(core, paneIds.vitest, { id: '', state: 'done' })
      expect(sidebar()).toEqual(['[Open Sessions]', 'blind', '  tests → vitest', 'infra', '  logs → tail'])
    })
  })

  it("marks the Command Palette's Session, Tab and Pane results that have it, flat, nested and hidden", () => {
    const { core, left, topRight, bottomRight } = startWithThreePanes()
    core.settingsChanged(listingFlat)
    runAppAction(core, 'newSession')
    reportNotification(core, left)
    const withActivity = (rows: PaletteRow[]) => summarize(rows.filter((row) => row.activity))

    const flat = searchPalette(core, '')
    expect(withActivity(flat)).toEqual(['session Session 1 (~)', 'tab me', 'pane me'])
    expect([left, topRight, bottomRight].map((paneId) => paneRow(core, flat, paneId).activity)).toEqual([true, false, false])
    const panes = searchPalette(core, 'pp ')
    expect(withActivity(panes)).toEqual(['pane me'])
    expect([left, topRight, bottomRight].map((paneId) => paneRow(core, panes, paneId).activity)).toEqual([true, false, false])

    core.settingsChanged('{ "commandPalette": { "nesting": "nested" } }')
    const nested = searchPalette(core, '')
    expect(withActivity(nested)).toEqual(['session Session 1 (~)', 'pane me'])
    expect(outline(nested.slice(0, 4)).map((line, row) => `${line} ${nested[row].activity}`)).toEqual([
      '0 session Session 1 (~) true',
      '1 pane me true',
      '1 pane me false',
      '1 pane me false',
    ])

    core.settingsChanged('{ "commandPalette": { "nesting": "hidden" } }')
    expect(withActivity(searchPalette(core, ''))).toEqual(['session Session 1 (~)'])
  })

  describe("from a program's status reports", () => {
    it('is raised by a record blocked, done or in error, but not working or idle', () => {
      const raisedBy = (state: ProgramState) => {
        const { core, tabId, left } = startWithThreePanes()
        reportProgramStatus(core, left, { id: '', state })
        return tabView(core, tabId).activity
      }

      expect(raisedBy('blocked')).toBe(true)
      expect(raisedBy('done')).toBe(true)
      expect(raisedBy('error')).toBe(true)
      expect(raisedBy('working')).toBe(false)
      expect(raisedBy('idle')).toBe(false)
      expect(raisedBy('clear')).toBe(false)
    })

    it('clears record by record, as each later reports working, idle or clear', () => {
      const { core, tabId, left } = startWithThreePanes()
      reportProgramStatus(core, left, { id: 'a', state: 'blocked' })
      reportProgramStatus(core, left, { id: 'b', state: 'done' })
      reportProgramStatus(core, left, { id: 'c', state: 'error' })

      reportProgramStatus(core, left, { id: 'a', state: 'working' })
      reportProgramStatus(core, left, { id: 'b', state: 'idle' })
      expect(tabView(core, tabId).activity).toBe(true)

      reportProgramStatus(core, left, { id: 'c', state: 'clear' })
      expect(tabView(core, tabId).activity).toBe(false)
    })

    it('clears a record with the records under it, or every record without an id', () => {
      const { core, tabId, left, topRight } = startWithThreePanes()
      reportProgramStatus(core, left, { id: 'agents', state: 'done' })
      reportProgramStatus(core, left, { id: 'agents/a1', state: 'blocked' })
      reportProgramStatus(core, topRight, { id: '', state: 'done' })
      reportProgramStatus(core, topRight, { id: 'b', state: 'blocked' })

      reportProgramStatus(core, left, { id: 'agents', state: 'clear' })
      reportProgramStatus(core, topRight, { id: '', state: 'clear' })

      expect(tabView(core, tabId).activity).toBe(false)
    })

    it("leaves a notification's Activity for the Pane's focus to clear", () => {
      const { core, tabId, left } = startWithThreePanes()
      reportNotification(core, left)

      reportProgramStatus(core, left, { id: '', state: 'clear' })

      expect(tabView(core, tabId).activity).toBe(true)
    })
  })
})

describe('the Overview', () => {
  // Names the Current Session and gives it a Tab for each title, its first Tab being the one it opened with. Answers
  // the Session's id and its Tabs' ids, in order.
  function nameWithTabs (core: Core, name: string | undefined, titles: string[]) {
    const sessionId = currentSession(core)
    if (name !== undefined) renameSession(core, sessionId, name)
    titles.forEach((title, position) => {
      if (position > 0) runAppAction(core, 'newTab')
      renameTab(core, core.state().sessions.find(({ id }) => id === sessionId)!.tabs[position].id, title)
    })
    const tabIds = core.state().sessions.find(({ id }) => id === sessionId)!.tabs.map((tab) => tab.id)
    return { sessionId, tabIds }
  }

  // What the Overview over the Current Session's window last listed: each Session by its label, and each Tab under it
  // by its title, indented, marked `(hidden)` when it's a Hidden Tab and `(thinking)` when it's Thinking.
  function overview (core: Core) {
    return sessionView(core, currentSession(core)).overview.map((row) => {
      if (row.level === 0) return row.label
      const marks = [row.hiddenTab ? ' (hidden)' : '', row.thinking ? ' (thinking)' : ''].join('')
      return `  ${row.label}${marks}`
    })
  }

  it('lists every Open Session, each with its Tabs in Tab bar order', () => {
    const { core } = startCore()
    nameWithTabs(core, 'blind', ['editor', 'tests'])
    runAppAction(core, 'newSession')
    nameWithTabs(core, 'infra', ['terraform'])

    expect(overview(core)).toEqual(['blind', '  editor', '  tests', 'infra', '  terraform'])
  })

  it("is toggled over the Session's window by Cmd+O, and by the Command Palette's Toggle Overview", () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('o', 'KeyO', 'meta'))).toBe(true)
    chooseAction(core, 'Toggle Overview')

    expect(toldWindows(windowMessages)).toEqual([
      { sessionId, message: { type: 'toggleOverview' } },
      { sessionId, message: { type: 'toggleOverview' } },
    ])
    expect(effects).toEqual([])
  })

  it('keeps Cmd+O from any other action, rejecting it and leaving that action at its default, and rejects toggleOverview', () => {
    const { core, effects, windowMessages } = startWithKeyboardShortcuts(
      '{ "newTab": "Cmd+O", "toggleOverview": "Cmd+Shift+O" }'
    )
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('o', 'KeyO', 'meta'))).toBe(true)
    expect(core.keyPressed(sessionId, press('O', 'KeyO', 'meta', 'shift'))).toBe(false)
    expect(core.state().sessions[0].tabs).toHaveLength(1)
    expect(core.keyPressed(sessionId, press('t', 'KeyT', 'meta'))).toBe(true)
    expect(core.state().sessions[0].tabs).toHaveLength(2)

    expect(effects).toEqual([{ type: 'keyboardShortcutsRejected', actions: ['newTab', 'toggleOverview'] }])
    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'toggleOverview' } }])
  })

  it('orders named Sessions alphabetically, ignoring case and comparing numbers by value, then Unnamed Sessions by number', () => {
    const { core } = startCore(undefined, keepingWithoutNameOrRoot)
    nameWithTabs(core, undefined, ['one'])
    for (const name of ['web10', undefined, 'Blind', 'web2', 'api']) {
      runAppAction(core, 'newSession')
      nameWithTabs(core, name, [name ?? 'two'])
    }

    expect(overview(core).filter((row) => !row.startsWith(' '))).toEqual([
      'api',
      'Blind',
      'web2',
      'web10',
      'Session 1 (~)',
      'Session 2 (~)',
    ])
  })

  it('leaves out Closed Sessions', () => {
    const { core } = startCore(undefined, keepingWithoutNameOrRoot)
    nameWithTabs(core, 'blind', ['editor'])
    runAppAction(core, 'newSession')
    const { sessionId } = nameWithTabs(core, 'infra', ['terraform'])

    core.keyboardShortcutsChanged(closeSessionBound)
    core.keyPressed(sessionId, closeSessionKey)

    expect(overview(core)).toEqual(['blind', '  editor'])
  })

  it("lists a Session's Hidden Tabs after its shown Tabs, in their own order, marked", () => {
    const { core } = startCore()
    const { sessionId } = nameWithTabs(core, 'blind', ['editor', 'tests', 'logs', 'docs'])
    runAppAction(core, 'focusTab3', sessionId)
    runAppAction(core, 'hideTab', sessionId)
    runAppAction(core, 'focusTab1', sessionId)
    runAppAction(core, 'hideTab', sessionId)

    expect(overview(core)).toEqual(['blind', '  tests', '  docs', '  editor (hidden)', '  logs (hidden)'])
  })

  it('follows each Tab opened, closed, renamed, hidden or shown again, and each Session opened, closed or renamed', () => {
    const { core } = startCore(undefined, keepingWithoutNameOrRoot)
    const blind = nameWithTabs(core, 'blind', ['editor'])
    runAppAction(core, 'newSession')
    const infra = nameWithTabs(core, 'infra', ['terraform'])

    runAppAction(core, 'newTab', blind.sessionId)
    expect(overview(core)).toEqual(['blind', '  editor', '  me', 'infra', '  terraform'])

    choosePaletteResult(core, searchPalette(core, 'tt editor').find((row) => typeOfRow(row) === 'tab')!)
    renameTab(core, blind.tabIds[0], 'vim')
    runAppAction(core, 'focusTab2', blind.sessionId)
    runAppAction(core, 'hideTab', blind.sessionId)
    expect(overview(core)).toEqual(['blind', '  vim', '  me (hidden)', 'infra', '  terraform'])

    const hidden = searchPalette(core, 'tt me').find((row) => typeOfRow(row) === 'tab')!
    choosePaletteResult(core, hidden)
    runAppAction(core, 'closePane', blind.sessionId)
    expect(overview(core)).toEqual(['blind', '  vim', 'infra', '  terraform'])

    chooseSession(core, infra.sessionId)
    renameSession(core, infra.sessionId, 'api')
    runAppAction(core, 'newSession')
    expect(overview(core)).toEqual(['api', '  terraform', 'blind', '  vim', 'Session 1 (~)', '  me'])

    core.keyboardShortcutsChanged(closeSessionBound)
    core.keyPressed(blind.sessionId, closeSessionKey)
    expect(overview(core)).toEqual(['api', '  terraform', 'Session 1 (~)', '  me'])
  })

  describe('Thinking', () => {
    it("marks a Tab while Claude Code's title starts with ◐ or ◑, until it starts with ✳ or has no glyph", () => {
      const { core, shellHost } = startCore()
      nameWithTabs(core, 'blind', ['claude'])
      const paneId = core.state().sessions[0].tabs[0].panes[0].id
      shellHost.changeRunningProgram(paneId, 'claude')

      shellHost.setTitle(paneId, '◐ Fix the bug')
      expect(overview(core)).toEqual(['blind', '  claude (thinking)'])
      shellHost.setTitle(paneId, '◑ Fix the bug')
      expect(overview(core)).toEqual(['blind', '  claude (thinking)'])
      shellHost.setTitle(paneId, '✳ Fix the bug')
      expect(overview(core)).toEqual(['blind', '  claude'])

      shellHost.setTitle(paneId, '◐ Fix the bug')
      shellHost.setTitle(paneId, 'Fix the bug')
      expect(overview(core)).toEqual(['blind', '  claude'])
    })

    it('stops as Claude Code stops or another program takes its place', () => {
      const { core, shellHost } = startCore()
      nameWithTabs(core, 'blind', ['claude'])
      const paneId = core.state().sessions[0].tabs[0].panes[0].id
      const thinkingOnce = () => {
        shellHost.changeRunningProgram(paneId, 'claude')
        shellHost.setTitle(paneId, '◐ Fix the bug')
        expect(overview(core)).toEqual(['blind', '  claude (thinking)'])
      }

      thinkingOnce()
      shellHost.changeRunningProgram(paneId, undefined)
      expect(overview(core)).toEqual(['blind', '  claude'])

      thinkingOnce()
      shellHost.changeRunningProgram(paneId, 'node')
      expect(overview(core)).toEqual(['blind', '  claude'])
    })

    it("stops as the Pane's Shell exits, so a Closed Session's Pane isn't Thinking once it reopens", () => {
      const { core, shellHost } = startCore(undefined, keepingWithoutNameOrRoot)
      const blind = nameWithTabs(core, 'blind', ['claude'])
      const paneId = core.state().sessions[0].tabs[0].panes[0].id
      shellHost.changeRunningProgram(paneId, 'claude')
      shellHost.setTitle(paneId, '◐ Fix the bug')
      runAppAction(core, 'newSession')
      core.keyboardShortcutsChanged(closeSessionBound)
      core.keyPressed(blind.sessionId, closeSessionKey)

      shellHost.exit(paneId)
      chooseSession(core, blind.sessionId)

      expect(overview(core)).toEqual(['blind', '  claude', 'Session 1 (~)', '  me'])
    })

    it('never marks a Tab for another program, or for a title the Shell sets at its prompt', () => {
      const { core, shellHost } = startCore()
      nameWithTabs(core, 'blind', ['vim'])
      const paneId = core.state().sessions[0].tabs[0].panes[0].id

      shellHost.setTitle(paneId, '◐ prompt')
      shellHost.changeRunningProgram(paneId, 'vim')
      shellHost.setTitle(paneId, '◑ notes.md')

      expect(overview(core)).toEqual(['blind', '  vim'])
    })

    it("marks a Tab while any of its Panes is Thinking, a Hidden Tab's too, but never a Session", () => {
      const { core, shellHost, tabId, left, topRight } = startWithThreePanes()
      renameTab(core, tabId, 'split')
      runAppAction(core, 'newTab')
      runAppAction(core, 'focusTab1')
      runAppAction(core, 'hideTab')
      shellHost.changeRunningProgram(topRight, 'claude')
      shellHost.changeRunningProgram(left, 'claude')

      shellHost.setTitle(topRight, '◐ Fix the bug')
      shellHost.setTitle(left, '✳ Waiting')

      expect(overview(core)).toEqual(['Session 1 (~)', '  me', '  split (hidden) (thinking)'])
    })
  })
})

describe('the Activity sound', () => {
  it('plays Purr by default when a Pane gains Activity while the app is hidden', () => {
    const { core, effects, left } = startWithThreePanes()
    core.hotkeyPressed()

    reportNotification(core, left)

    expect(effectsOfType(effects, 'playActivitySound')).toEqual([{ type: 'playActivitySound', sound: 'Purr' }])
  })

  it('plays by default while the app is hidden by losing focus, or by starting hidden at login', () => {
    const lostFocus = startWithThreePanes()
    lostFocus.core.focusLost()
    reportNotification(lostFocus.core, lostFocus.left)

    const atLogin = startCore(undefined, '{ "loginLaunch": { "withNoOpenSessions": "new" } }', true)
    runAppAction(atLogin.core, 'splitPaneVertically')
    const [left] = atLogin.core.state().sessions[0].tabs[0].panes.map((pane) => pane.id)
    reportNotification(atLogin.core, left)

    expect(effectsOfType(lostFocus.effects, 'playActivitySound')).toEqual([{ type: 'playActivitySound', sound: 'Purr' }])
    expect(effectsOfType(atLogin.effects, 'playActivitySound')).toEqual([{ type: 'playActivitySound', sound: 'Purr' }])
  })

  it('takes an activity.sound setting ignoring case, as the sound is spelled', () => {
    const { core, effects, left } = startWithThreePanes()
    core.hotkeyPressed()

    core.settingsChanged('{ "activity": { "sound": "glass" } }')
    reportNotification(core, left)

    expect(core.settings().activity.sound).toBe('Glass')
    expect(effectsOfType(effects, 'settingsRejected')).toEqual([])
    expect(effectsOfType(effects, 'playActivitySound')).toEqual([{ type: 'playActivitySound', sound: 'Glass' }])
  })

  it('plays by default while the app is shown too', () => {
    const { core, effects, tabId, left } = startWithThreePanes()

    reportNotification(core, left)

    expect(tabView(core, tabId).activity).toBe(true)
    expect(effectsOfType(effects, 'playActivitySound')).toEqual([{ type: 'playActivitySound', sound: 'Purr' }])
  })

  it('plays nothing while the app is shown with activity.ring set to whileHidden, leaving Activity to show on its own', () => {
    const { core, effects, tabId, left } = startWithThreePanes()
    core.settingsChanged('{ "activity": { "ring": "whileHidden" } }')

    reportNotification(core, left)

    expect(tabView(core, tabId).activity).toBe(true)
    expect(effectsOfType(effects, 'playActivitySound')).toEqual([])
  })

  it('plays the sound the activity.sound setting names, shown or hidden, with activity.ring set to always', () => {
    const { core, effects, left, topRight } = startWithThreePanes()
    core.settingsChanged('{ "activity": { "sound": "Glass", "ring": "always" } }')

    reportNotification(core, left)
    core.hotkeyPressed()
    reportNotification(core, topRight)

    expect(effectsOfType(effects, 'playActivitySound')).toEqual([
      { type: 'playActivitySound', sound: 'Glass' },
      { type: 'playActivitySound', sound: 'Glass' },
    ])
  })

  it('plays nothing with activity.ring set to never', () => {
    const { core, effects, tabId, left } = startWithThreePanes()
    core.settingsChanged('{ "activity": { "ring": "never" } }')
    core.hotkeyPressed()

    reportNotification(core, left)

    expect(tabView(core, tabId).activity).toBe(true)
    expect(effectsOfType(effects, 'playActivitySound')).toEqual([])
  })

  it('plays once per Pane gaining Activity, and again only once its Activity has cleared', () => {
    const { core, effects, left, topRight, bottomRight } = startWithThreePanes()
    core.hotkeyPressed()

    reportNotification(core, left)
    reportNotification(core, left)
    reportNotification(core, topRight)
    expect(effectsOfType(effects, 'playActivitySound')).toHaveLength(2)

    core.hotkeyPressed()
    focusPane(core, left)
    focusPane(core, bottomRight)
    core.hotkeyPressed()
    reportNotification(core, left)
    expect(effectsOfType(effects, 'playActivitySound')).toHaveLength(3)
  })

  it("plays for a program's status record that wants the user, but not for more records on a Pane that has Activity", () => {
    const { core, effects, left } = startWithThreePanes()
    core.hotkeyPressed()

    reportProgramStatus(core, left, { id: 'a', state: 'working' })
    reportProgramStatus(core, left, { id: 'a', state: 'blocked' })
    reportProgramStatus(core, left, { id: 'b', state: 'done' })
    reportNotification(core, left)

    expect(effectsOfType(effects, 'playActivitySound')).toEqual([{ type: 'playActivitySound', sound: 'Purr' }])
  })

  it('plays nothing for the Current Pane, which never gains Activity, even with activity.ring set to always', () => {
    const { core, effects, bottomRight } = startWithThreePanes()
    core.settingsChanged('{ "activity": { "ring": "always" } }')

    reportNotification(core, bottomRight)
    core.hotkeyPressed()
    reportNotification(core, bottomRight)

    expect(effectsOfType(effects, 'playActivitySound')).toEqual([])
  })

  it('falls back to Purr for an activity.sound setting naming no sound, telling the user', () => {
    const { core, effects, left } = startWithThreePanes()
    core.hotkeyPressed()

    core.settingsChanged('{ "activity": { "sound": "Gong" } }')
    reportNotification(core, left)

    expect(effectsOfType(effects, 'settingsRejected')).toEqual([{ type: 'settingsRejected', settings: ['activity.sound'] }])
    expect(effectsOfType(effects, 'playActivitySound')).toEqual([{ type: 'playActivitySound', sound: 'Purr' }])
  })

  it("choosing Change Activity Sound asks for a sound over the Current Session's window, starting at the sound the setting names", () => {
    const { core, effects, windowMessages } = startCore(undefined, '{ "activity": { "sound": "Glass" } }')
    const sessionId = core.state().sessions[0].id

    chooseAction(core, 'Change Activity Sound')

    expect(toldWindows(windowMessages)).toEqual([])
    const view = paletteView(core, sessionId)!
    expect(view.input?.placeholder).toBe('Activity sound')
    expect(view.rows[view.selected]).toMatchObject({ label: 'Glass', inEffect: true })
    expect(effects).toEqual([])
  })

  it('lists the sounds, playing each one browsed even with activity.ring set to never, and keeps the setting when the Command Palette is dismissed', () => {
    const { core, effects } = startCore(undefined, '{ "activity": { "sound": "Glass", "ring": "never" } }')
    effects.length = 0

    expect(summarize(searchActivitySounds(core, ''))).toEqual([
      'activitySound Basso',
      'activitySound Blow',
      'activitySound Bottle',
      'activitySound Frog',
      'activitySound Funk',
      'activitySound Glass',
      'activitySound Hero',
      'activitySound Morse',
      'activitySound Ping',
      'activitySound Pop',
      'activitySound Purr',
      'activitySound Sosumi',
      'activitySound Submarine',
      'activitySound Tink',
    ])
    previewActivitySound(core, 'Tink')
    previewActivitySound(core, 'Frog')
    // Typing selects the first sound listed, playing it.
    expect(summarize(searchActivitySounds(core, 'sub'))).toEqual(['activitySound Submarine'])
    dismissPalette(core)

    expect(core.settings().activity.sound).toBe('Glass')
    expect(effects).toEqual([
      { type: 'playActivitySound', sound: 'Tink' },
      { type: 'playActivitySound', sound: 'Frog' },
      { type: 'playActivitySound', sound: 'Submarine' },
    ])
  })

  it('marks the sound activity.sound puts in effect, not the one previewed', () => {
    const { core } = startCore(undefined, '{ "activity": { "sound": "Glass" } }')

    previewActivitySound(core, 'Tink')

    expect(inEffect(searchActivitySounds(core, ''))).toEqual(['activitySound Glass'])
  })

  it("choosing a sound keeps it, setting activity.sound in the settings file with the file's comments and other settings kept", () => {
    const { core, effects, left } = startWithThreePanes()
    core.settingsChanged('{\n  // Mine.\n  "session": { "cycleOrder": "created" }\n}\n')
    const tink = searchActivitySounds(core, 'tink')[0]
    effects.length = 0

    choosePaletteResult(core, tink)
    core.hotkeyPressed()
    reportNotification(core, left)

    const written =
      '{\n  // Mine.\n  "session": { "cycleOrder": "created" },\n  "activity": {\n    "sound": "Tink"\n  }\n}\n'
    expect(effects).toEqual([
      { type: 'writeSettings', text: written },
      { type: 'hideApp' },
      { type: 'playActivitySound', sound: 'Tink' },
    ])
  })

  it("choosing a sound while the settings file can't be read keeps it without writing the file, telling the user", () => {
    const { core, effects } = startCore()
    core.settingsUnreadable()
    const tink = searchActivitySounds(core, 'tink')[0]
    effects.length = 0

    choosePaletteResult(core, tink)

    expect(core.settings().activity.sound).toBe('Tink')
    expect(effects).toEqual([{ type: 'settingsUnreadable' }])
  })
})

describe('the settings list', () => {
  // Each setting row as its name and the value it shows, e.g. `pane.scrollBar: none`, without the mark of a value the
  // settings file gets wrong.
  function rows (listed: PaletteRow[]) {
    return listed.map((row) =>
      typeOfRow(row) === 'setting' ? `${row.label}: ${row.detail.replace(invalidMark, '')}` : `${typeOfRow(row)} ${row.label}`
    )
  }

  // Whether the setting row marks a value the settings file gets wrong.
  function isInvalid (row: PaletteRow) {
    return row.detail.endsWith(invalidMark)
  }

  it('lists every setting, in the order the Settings reference lists them, each with its value', () => {
    const { core } = startCore()

    expect(rows(searchSettings(core, ''))).toEqual([
      'session.cycleOrder: alphabetical',
      'session.cycleMode: switcher',
      'session.withoutNameOrRootOnClose: delete',
      'tab.startDirectory: root',
      'tab.renameSuggestion: claude',
      'hiddenTab.returnPosition: end',
      'pane.scrollbackLines: 10000',
      'pane.startDirectory: current',
      'pane.padding: padded',
      'pane.scrollBar: none',
      'shell.program: login shell',
      'shell.onQuit: keepRunning',
      'loginLaunch.start: hidden',
      'loginLaunch.withNoOpenSessions: hotkey',
      'commandPalette.sessionSearchOrder: openFirst',
      'commandPalette.tabSearchScope: all',
      'commandPalette.paneSearchScope: all',
      'commandPalette.nesting: hidden',
      'commandPalette.kindMarkers: false',
      'activity.sound: Purr',
      'activity.ring: always',
      'activitySidebar.side: right',
      'theme: Default',
      'background.transparency: 25',
      'background.effect: blur',
      'background.blurRadius: 15',
      'menuBarIcon: monochrome',
      'workflow.tab: new',
    ])
  })

  it('gives each setting its description', () => {
    const { core } = startCore()

    const [scrollBar] = searchSettings(core, 'pane.scrollBar')

    expect(scrollBar).toMatchObject({ kind: 'Setting', label: 'pane.scrollBar' })
    expect(scrollBar.description).toMatch(/scroll bar/i)
  })

  it('draws the description of the selected setting alone', () => {
    const { core } = startCore()

    const listed = searchSettings(core, 'scroll')
    moveInPalette(core, 1)

    expect(listed.map((row) => row.description !== undefined)).toEqual([true, false])
    expect(paletteRows(core).map((row) => row.description !== undefined)).toEqual([false, true])
  })

  it('searches the settings by name alone, not by description', () => {
    const { core } = startCore()

    expect(rows(searchSettings(core, 'scroll'))).toEqual(['pane.scrollbackLines: 10000', 'pane.scrollBar: none'])
    // In activity.sound's description, "The macOS system sound played when a Pane gains Activity".
    expect(searchSettings(core, 'system')).toEqual([])
  })

  it('marks a setting the settings file gets wrong, showing the default it takes instead', () => {
    const { core } = startCore(undefined, '{ "pane": { "scrollBar": "sometimes" }, "activity": "loud" }')

    const invalid = searchSettings(core, '').filter(isInvalid)

    expect(rows(invalid)).toEqual(['pane.scrollBar: none', 'activity.sound: Purr', 'activity.ring: always'])
  })

  it("lists only why the settings can't be changed while the settings file isn't JSON with comments", () => {
    const { core } = startCore()
    core.settingsChanged('{ "pane": ')

    expect(summarize(searchSettings(core, ''))).toEqual([
      "settingNotice settings.jsonc couldn't be read as JSON with comments; fix it with Open Settings (JSON)",
    ])
  })

  describe("a setting's values", () => {
    it("lists a setting's values in the schema's order, marking the one in effect", () => {
      const { core } = startCore(undefined, '{ "commandPalette": { "nesting": "nested" } }')

      expect(summarize(searchSettingValues(core, 'commandPalette.nesting', ''))).toEqual([
        'settingValue flat',
        'settingValue nested',
        'settingValue hidden',
      ])
      expect(inEffect(searchSettingValues(core, 'commandPalette.nesting', ''))).toEqual(['settingValue nested'])
      expect(summarize(searchSettingValues(core, 'commandPalette.nesting', 'hid'))).toEqual(['settingValue hidden'])
    })

    it('lists true and false for a setting that is on or off', () => {
      const { core } = startCore()

      expect(summarize(searchSettingValues(core, 'commandPalette.kindMarkers', ''))).toEqual([
        'settingValue true',
        'settingValue false',
      ])
      expect(inEffect(searchSettingValues(core, 'commandPalette.kindMarkers', ''))).toEqual(['settingValue false'])
    })

    it("choosing a value sets it in the settings file, keeping the file's comments and other settings", () => {
      const { core, effects } = startCore(undefined, '{\n  // Mine.\n  "session": { "cycleOrder": "created" }\n}\n')

      choosePaletteResult(core, searchSettingValues(core, 'pane.scrollBar', 'visible')[0])

      expect(effects).toEqual([
        {
          type: 'writeSettings',
          text: '{\n  // Mine.\n  "session": { "cycleOrder": "created" },\n  "pane": {\n    "scrollBar": "visible"\n  }\n}\n',
        },
      ])
      expect(core.settings().pane.scrollBar).toBe('visible')
      expect(rows(searchSettings(core, 'pane.scrollBar'))).toEqual(['pane.scrollBar: visible'])
    })

    it('choosing a value goes back to the settings list, showing the value chosen, the setting selected', () => {
      const { core } = startCore()

      choosePaletteResult(core, searchSettingValues(core, 'pane.scrollBar', 'visible')[0])

      const view = paletteView(core)!
      expect(view.input).toEqual({ text: '', placeholder: 'Setting', readOnly: false })
      expect(rows([view.rows[view.selected]])).toEqual(['pane.scrollBar: visible'])
    })

    it("lists a setting's values under its name, the value in effect selected", () => {
      const { core } = startCore(undefined, '{ "commandPalette": { "nesting": "nested" } }')

      searchSettingValues(core, 'commandPalette.nesting', '')

      const view = paletteView(core)!
      expect(view.input?.placeholder).toBe('commandPalette.nesting')
      expect(summarize([view.rows[view.selected]])).toEqual(['settingValue nested'])
    })

    it('goes back on Escape to the settings list, the setting selected, setting nothing', () => {
      const { core, effects } = startCore()
      searchSettingValues(core, 'pane.scrollBar', 'visible')

      escapeInPalette(core)

      const view = paletteView(core)!
      expect(view.input?.placeholder).toBe('Setting')
      expect(rows([view.rows[view.selected]])).toEqual(['pane.scrollBar: none'])
      expect(effects).toEqual([])
      escapeInPalette(core)
      expect(paletteShows(core)).toBe(false)
    })

    it('lists the Themes for the theme setting, previewing them, and goes back on Escape ending the preview', () => {
      const { core } = startCore()
      searchSettingValues(core, 'theme', '')

      selectInPalette(core, paletteRows(core).find((row) => row.label === 'Gruvbox')!)
      expect(core.theme().name).toBe('Gruvbox')
      escapeInPalette(core)

      expect(core.theme().name).toBe('Default')
      expect(paletteShowing(core, 'Setting')).toBe(true)
    })

    it('choosing a Theme for the theme setting keeps it, going back to the settings list showing it', () => {
      const { core } = startCore()
      searchSettingValues(core, 'theme', '')

      choosePaletteResult(core, paletteRows(core).find((row) => row.label === 'Gruvbox')!)

      expect(core.settings().theme).toBe('Gruvbox')
      const view = paletteView(core)!
      expect(rows([view.rows[view.selected]])).toEqual(['theme: Gruvbox'])
    })

    it('choosing a value for a setting the settings file gets wrong replaces it, unmarking the setting', () => {
      const { core } = startCore(undefined, '{ "pane": { "scrollBar": "sometimes" } }')

      choosePaletteResult(core, searchSettingValues(core, 'pane.scrollBar', 'visible')[0])

      const [scrollBar] = searchSettings(core, 'pane.scrollBar')
      expect(rows([scrollBar])).toEqual(['pane.scrollBar: visible'])
      expect(isInvalid(scrollBar)).toBe(false)
    })

    it('choosing a value with no settings file writes a new one with the setting', () => {
      const { core, effects } = startCore()

      choosePaletteResult(core, searchSettingValues(core, 'commandPalette.kindMarkers', 'true')[0])

      expect(effects).toEqual([{ type: 'writeSettings', text: expect.stringContaining('"kindMarkers": true') }])
      expect(core.settings().commandPalette.kindMarkers).toBe(true)
    })

    it("goes back to the file's settings when the value chosen couldn't be saved, without telling of rejected ones again", () => {
      const onDisk = '{ "pane": { "scrollBar": "visible" }, "colour": "blue" }'
      const { core, effects } = startCore(undefined, onDisk)
      effects.length = 0

      choosePaletteResult(core, searchSettingValues(core, 'pane.scrollBar', 'none')[0])
      core.settingsNotSaved(onDisk)

      expect(core.settings().pane.scrollBar).toBe('visible')
      expect(rows(searchSettings(core, 'pane.scrollBar'))).toEqual(['pane.scrollBar: visible'])
      expect(effects).toEqual([{ type: 'writeSettings', text: expect.any(String) }])
    })

    it("puts the Theme from before back in effect when the Theme chosen couldn't be saved", () => {
      const { core, effects } = startCore()
      chooseTheme(core, 'Gruvbox')
      effects.length = 0

      core.settingsNotSaved(undefined)

      expect(core.theme()).toEqual(defaultTheme)
      expect(effects).toEqual([])
      expect(themesSent(core)).toEqual([expect.objectContaining({ name: 'Gruvbox' }), defaultTheme])
    })
  })

  describe('a typed value', () => {
    it("shows the value in effect and the values the setting takes until something's typed", () => {
      const { core } = startCore()

      const results = searchSettingValues(core, 'background.transparency', '')

      expect(summarize(results)).toEqual([
        'settingNotice 25',
        'settingNotice background.transparency takes a whole number from 0 to 100',
      ])
      expect(inEffect(results)).toEqual(['settingNotice 25'])
    })

    it('offers the whole number typed within the range, and choosing it sets it', () => {
      const { core, effects } = startCore()

      const results = searchSettingValues(core, 'background.transparency', '40')
      choosePaletteResult(core, results[0])

      expect(summarize(results)).toEqual(['settingValue 40'])
      expect(effects).toEqual([{ type: 'writeSettings', text: expect.stringContaining('"transparency": 40') }])
      expect(core.settings().background.transparency).toBe(40)
    })

    it('offers nothing to choose for a number out of range or not whole, saying what it takes', () => {
      const { core } = startCore()

      for (const typed of ['101', '4.5', 'lots']) {
        expect(summarize(searchSettingValues(core, 'background.transparency', typed))).toEqual([
          'settingNotice background.transparency takes a whole number from 0 to 100',
        ])
      }
    })

    it('offers unlimited for the scrollback lines, and choosing it sets it', () => {
      const { core } = startCore()

      expect(summarize(searchSettingValues(core, 'pane.scrollbackLines', ''))).toEqual([
        'settingNotice 10000',
        'settingNotice pane.scrollbackLines takes a whole number from 0 to 1000000 or unlimited',
        'settingValue unlimited',
      ])
      expect(summarize(searchSettingValues(core, 'pane.scrollbackLines', '500'))).toEqual(['settingValue 500'])
      const [unlimited] = searchSettingValues(core, 'pane.scrollbackLines', 'unl')
      choosePaletteResult(core, unlimited)

      expect(summarize([unlimited])).toEqual(['settingValue unlimited'])
      expect(rows(searchSettings(core, 'pane.scrollbackLines'))).toEqual(['pane.scrollbackLines: unlimited'])
    })

    it('offers unlimited only for what it starts with, saying what the setting takes for anything else', () => {
      const { core } = startCore()

      expect(summarize(searchSettingValues(core, 'pane.scrollbackLines', 'nt'))).toEqual([
        'settingNotice pane.scrollbackLines takes a whole number from 0 to 1000000 or unlimited',
      ])
    })

    it("offers the program typed for the shell, and says an empty one can't be set", () => {
      const { core } = startCore()

      expect(summarize(searchSettingValues(core, 'shell.program', ''))).toEqual([
        'settingNotice login shell',
        "settingNotice shell.program can't be empty; remove it with Open Settings (JSON)",
      ])
      expect(summarize(searchSettingValues(core, 'shell.program', '  '))).toEqual([
        "settingNotice shell.program can't be empty; remove it with Open Settings (JSON)",
      ])
      choosePaletteResult(core, searchSettingValues(core, 'shell.program', '/opt/homebrew/bin/fish')[0])

      expect(core.settings().shell.program).toBe('/opt/homebrew/bin/fish')
    })
  })
})

// A Workflow file named after the Workflow, whose Type Steps type `texts` in order.
function workflowFile (name: string, ...texts: string[]) {
  return workflowWith(name, ...texts.map((text) => ({ type: text })))
}

// A Workflow file named after the Workflow, with the Steps given as the file gives them.
function workflowWith (name: string, ...steps: object[]) {
  return { fileName: `${name.toLowerCase().replaceAll(' ', '_')}.jsonc`, text: JSON.stringify({ name, steps }) }
}

describe('Workflows', () => {
  describe('in the Command Palette', () => {
    it('offers no Run Workflow while no valid Workflow exists', () => {
      const { core } = startCore()

      core.workflowFilesChanged([{ fileName: 'broken.jsonc', text: '{' }])

      expect(summarize(searchPalette(core, 'run workflow'))).not.toContain('action Run Workflow')
    })

    it('offers Run Workflow once a Workflow file appears, which lists the Workflows by name', () => {
      const { core, effects, windowMessages } = startCore()
      const sessionId = core.state().currentSessionId

      core.workflowFilesChanged([workflowFile('Test', 'npm test'), workflowFile('Deploy', 'make deploy')])
      chooseAction(core, 'Run Workflow')

      expect(toldWindows(windowMessages)).toEqual([])
      expect(paletteView(core, sessionId)).toMatchObject({ shown: true, selected: 0, input: { placeholder: 'Workflow' } })
      expect(summarize(paletteRows(core))).toEqual(['workflow Deploy', 'workflow Test'])
      expect(effects).toEqual([])
      expect(summarize(searchWorkflows(core, ''))).toEqual(['workflow Deploy', 'workflow Test'])
      expect(summarize(searchWorkflows(core, 'tst'))).toEqual(['workflow Test'])
    })

    it('offers no Edit Workflow while no valid Workflow exists', () => {
      const { core } = startCore()

      core.workflowFilesChanged([{ fileName: 'broken.jsonc', text: '{' }])

      expect(summarize(searchPalette(core, 'edit workflow'))).not.toContain('action Edit Workflow')
    })

    it('offers Edit Workflow once a Workflow file appears, which lists the Workflows as Run Workflow does', () => {
      const { core, effects, windowMessages } = startCore()
      const sessionId = core.state().currentSessionId

      core.workflowFilesChanged([workflowFile('Test', 'npm test'), workflowFile('Deploy', 'make deploy')])
      chooseAction(core, 'Edit Workflow')

      expect(toldWindows(windowMessages)).toEqual([])
      expect(paletteView(core, sessionId)).toMatchObject({ shown: true, selected: 0, input: { placeholder: 'Workflow' } })
      choosePaletteResult(core, paletteRows(core)[0])
      expect(effects).toEqual([{ type: 'openWorkflowFile', fileName: 'deploy.jsonc' }])
      expect(summarize(searchWorkflowsToEdit(core, ''))).toEqual(['workflow Deploy', 'workflow Test'])
      expect(summarize(searchWorkflowsToEdit(core, 'tst'))).toEqual(['workflow Test'])
    })

    it("opens the chosen Workflow's own file for editing, starting nothing", () => {
      const { core, effects, shellHost } = startCore()
      core.workflowFilesChanged([
        { fileName: 'deploy_prod.jsonc', text: JSON.stringify({ name: 'Deploy', steps: [{ type: 'make deploy' }] }) },
        workflowFile('Test', 'npm test'),
      ])
      effects.length = 0
      const typed = shellHost.written.length

      const [deploy] = searchWorkflowsToEdit(core, 'deploy')
      choosePaletteResult(core, deploy)

      expect(effects).toEqual([{ type: 'openWorkflowFile', fileName: 'deploy_prod.jsonc' }])
      expect(shellHost.written.length).toBe(typed)
      expect(core.state().sessions[0].tabs).toHaveLength(1)
    })

    it('leaves Edit Workflow unbound until the keyboard shortcuts file binds it', () => {
      const { core, effects, windowMessages } = startCore()
      const sessionId = core.state().currentSessionId!
      core.workflowFilesChanged([workflowFile('Deploy', 'make deploy')])

      expect(defaultKeyBindings.editWorkflow).toBeNull()
      core.keyboardShortcutsChanged('{ "editWorkflow": "Cmd+Shift+E" }')

      expect(core.keyPressed(sessionId, press('e', 'KeyE', 'meta', 'shift'))).toBe(true)
      expect(toldWindows(windowMessages)).toEqual([])
      expect(paletteShowing(core, 'Workflow')).toBe(true)
      choosePaletteResult(core, paletteRows(core)[0])
      expect(effects).toEqual([{ type: 'openWorkflowFile', fileName: 'deploy.jsonc' }])
    })

    it('opens nothing when its list is dismissed', () => {
      const { core, effects } = startCore()
      core.workflowFilesChanged([workflowFile('Deploy', 'make deploy')])
      effects.length = 0

      chooseAction(core, 'Edit Workflow')
      dismissPalette(core)

      expect(effects).toEqual([])
    })

    it('tells the user the files it skipped', () => {
      const { core, effects } = startCore()

      core.workflowFilesChanged([workflowFile('Test', 'npm test'), { fileName: 'broken.jsonc', text: '{' }])

      expect(effects).toEqual([{ type: 'workflowsRejected', rejected: ['broken.jsonc'] }])
    })

    it('narrows the search to Workflows with wf, listing none without any', () => {
      const { core } = startCore()
      expect(searchPalette(core, 'wf ')).toEqual([])

      core.workflowFilesChanged([workflowFile('Test', 'npm test'), workflowFile('Deploy', 'make deploy')])

      expect(summarize(searchPalette(core, 'wf '))).toEqual(['workflow Deploy', 'workflow Test'])
      expect(summarize(searchPalette(core, 'wf dep'))).toEqual(['workflow Deploy'])
    })

    it('finds Workflows by name in a search with no prefix', () => {
      const { core } = startCore()

      core.workflowFilesChanged([workflowFile('Deploy', 'make deploy')])

      expect(summarize(searchPalette(core, 'deploy'))).toEqual(['workflow Deploy'])
    })

    it('marks them with Ⓦ under the kind markers setting', () => {
      const { core } = startCore(undefined, '{ "commandPalette": { "nesting": "flat", "kindMarkers": true } }')

      core.workflowFilesChanged([workflowFile('Deploy', 'make deploy')])

      expect(outline(searchPalette(core, 'deploy'), 'marker')).toEqual(['Ⓦ workflow Deploy'])
    })
  })

  // The Workflow's row, as Run Workflow lists it, chosen.
  function startWorkflow (core: ReturnType<typeof startCore>['core'], name: string) {
    const row = searchWorkflows(core, '').find((candidate) => candidate.label === name)
    if (!row) throw new Error(`Run Workflow lists no ${name}`)
    choosePaletteResult(core, row)
  }

  // A core with the Workflows loaded, and the Current Session's first Pane.
  function startWithWorkflows (config: string | undefined, ...files: ReturnType<typeof workflowFile>[]) {
    const started = startCore(undefined, config)
    started.core.workflowFilesChanged(files)
    const sessionId = started.core.state().currentSessionId!
    const firstPane = started.core.state().sessions[0].tabs[0].panes[0].id
    started.effects.length = 0
    return { ...started, sessionId, firstPane }
  }

  // The Pane of the Tab most recently opened.
  function newestPane (core: ReturnType<typeof startCore>['core']) {
    return core.state().sessions[0].tabs.at(-1)!.panes[0].id
  }

  describe('in a new Tab, by default', () => {
    it('opens the Tab as New Tab does, in the directory tab.startDirectory picks', () => {
      const { core, shellHost, firstPane } = startWithWorkflows(undefined, workflowFile('Test', 'npm test'))
      shellHost.changeWorkingDirectory(firstPane, '/Users/me/blind')
      runAppAction(core, 'setSessionRoot')
      shellHost.changeWorkingDirectory(firstPane, '/Users/me/blind/src')

      startWorkflow(core, 'Test')

      const session = core.state().sessions[0]
      expect(session.tabs).toHaveLength(2)
      expect(session.focusedTabId).toBe(session.tabs[1].id)
      expect(session.tabs[1].panes[0].workingDirectory).toBe('/Users/me/blind')
    })

    it("types each Type Step's text, then Enter, into the new Tab's Pane once its Shell is idle and quiet", () => {
      const { core, shellHost, clock } = startWithWorkflows(undefined, workflowFile('Test', 'npm ci', 'npm test'))

      startWorkflow(core, 'Test')
      const pane = newestPane(core)
      shellHost.print(pane)
      shellHost.changeRunningProgram(pane, 'nvm')
      clock.advance(1_000)
      expect(shellHost.written).toEqual([])
      shellHost.changeRunningProgram(pane, undefined)
      shellHost.print(pane)
      clock.advance(499)
      expect(shellHost.written).toEqual([{ paneId: pane, data: 'npm ci\r' }])
      clock.advance(1)

      expect(shellHost.written).toEqual([
        { paneId: pane, data: 'npm ci\r' },
        { paneId: pane, data: 'npm test\r' },
      ])
    })
  })

  // Lets each Type Step of the Workflow running in the newest Tab type, one after the other.
  function typeEverything (started: ReturnType<typeof startWithWorkflows>) {
    started.shellHost.print(newestPane(started.core))
    started.clock.advance(10_000)
    return started.shellHost.written.map(({ data }) => data)
  }

  describe('with placeholders', () => {
    const review = workflowFile('PR review', 'claude -n review-pr-{id} {{id}}', '/review pr {id} {extra?}')

    it("asks for each placeholder's value once, in order of first appearance, before anything runs", () => {
      const started = startWithWorkflows(undefined, review)
      const { core, effects, windowMessages, sessionId } = started

      startWorkflow(core, 'PR review')
      expect(prompted(core, sessionId)).toEqual({ asks: 'PR review › id', text: '' })
      expect(core.state().sessions[0].tabs).toHaveLength(1)
      answerWorkflowValue(core, '123')
      expect(prompted(core, sessionId)).toEqual({ asks: 'PR review › extra (optional)', text: '' })
      expect(core.state().sessions[0].tabs).toHaveLength(1)
      answerWorkflowValue(core, 'focus on tests')

      expect(paletteShows(core, sessionId)).toBe(false)
      expect(toldWindows(windowMessages)).toEqual([])
      expect(effects).toEqual([])
      expect(typeEverything(started)).toEqual(['claude -n review-pr-123 {id}\r', '/review pr 123 focus on tests\r'])
    })

    it('accepts an empty optional value, dropping the space before its placeholder', () => {
      const started = startWithWorkflows(undefined, review)

      startWorkflow(started.core, 'PR review')
      answerWorkflowValue(started.core, '123')
      answerWorkflowValue(started.core, '')

      expect(typeEverything(started)).toEqual(['claude -n review-pr-123 {id}\r', '/review pr 123\r'])
    })

    it('keeps asking for a required value answered empty', () => {
      const { core, windowMessages, sessionId } = startWithWorkflows(undefined, review)

      startWorkflow(core, 'PR review')
      const asked = promptShown(core, sessionId)
      answerWorkflowValue(core, '')

      expect(asked).toMatchObject({ asks: 'PR review › id', text: '' })
      expect(promptShown(core, sessionId)).toEqual(asked)
      expect(toldWindows(windowMessages)).toEqual([])
      expect(core.state().sessions[0].tabs).toHaveLength(1)
    })

    it('runs nothing once the Command Palette is dismissed at a prompt', () => {
      const started = startWithWorkflows(undefined, review)

      startWorkflow(started.core, 'PR review')
      answerWorkflowValue(started.core, '123')
      dismissPalette(started.core)
      answerWorkflowValue(started.core, '')

      expect(started.core.state().sessions[0].tabs).toHaveLength(1)
      expect(typeEverything(started)).toEqual([])
    })

    it('runs nothing once Escape or Cmd+K closes the Command Palette at a prompt', () => {
      const closings = [escapeInPalette, (core: Core) => runAppAction(core, 'openCommandPalette', currentSession(core))]
      for (const close of closings) {
        const started = startWithWorkflows(undefined, review)

        startWorkflow(started.core, 'PR review')
        answerWorkflowValue(started.core, '123')
        close(started.core)
        answerWorkflowValue(started.core, '')

        expect(paletteShows(started.core)).toBe(false)
        expect(started.core.state().sessions[0].tabs).toHaveLength(1)
        expect(typeEverything(started)).toEqual([])
      }
    })

    it('shows each prompt in the Command Palette, closing it once the last value is in', () => {
      const started = startWithWorkflows(undefined, review)

      startWorkflow(started.core, 'PR review')
      expect(paletteShows(started.core)).toBe(true)
      answerWorkflowValue(started.core, '123')
      expect(paletteShows(started.core)).toBe(true)
      answerWorkflowValue(started.core, '')

      expect(paletteShows(started.core)).toBe(false)
    })
  })

  describe('in the Current Tab, with workflow.tab current', () => {
    const inCurrentTab = '{ "workflow": { "tab": "current" } }'

    it('types into the Current Pane, opening no Tab', () => {
      const { core, shellHost, clock, firstPane } = startWithWorkflows(inCurrentTab, workflowFile('Test', 'npm test'))

      startWorkflow(core, 'Test')
      clock.advance(500)

      expect(core.state().sessions[0].tabs).toHaveLength(1)
      expect(shellHost.written).toEqual([{ paneId: firstPane, data: 'npm test\r' }])
    })

    it('asks first when the Current Pane runs a program, running nothing until confirmed', () => {
      const { core, shellHost, clock, effects, firstPane } = startWithWorkflows(
        inCurrentTab,
        workflowFile('Test', 'npm test')
      )
      shellHost.changeRunningProgram(firstPane, 'claude')

      startWorkflow(core, 'Test')
      clock.advance(10_000)
      expect(effects).toEqual([{ type: 'confirmWorkflow', workflow: 'Test', program: 'claude' }])
      expect(shellHost.written).toEqual([])
      core.workflowConfirmed()
      clock.advance(500)

      expect(shellHost.written).toEqual([{ paneId: firstPane, data: 'npm test\r' }])
    })

    it('runs nothing when the confirmation is declined', () => {
      const { core, shellHost, clock, firstPane } = startWithWorkflows(inCurrentTab, workflowFile('Test', 'npm test'))
      shellHost.changeRunningProgram(firstPane, 'claude')

      startWorkflow(core, 'Test')
      clock.advance(60_000)

      expect(shellHost.written).toEqual([])
    })
  })

  describe('the time limit', () => {
    it('stops a Workflow whose wait passes 30 seconds, naming it and its Step in a Banner', () => {
      const { core, shellHost, clock, effects, windowMessages, sessionId } = startWithWorkflows(
        undefined,
        workflowFile('Test', 'npm test')
      )

      startWorkflow(core, 'Test')
      const pane = newestPane(core)
      clock.advance(29_999)
      expect(toldWindows(windowMessages)).toEqual([])
      clock.advance(1)
      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'showBanner', text: 'Test stopped at Step 1' } },
      ])
      expect(effects).toEqual([])
      shellHost.print(pane)
      clock.advance(1_000)

      expect(shellHost.written).toEqual([])
    })
  })

  describe('on a Failed Pane', () => {
    it('stops a Workflow whose Step waits on a Pane whose Shell fails to start, naming it and its Step in a Banner', () => {
      const { core, shellHost, clock, windowMessages, sessionId } = startWithWorkflows(
        undefined,
        workflowFile('Test', 'npm test')
      )
      startWorkflow(core, 'Test')
      const pane = newestPane(core)

      shellHost.failToStart(pane)

      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'showBanner', text: 'Test stopped at Step 1' } },
      ])
      clock.advance(60_000)
      expect(shellHost.written).toEqual([])
      expect(shellHost.started.filter(({ paneId }) => paneId === pane)).toHaveLength(1)
    })

    it('stops one started in a Tab whose focused Pane is a Failed Pane, typing nothing into it', () => {
      const { core, shellHost, clock, windowMessages, sessionId, firstPane } = startWithWorkflows(
        '{ "workflow": { "tab": "current" } }',
        workflowFile('Test', 'npm test')
      )
      shellHost.failToStart(firstPane)

      startWorkflow(core, 'Test')
      clock.advance(1_000)

      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'showBanner', text: 'Test stopped at Step 1' } },
      ])
      expect(shellHost.written).toEqual([])
    })
  })

  describe('Action Steps', () => {
    it("titles the Tab with Rename Tab's text, values filled in, without asking", () => {
      const { core, windowMessages } = startWithWorkflows(
        undefined,
        workflowWith('Review', { action: 'renameTab', text: 'review {id}' })
      )

      startWorkflow(core, 'Review')
      answerWorkflowValue(core, '123')

      expect(core.state().sessions[0].tabs[1].title).toBe('review 123')
      expect(paletteShows(core)).toBe(false)
      expect(toldWindows(windowMessages)).toEqual([])
    })

    it("titles the Tab with Claude Code's Program Title once it's set, for Rename Tab with no text", () => {
      const { core, shellHost, clock, windowMessages } = startWithWorkflows(
        undefined,
        workflowWith(
          'PR review',
          { type: 'claude -n review-pr-{id} "/review pr {id} {extra?}"' },
          { action: 'renameTab' }
        )
      )

      startWorkflow(core, 'PR review')
      answerWorkflowValue(core, '123')
      answerWorkflowValue(core, '')
      const pane = newestPane(core)
      shellHost.print(pane)
      clock.advance(500)
      expect(shellHost.written).toEqual([{ paneId: pane, data: 'claude -n review-pr-123 "/review pr 123"\r' }])
      shellHost.changeRunningProgram(pane, 'claude')
      clock.advance(5_000)
      expect(core.state().sessions[0].tabs[1].title).toBeUndefined()
      shellHost.setTitle(pane, '✳ review-pr-123')

      expect(core.state().sessions[0].tabs[1].title).toBe('review-pr-123')
      expect(paletteShows(core)).toBe(false)
      expect(toldWindows(windowMessages)).toEqual([])
    })

    it('splits the focused Pane of its Tab at once, and types the next Type Step into the Pane focused after', () => {
      const { core, shellHost, clock } = startWithWorkflows(
        undefined,
        workflowWith('Dev', { type: 'npm run dev' }, { action: 'splitPaneVertically' }, { type: 'npm test' })
      )

      startWorkflow(core, 'Dev')
      const pane = newestPane(core)
      shellHost.print(pane)
      clock.advance(500)
      const tab = core.state().sessions[0].tabs[1]
      expect(tab.panes).toHaveLength(2)
      expect(tab.focusedPaneId).not.toBe(pane)
      clock.advance(500)

      expect(shellHost.written).toEqual([
        { paneId: pane, data: 'npm run dev\r' },
        { paneId: tab.focusedPaneId, data: 'npm test\r' },
      ])
    })

    it('acts on its own Tab after the user moves to another Tab', () => {
      const { core, shellHost, clock } = startWithWorkflows(
        undefined,
        workflowWith('Dev', { type: 'npm run dev' }, { action: 'splitPaneHorizontally' }, { action: 'hideTab' })
      )

      startWorkflow(core, 'Dev')
      const pane = newestPane(core)
      runAppAction(core, 'focusTab1')
      shellHost.print(pane)
      clock.advance(500)

      const [first, own] = core.state().sessions[0].tabs
      expect(first.panes).toHaveLength(1)
      expect(own.panes).toHaveLength(2)
      expect(own.hidden).toBe(true)
      expect(core.state().sessions[0].focusedTabId).toBe(first.id)
    })

    it("names the Session after its Tab's folder at once for Rename Session with no text, or with the text given", () => {
      const started = startWithWorkflows(
        '{ "workflow": { "tab": "current" } }',
        workflowWith('Name', { action: 'renameSession' }),
        workflowWith('Rename', { action: 'renameSession', text: 'blind {suffix}' })
      )
      const { core, shellHost, windowMessages, firstPane } = started
      shellHost.changeWorkingDirectory(firstPane, '/Users/me/blind')

      startWorkflow(core, 'Name')
      expect(core.state().sessions[0].name).toBe('blind')
      startWorkflow(core, 'Rename')
      answerWorkflowValue(core, 'review')

      expect(core.state().sessions[0].name).toBe('blind review')
      expect(paletteShows(core)).toBe(false)
      expect(toldWindows(windowMessages)).toEqual([])
    })

    it('takes any program\'s Program Title with tab.renameSuggestion all', () => {
      const { core, shellHost, clock } = startWithWorkflows(
        '{ "tab": { "renameSuggestion": "all" } }',
        workflowWith('Edit', { type: 'vim' }, { action: 'renameTab' })
      )

      startWorkflow(core, 'Edit')
      const pane = newestPane(core)
      shellHost.print(pane)
      clock.advance(500)
      shellHost.changeRunningProgram(pane, 'vim')
      shellHost.setTitle(pane, 'vim: notes.md')

      expect(core.state().sessions[0].tabs[1].title).toBe('vim: notes.md')
    })
  })

  describe('its own Tab', () => {
    it('stops once its Session closes, as its Panes then report no output to wait on', () => {
      const { core, shellHost, clock, windowMessages } = startWithWorkflows(
        undefined,
        workflowFile('Test', 'npm ci', 'npm test')
      )

      startWorkflow(core, 'Test')
      const pane = newestPane(core)
      shellHost.print(pane)
      clock.advance(500)
      runAppAction(core, 'closeSession')
      clock.advance(60_000)

      expect(shellHost.written.map(({ data }) => data)).toEqual(['npm ci\r'])
      expect(sentOfType(windowMessages, 'showBanner')).toEqual([])
    })
  })

  describe('New Workflow', () => {
    it('is offered with no Workflow file at all, and asks for a name', () => {
      const { core, effects, windowMessages } = startCore()
      const sessionId = core.state().currentSessionId

      chooseAction(core, 'New Workflow')

      expect(prompted(core, sessionId)).toEqual({ asks: workflowNamePrompt, text: '' })
      expect(toldWindows(windowMessages)).toEqual([])
      expect(effects).toEqual([])
    })

    it('creates the file named after the name in snake_case, with the name as typed, to be opened', () => {
      const { core, effects, sessionId } = startWithWorkflows(undefined)

      nameNewWorkflow(core, sessionId, 'PR review')

      expect(effects).toEqual([
        { type: 'createWorkflowFile', fileName: 'pr_review.jsonc', text: newWorkflowText('PR review') },
      ])
    })

    it('refuses a name that makes no file name, saying why', () => {
      const { core, effects, windowMessages, sessionId } = startWithWorkflows(undefined)

      nameNewWorkflow(core, sessionId, '!!!')

      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'showBanner', text: '!!! has no letter or digit to name its file after' } },
      ])
      expect(effects).toEqual([])
    })

    it("refuses a Workflow's name, ignoring case, whatever its file is called", () => {
      const { core, effects, windowMessages, sessionId } = startWithWorkflows(undefined, {
        fileName: 'reviews.jsonc',
        text: JSON.stringify({ name: 'PR Review', steps: [{ type: 'claude' }] }),
      })

      nameNewWorkflow(core, sessionId, 'pr review')

      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'showBanner', text: 'A Workflow named pr review exists already' } },
      ])
      expect(effects).toEqual([])
    })

    it('refuses a name two files share, though both are skipped', () => {
      const { core, effects, windowMessages, sessionId } = startWithWorkflows(
        undefined,
        { fileName: 'reviews.jsonc', text: JSON.stringify({ name: 'PR review', steps: [{ type: 'claude' }] }) },
        { fileName: 'more_reviews.jsonc', text: JSON.stringify({ name: 'PR Review', steps: [{ type: 'claude' }] }) }
      )

      nameNewWorkflow(core, sessionId, 'pr review')

      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'showBanner', text: 'A Workflow named pr review exists already' } },
      ])
      expect(effects).toEqual([])
    })

    it('refuses a name whose file is there already, even as an invalid file named in other case', () => {
      const { core, effects, windowMessages, sessionId } = startWithWorkflows(undefined, {
        fileName: 'PR_Review.jsonc',
        text: '{',
      })

      nameNewWorkflow(core, sessionId, 'PR review')

      expect(toldWindows(windowMessages)).toEqual([
        { sessionId, message: { type: 'showBanner', text: 'pr_review.jsonc exists already in the workflows folder' } },
      ])
      expect(effects).toEqual([])
    })
  })

  describe('Import Workflow', () => {
    it("is offered with no Workflow file at all, and asks for a file over the Current Session's window", () => {
      const { core, effects } = startCore()
      const sessionId = core.state().currentSessionId

      chooseAction(core, 'Import Workflow')

      expect(effects).toEqual([{ type: 'pickWorkflowImport', sessionId }])
    })

    const prReview = JSON.stringify({
      name: 'PR review',
      steps: [{ type: 'claude -n review-pr-{id} "/review pr {id} {extra?}"' }, { action: 'renameTab' }],
    })

    it("shows the picked file's Workflow in the Session's window: its name, and its Steps numbered, placeholders as written", () => {
      const { core, effects, windowMessages, sessionId } = startWithWorkflows(undefined)

      core.workflowImportPicked(sessionId, { fileName: 'review.jsonc', text: prReview })

      expect(importShown(core, sessionId)).toEqual({
        label: 'Import Workflow › PR review',
        panel: {
          type: 'workflow',
          fileName: 'pr_review.jsonc',
          steps: [
            { number: 1, kind: 'Type', text: 'claude -n review-pr-{id} "/review pr {id} {extra?}"' },
            { number: 2, kind: 'Action', text: 'Rename Tab' },
          ],
        },
      })
      expect(toldWindows(windowMessages)).toEqual([])
      expect(effects).toEqual([])
    })

    it("shows an Action Step's text after its action's label", () => {
      const { core, sessionId } = startWithWorkflows(undefined)
      const text = JSON.stringify({ name: 'Label', steps: [{ action: 'renameTab', text: 'review {id}' }] })

      core.workflowImportPicked(sessionId, { fileName: 'label.jsonc', text })

      expect(importShown(core, sessionId)?.panel).toEqual(
        expect.objectContaining({ steps: [{ number: 1, kind: 'Action', text: 'Rename Tab › review {id}' }] })
      )
    })

    it('refuses a Workflow whose name another has, ignoring case, saying why', () => {
      const { core, windowMessages, sessionId } = startWithWorkflows(undefined, {
        fileName: 'reviews.jsonc',
        text: JSON.stringify({ name: 'PR Review', steps: [{ type: 'claude' }] }),
      })

      core.workflowImportPicked(sessionId, { fileName: 'review.jsonc', text: prReview })

      expect(importShown(core, sessionId)).toEqual({
        label: 'Import Workflow › review.jsonc',
        panel: { type: 'refused', title: "Couldn't import review.jsonc", detail: 'A Workflow named PR review exists already.' },
      })
      expect(toldWindows(windowMessages)).toEqual([])
    })

    it('saving writes the Workflow file as picked, named after its Workflow, closing the Command Palette', () => {
      const { core, effects, sessionId } = startWithWorkflows(undefined)
      core.workflowImportPicked(sessionId, { fileName: 'review.jsonc', text: prReview })
      effects.length = 0

      enterInPalette(core)

      expect(effects).toEqual([{ type: 'writeWorkflowFile', fileName: 'pr_review.jsonc', text: prReview }])
      expect(paletteShows(core)).toBe(false)
    })

    it('dismissing the Command Palette cancels the Import, so nothing is saved', () => {
      const { core, effects, sessionId } = startWithWorkflows(undefined)
      core.workflowImportPicked(sessionId, { fileName: 'review.jsonc', text: prReview })
      effects.length = 0

      dismissPalette(core)
      enterInPalette(core)

      expect(effects).toEqual([])
    })

    it('Enter on a refused Import asks for another file, closing the Command Palette', () => {
      const { core, effects, sessionId } = startWithWorkflows(undefined)
      core.workflowImportPicked(sessionId, { fileName: 'notes.txt', text: 'Buy milk.' })
      effects.length = 0

      enterInPalette(core)

      expect(effects).toEqual([{ type: 'pickWorkflowImport', sessionId }])
      expect(paletteShows(core)).toBe(false)
    })

    it('saves nothing for a refused Import, nor for the one before it', () => {
      const { core, effects, sessionId } = startWithWorkflows(undefined)
      core.workflowImportPicked(sessionId, { fileName: 'review.jsonc', text: prReview })
      core.workflowImportPicked(sessionId, { fileName: 'notes.txt', text: 'Buy milk.' })
      effects.length = 0

      enterInPalette(core)

      expect(effects).toEqual([{ type: 'pickWorkflowImport', sessionId }])
    })
  })
})

describe('Check for Updates', () => {
  const devBuild: Build = { ...appBuild, dev: true }

  it('is offered by the Command Palette and the Menu Bar Icon, before quitting', () => {
    const { core } = startCore()

    expect(actionLabels(core).slice(-3)).toEqual(['Check for Updates', 'Quit Blind', 'Quit and End Shells'])
    expect(core.menuBar().actions.map((action) => action.label).slice(-3)).toEqual([
      'Check for Updates',
      'Quit Blind',
      'Quit and End Shells',
    ])
  })

  it('is offered by neither in a dev run', () => {
    const { core } = startCore(undefined, undefined, false, undefined, devBuild)

    expect(actionLabels(core)).not.toContain('Check for Updates')
    expect(core.menuBar().actions.map((action) => action.action)).not.toContain('checkForUpdates')
  })

  it('asks for the check, naming every Session running programs, Open and Closed, in cycle order', () => {
    const { core, shellHost, effects } = startCore(undefined, keepingWithoutNameOrRoot)
    const api = core.state().sessions[0].id
    renameSession(core, api, 'api')
    shellHost.changeRunningProgram(paneIdsIn(core, api)[0], 'vim')
    runAppAction(core, 'newSession')
    const web = core.state().sessions[1].id
    renameSession(core, web, 'web')
    shellHost.changeRunningProgram(paneIdsIn(core, web)[0], 'claude')
    runAppAction(core, 'closeSession')
    runAppAction(core, 'newSession')
    effects.length = 0

    chooseAction(core, 'Check for Updates')

    expect(effects).toEqual([
      {
        type: 'checkForUpdates',
        running: [
          { label: 'api', programs: [{ program: 'vim', count: 1 }] },
          { label: 'web', programs: [{ program: 'claude', count: 1 }] },
        ],
      },
    ])
  })

  it('asks for the check naming none when no program runs, also from the Menu Bar Icon', () => {
    const { core, effects } = startCore()

    core.menuBarActionChosen('checkForUpdates')

    expect(effects).toEqual([{ type: 'checkForUpdates' }])
  })

  it('has no shortcut by default, and takes one from the keyboard shortcuts file', () => {
    const { core, effects } = startCore()
    const sessionId = core.state().sessions[0].id

    expect(core.keyPressed(sessionId, press('u', 'KeyU', 'meta', 'alt'))).toBe(false)
    core.keyboardShortcutsChanged('{ "checkForUpdates": "Cmd+Alt+U" }')
    core.keyPressed(sessionId, press('u', 'KeyU', 'meta', 'alt'))

    expect(effects).toEqual([{ type: 'checkForUpdates' }])
  })

  it('does nothing in a dev run, even bound to a key', () => {
    const { core, effects } = startCore(undefined, undefined, false, undefined, devBuild)
    const sessionId = core.state().sessions[0].id
    core.keyboardShortcutsChanged('{ "checkForUpdates": "Cmd+Alt+U" }')

    core.keyPressed(sessionId, press('u', 'KeyU', 'meta', 'alt'))
    core.menuBarActionChosen('checkForUpdates')

    expect(effects).toEqual([])
  })

  it('shows the Banner Blind is up to date over the Current Session, once GitHub says so', () => {
    const { core, windowMessages } = startCore()
    const sessionId = core.state().currentSessionId!
    chooseAction(core, 'Check for Updates')

    core.upToDate()

    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'showBanner', text: 'Blind is up to date' } }])
  })

  it('shows the app first when it was hidden meanwhile, as when checking from the Menu Bar Icon', () => {
    const { core, effects, windowMessages } = startCore()
    const sessionId = core.state().currentSessionId!
    core.hotkeyPressed()
    core.menuBarActionChosen('checkForUpdates')
    effects.length = 0

    core.upToDate()

    expect(effects).toEqual([{ type: 'showApp', sessionId }])
    expect(toldWindows(windowMessages)).toEqual([{ sessionId, message: { type: 'showBanner', text: 'Blind is up to date' } }])
  })

  describe('installing the Update', () => {
    // The Shell of the update Tab typing its command, as the running Build's own install script runs it, exiting once
    // it succeeds.
    const installCommand =
      `/bin/bash '${updateScript}' '1.0.0' '45e9d74b1c0a8f3e2d6b9a7c5e4f3d2c1b0a9e8f' && exit\r`

    it('opens a new Tab in the Current Session as the Current Tab, and types the install script into it once its Shell is idle and quiet', () => {
      const { core, shellHost, clock } = startCore()
      runAppAction(core, 'newSession')
      const sessionId = core.state().currentSessionId!
      chooseAction(core, 'Check for Updates')

      core.installUpdate()

      const session = core.state().sessions.find((candidate) => candidate.id === sessionId)!
      expect(session.tabs).toHaveLength(2)
      expect(session.focusedTabId).toBe(session.tabs[1].id)
      const pane = session.tabs[1].panes[0].id
      expect(shellHost.written).toEqual([])
      shellHost.print(pane)
      clock.advance(500)
      expect(shellHost.written).toEqual([{ paneId: pane, data: installCommand }])
    })

    // A core whose update Tab, in Session `web`, is a Hidden Tab, with Session `api` the Current Session.
    function startInstalling () {
      const started = startCore()
      const { core } = started
      const api = core.state().currentSessionId!
      renameSession(core, api, 'api')
      runAppAction(core, 'newSession')
      const web = core.state().currentSessionId!
      renameSession(core, web, 'web')
      chooseAction(core, 'Check for Updates')
      core.installUpdate()
      const updateTab = focusedTabId(core)
      runAppAction(core, 'hideTab')
      chooseSession(core, api)
      started.effects.length = 0
      started.windowMessages.length = 0
      return { ...started, api, web, updateTab }
    }

    const alreadyInstalling = { type: 'showBanner', text: 'An Update is already being installed' }

    it('while the update Tab is open, makes it the Current Tab and says an Update is already being installed, checking nothing', () => {
      const { core, effects, windowMessages, web, updateTab } = startInstalling()

      chooseAction(core, 'Check for Updates')

      expect(effects).toEqual([{ type: 'showSession', sessionId: web }])
      expect(core.state().currentSessionId).toBe(web)
      expect(focusedTabId(core)).toBe(updateTab)
      expect(toldWindows(windowMessages)).toEqual([{ sessionId: web, message: alreadyInstalling }])
    })

    it('knows the update Tab again after the app restarts, its Shell still running', () => {
      const { core, stateStore, web, updateTab } = startInstalling()
      const updatePane = core.state().sessions[1].tabs.find((tab) => tab.id === updateTab)!.panes[0].id
      const fromBefore = idsIn(core.state()).filter((id) => id.startsWith('pane-')).map((paneId) => ({ paneId, missed: [] }))
      core.quitConfirmed()

      const relaunched = startCore(stateStore, undefined, false, { fromBefore })
      relaunched.effects.length = 0
      relaunched.core.menuBarActionChosen('checkForUpdates')

      expect(relaunched.effects).toEqual([{ type: 'showSession', sessionId: web }])
      expect(focusedTabId(relaunched.core)).toBe(updateTab)
      expect(relaunched.core.state().sessions[1].tabs.find((tab) => tab.id === updateTab)!.panes[0].id).toBe(updatePane)
    })

    it('checks again once the update Tab has a fresh Shell, as after quitting ended the Shells', () => {
      const { core, stateStore } = startInstalling()
      core.quitConfirmed({ endShells: true })

      const relaunched = startCore(stateStore)
      relaunched.effects.length = 0
      relaunched.core.menuBarActionChosen('checkForUpdates')

      expect(relaunched.effects).toEqual([{ type: 'checkForUpdates' }])
    })

    it('stays the update Tab while its Session is closed, its Shell running on', () => {
      const { core, effects, web, updateTab } = startInstalling()
      chooseSession(core, web)
      runAppAction(core, 'closeSession')
      effects.length = 0

      chooseAction(core, 'Check for Updates')

      expect(effects).not.toContainEqual({ type: 'checkForUpdates' })
      expect(core.state().currentSessionId).toBe(web)
      expect(focusedTabId(core)).toBe(updateTab)
    })

    it('checks again once every Shell was lost, the update Tab with them', () => {
      const { core, shellHost, effects } = startInstalling()
      shellHost.lose()
      effects.length = 0

      chooseAction(core, 'Check for Updates')

      expect(effects).toEqual([{ type: 'checkForUpdates' }])
    })

    it('with no Open Session, opens a new Session whose only Tab is the update Tab, showing the app', () => {
      const { core, shellHost, clock, effects } = startCore(undefined, keepingWithoutNameOrRoot)
      runAppAction(core, 'closeSession')
      effects.length = 0

      core.installUpdate()

      const session = core.state().sessions.find((candidate) => candidate.id === core.state().currentSessionId)!
      expect(session.status).toBe('open')
      expect(session.tabs).toHaveLength(1)
      expect(effects).toEqual([{ type: 'showApp', sessionId: session.id }])
      const pane = session.tabs[0].panes[0].id
      shellHost.print(pane)
      clock.advance(500)
      expect(shellHost.written).toEqual([{ paneId: pane, data: installCommand }])
    })

    it('checks again once the update Tab has closed', () => {
      const { core, shellHost, effects, updateTab } = startInstalling()
      const updatePane = core.state().sessions[1].tabs.find((tab) => tab.id === updateTab)!.panes[0].id

      shellHost.exit(updatePane)
      chooseAction(core, 'Check for Updates')

      expect(effects).toEqual([{ type: 'checkForUpdates' }])
    })
  })
})

// Runs the app action the Command Palette offers under `label`.
function chooseAction (core: ReturnType<typeof startCore>['core'], label: string) {
  const action = searchPalette(core, '').find((row) => typeOfRow(row) === 'action' && row.label === label)
  if (!action) throw new Error(`No app action is labelled ${label}`)
  choosePaletteResult(core, action)
}

// Chooses the Theme by its name in the Command Palette listing the Themes, opening it first if it lists none.
function chooseTheme (core: ReturnType<typeof startCore>['core'], name: string) {
  choosePaletteResult(core, themeRow(core, name))
}

// The row of the Theme by its name, in the Command Palette listing the Themes, opened first if it lists none.
function themeRow (core: Core, name: string) {
  return pickerRow(core, 'Theme', searchThemes, name)
}

// The result type a row was drawn from, by its kind, e.g. `tab` for `Current Tab`, or `settingNotice` for a notice.
function typeOfRow (row: PaletteRow) {
  if (row.notice) return 'settingNotice'
  const kind = row.kind.replace(/^Current /, '')
  const types: Record<string, string> = { 'Menu Bar Icon': 'menuBarIcon', 'Activity Sound': 'activitySound', Value: 'settingValue' }
  return types[kind] ?? kind.toLowerCase()
}

// A row the Command Palette draws, with nothing marked but what's given.
function paletteRow (fields: Partial<PaletteRow>): PaletteRow {
  return {
    label: '',
    detail: '',
    kind: '',
    activity: false,
    inEffect: false,
    current: false,
    notice: false,
    hiddenTab: false,
    parent: false,
    ...fields,
  }
}

// Each row as the type of its result and its label, e.g. `tab vim`.
function summarize (rows: PaletteRow[]) {
  return rows.map((row) => `${typeOfRow(row)} ${row.label}`)
}

// The rows marked as the choice in effect, summarized.
function inEffect (rows: PaletteRow[]) {
  return summarize(rows.filter((row) => row.inEffect))
}

// Each row as its level in the nested view, or else the field asked for, then its type and its label, e.g.
// `2 pane vim`, or `Ⓟ pane vim` for its kind's marker; `-` for a row without the field.
function outline (rows: PaletteRow[], field: 'level' | 'marker' = 'level') {
  return rows.map((row) => `${row[field] ?? '-'} ${typeOfRow(row)} ${row.label}`)
}

// The effects of one type, in the order they were emitted.
function effectsOfType (effects: unknown[], type: Effect['type']) {
  return effects.filter((effect) => (effect as Effect).type === type)
}
