import { spawn } from 'node:child_process'
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  Notification,
  powerMonitor,
  screen,
  shell,
  type WebContents,
} from 'electron'
import type { ProgramStatusReport } from '../core/attention'
import { blurDismissal, blurIssueUrl, shouldWarnBlurUnavailable } from '../core/blur-warning'
import { type ActivitySound, type MenuBarIcon, minimumBlurRadius } from '../core/config'
import { createCore, type Effect, type PaletteResult } from '../core/core'
import { isSessionCycleKey } from '../core/key-bindings'
import { defaultPalettePosition } from '../core/palette-position'
import type { PaneId, SessionId } from '../core/state'
import type { ThemeSource } from '../core/theme-import'
import { build } from '../shared/build'
import { channels, type PalettePrompt, type SessionView, type TerminalSize, type WindowSettings } from '../shared/ipc'
import { listInProse, programLabel, type QuitPrompt, quitPromptText, quitSessionLine } from '../shared/quit-prompt'
import { createActivitySoundPlayer } from './activity-sound'
import { applicationMenuTemplate } from './application-menu'
import { createBlurWarningFile } from './blur-warning-file'
import { type ConfigFile, type ConfigRead, createKeyboardShortcutsFile, createSettingsFile } from './config-file'
import { fadeWindow } from './fade'
import { createFileStateStore } from './file-state-store'
import { loadKeyboard } from './keyboard'
import { createMenuBarIcon } from './menu-bar-icon'
import { createBlindSpotShellHost } from './blind-spot-shell-host'
import { createPalettePositionFile } from './palette-position-file'
import { createThemeFiles, readThemeSource } from './theme-files'
import { createWorkflowFiles } from './workflow-files'
import { loadWindowEffects } from './window-effects'

// The installed app's Hotkey is F12; running from the repo uses F7, so both can run side by side.
const hotkey = app.isPackaged ? 'F12' : 'F7'

// Running from the repo keeps its data and config apart from the installed app's, so trying a change never touches the
// installed app's Sessions or settings. Electron's own files go with the data, set before the app is ready, as Electron
// requires; the installed app keeps Electron's default.
const dataDirectory = join(app.getPath('appData'), app.isPackaged ? 'Blind' : 'Blind Dev')
const configDirectory = join(homedir(), '.config', app.isPackaged ? 'blind' : 'blind-dev')
if (!app.isPackaged) app.setPath('userData', dataDirectory)
// One copy of Blind runs per data folder: two would share one Blind Spot and push each other off it, ending the Shells
// each time. Electron keys the lock to the data folder, so it's taken once that is set; a copy that doesn't get it quits
// before it reaches Blind Spot, and the copy running shows the app.
const holdsSingleCopyLock = app.requestSingleInstanceLock()
if (!holdsSingleCopyLock) app.quit()
// Where Blind Spot listens for the app, and keeps what it keeps for the next app while none is there; each app,
// installed or run from the repo, has its own.
const blindSpotSocket = join(dataDirectory, 'blind-spot.sock')
const blindSpotKept = join(dataDirectory, 'blind-spot-kept.json')

// How long quitting waits for the windows' terminals to report their scrollback.
const scrollbackFlushTimeoutMilliseconds = 1_000

// Written in full in one fixed form, e.g. `10 Nov 2026, 17:21`, whatever the system's locale.
const savedAtFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

// Separates a restored Pane's saved scrollback from its fresh Shell, dimmed, with when the Pane last showed output.
function restoredMarker (savedAt: number) {
  return `\x1b[2m── Restored · ${savedAtFormat.format(savedAt)} ──\x1b[0m`
}

// Blind Spot runs from a copy of the app's own executable run as Node, named so Activity Monitor shows it as Blind Spot:
// the installed app carries one next to its own; running from the repo makes one next to Electron's.
function blindSpotExecutable () {
  if (app.isPackaged) return join(dirname(process.execPath), 'Blind Spot')
  const copy = join(dirname(process.execPath), 'Blind Dev Spot')
  if (!existsSync(copy)) {
    copyFileSync(process.execPath, copy)
    chmodSync(copy, 0o755)
  }
  return copy
}

// Detached, so it outlives the app, with its own output kept in a log next to the app's data.
function launchBlindSpot () {
  mkdirSync(dataDirectory, { recursive: true })
  const log = openSync(join(dataDirectory, 'blind-spot.log'), 'a')
  spawn(blindSpotExecutable(), [join(import.meta.dirname, 'blind-spot.js'), blindSpotSocket, blindSpotKept], {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    cwd: homedir(),
  }).unref()
  closeSync(log)
}

app.whenReady().then(async () => {
  if (!holdsSingleCopyLock) return
  // Keeps the app out of the Dock and Cmd+Tab.
  app.setActivationPolicy('accessory')
  // In place of Electron's default menu, whose Reload, zoom, Minimize and full screen keys would otherwise work.
  Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenuTemplate({ developerTools: !app.isPackaged })))

  // The Shells run in Blind Spot, so they outlive the app. A windowless Pane's headless terminal reports to the core as
  // an attached Pane's window does.
  const shellHost = createBlindSpotShellHost({
    socketPath: blindSpotSocket,
    launch: launchBlindSpot,
    loginShell: process.env.SHELL || userInfo().shell || '/bin/zsh',
    scrollbackLines: () => core.settings().pane.scrollbackLines,
    onQuit: () => core.settings().shell.onQuit,
    restoredOutput: (paneId) => restoredOutput(paneId),
    windowlessReports: {
      notification: (paneId) => core.notificationReceived(paneId),
      programStatus: (paneId, report) => core.programStatusReported(paneId, report),
      scrollback: (paneId, scrollback) => core.scrollbackChanged(paneId, scrollback),
    },
  })
  const core = createCore({
    shellHost,
    stateStore: createFileStateStore(dataDirectory),
    clock: {
      now: () => Date.now(),
      after: (milliseconds, callback) => {
        const timer = setTimeout(callback, milliseconds)
        return () => clearTimeout(timer)
      },
    },
    homeDirectory: homedir(),
    build,
  })
  const settingsFile = createSettingsFile(configDirectory)
  const keyboardShortcutsFile = createKeyboardShortcutsFile(configDirectory)
  const themeFiles = createThemeFiles(join(configDirectory, 'themes'))
  const workflowFiles = createWorkflowFiles(join(configDirectory, 'workflows'))
  const windows = new Map<SessionId, BrowserWindow>()
  // The installed app carries the native addon outside its archive.
  const windowEffects = loadWindowEffects(
    app.isPackaged
      ? join(process.resourcesPath, 'native', 'window_effects.node')
      : join(app.getAppPath(), 'native', 'build', 'Release', 'window_effects.node')
  )
  const keyboard = loadKeyboard(
    app.isPackaged
      ? join(process.resourcesPath, 'native', 'keyboard.node')
      : join(app.getAppPath(), 'native', 'build', 'Release', 'keyboard.node')
  )
  // Caught before any window's key events, so a macOS shortcut on the same key, which Chromium keeps from them, can't
  // take it.
  keyboard.watchSessionCycleKey((backwards) => core.sessionCycleKeyPressed({ backwards }))
  const blurWarningFile = createBlurWarningFile(dataDirectory)
  let blurWarnedThisLaunch = false
  const palettePositionFile = createPalettePositionFile(dataDirectory)
  const activitySoundPlayer = createActivitySoundPlayer()

  // Blind shows only on the primary display, filling its work area, which can change after a window was made: another
  // display becomes primary, or the resolution or the Dock changes.
  function fitToPrimaryDisplay (window: BrowserWindow) {
    if (!window.isDestroyed()) window.setBounds(screen.getPrimaryDisplay().workArea)
  }

  // Every window is fitted again when displays change, hidden ones too, so a Session's Panes already have their new size
  // when cycling swaps it in. A display unplugged while Blind is shown leaves the remaining primary display to fill.
  function fitAllWindows () {
    windows.forEach(fitToPrimaryDisplay)
  }

  // Blind becomes the active app while shown, like iTerm2's hotkey window, so switching to any other app is a focus loss.
  function showWindow (window: BrowserWindow) {
    app.show()
    fitToPrimaryDisplay(window)
    if (!window.isVisible()) {
      window.setOpacity(0)
      window.show()
    }
    app.focus({ steal: true })
    window.focus()
    fadeWindow(window, 1)
  }

  // Hiding the app hands focus back to the app that was active before.
  function hideWindow (window: BrowserWindow) {
    fadeWindow(window, 0, () => {
      window.hide()
      app.hide()
    })
  }

  // Shows the Session's window at once and hides the one it replaces, with no fade.
  function swapToWindow (sessionId: SessionId) {
    const window = windowFor(sessionId)
    fitToPrimaryDisplay(window)
    window.setOpacity(1)
    window.show()
    window.focus()
    for (const other of windows.values()) {
      if (other !== window && other.isVisible()) other.hide()
    }
  }

  // A window cycling has just made for the Session is still loading, so the banner waits for its page, and is dropped
  // if another press has swapped the window out by then.
  function showSessionBanner (sessionId: SessionId) {
    const window = windows.get(sessionId)
    const label = core.shortSessionLabel(sessionId)
    if (!window || label === undefined) return
    const send = () => {
      if (!window.isDestroyed() && window.isVisible()) window.webContents.send(channels.showSessionBanner, label)
    }
    if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send)
    else send()
  }

  // With no window left on screen, e.g. once the last Open Session's window closed, there's nothing to fade.
  function hideApp () {
    const visible = [...windows.values()].filter((window) => window.isVisible())
    if (visible.length === 0) app.hide()
    visible.forEach(hideWindow)
  }

  // The Panes each window's terminals are attached to, windowless once the window closes or its page is gone.
  const attachedPanes = new Map<WebContents, Map<PaneId, (data: string) => void>>()

  function attachedTo (page: WebContents) {
    let panes = attachedPanes.get(page)
    if (panes) return panes
    panes = new Map()
    attachedPanes.set(page, panes)
    page.once('destroyed', () => {
      for (const [paneId, onData] of attachedPanes.get(page)!) shellHost.windowClosed(paneId, onData)
      attachedPanes.delete(page)
    })
    return panes
  }

  // A restored Pane's terminal gets its saved scrollback first, with no colour or style left over from it. The line the
  // cursor was on, usually the old Shell's idle prompt, gives way to a dim marker, and the fresh Shell's output follows.
  // Its headless terminal starts from the same.
  function restoredOutput (paneId: PaneId) {
    const scrollback = core.scrollback(paneId)
    return scrollback && `${scrollback.text}\x1b[0m\r\x1b[2K${restoredMarker(scrollback.savedAt)}\r\n`
  }

  // Hidden and closed at once. Its Panes whose Shells run on are windowless from now, so a Session reopened before the
  // window is gone gets their headless terminals' replay; their latest scrollback, which a Closed Session keeps, comes
  // from those.
  function closeWindow (sessionId: SessionId) {
    const window = windows.get(sessionId)
    windows.delete(sessionId)
    if (!window) return
    const panes = attachedPanes.get(window.webContents)
    for (const [paneId, onData] of panes ?? []) shellHost.windowClosed(paneId, onData)
    panes?.clear()
    window.hide()
    window.close()
  }

  core.onEffect((effect) => {
    if (effect.type === 'closeWindow') closeWindow(effect.sessionId)
    if (effect.type === 'showApp') showWindow(windowFor(effect.sessionId))
    if (effect.type === 'openPalette') windows.get(effect.sessionId)?.webContents.send(channels.openPalette)
    if (effect.type === 'toggleActivitySidebar') {
      windows.get(effect.sessionId)?.webContents.send(channels.toggleActivitySidebar)
    }
    if (effect.type === 'hideApp') hideApp()
    if (effect.type === 'showSession') swapToWindow(effect.sessionId)
    if (effect.type === 'showSessionBanner') showSessionBanner(effect.sessionId)
    if (effect.type === 'showSessionSwitcher') {
      windows.get(effect.sessionId)?.webContents.send(channels.showSessionSwitcher, effect.view)
    }
    if (effect.type === 'hideSessionSwitcher') {
      windows.get(effect.sessionId)?.webContents.send(channels.hideSessionSwitcher)
    }
    if (effect.type === 'closePalette') windows.get(effect.sessionId)?.webContents.send(channels.closePalette)
    if (effect.type === 'confirmQuit') confirmQuit(effect)
    if (effect.type === 'saveForQuit') quitUnasked(effect)
    if (effect.type === 'shellsLost') shellsLost()
    if (effect.type === 'confirmDelete') confirmDelete(effect)
    if (effect.type === 'confirmClosePane') confirmClosePane(effect)
    if (
      effect.type === 'askSessionName' ||
      effect.type === 'askTabTitle' ||
      effect.type === 'askWorkflowValue' ||
      effect.type === 'askWorkflowName'
    ) {
      windows.get(effect.sessionId)?.webContents.send(channels.promptPalette, effect)
    }
    if (effect.type === 'openSettingsFile') openFile(settingsFile)
    if (effect.type === 'openKeyboardShortcutsFile') openFile(keyboardShortcutsFile)
    if (effect.type === 'pickSetting') windows.get(effect.sessionId)?.webContents.send(channels.pickSetting)
    if (effect.type === 'settingsRejected') {
      notify('Some settings were rejected', `${effect.settings.join(', ')} in settings.jsonc use their defaults.`)
    }
    if (effect.type === 'settingsUnreadable') {
      notify(
        "Settings couldn't be read",
        "settings.jsonc couldn't be read as JSON with comments; settings are unchanged. Fix it with Open Settings (JSON)."
      )
    }
    if (effect.type === 'keyboardShortcutsRejected') {
      notify(
        'Some keyboard shortcuts were rejected',
        `${effect.actions.join(', ')} in keyboard-shortcuts.jsonc use their defaults.`
      )
    }
    if (effect.type === 'keyboardShortcutsUnreadable') {
      notify(
        "Keyboard shortcuts couldn't be read",
        "keyboard-shortcuts.jsonc couldn't be read as JSON with comments; keyboard shortcuts are unchanged. Fix it with Open Keyboard Shortcuts (JSON)."
      )
    }
    if (effect.type === 'applyTheme') windows.forEach(sendTheme)
    if (effect.type === 'writeSettings') writeSettings(effect.text)
    if (effect.type === 'pickTheme') windows.get(effect.sessionId)?.webContents.send(channels.pickTheme)
    if (effect.type === 'applyMenuBarIcon') menuBarIcon.show(effect.icon)
    if (effect.type === 'pickMenuBarIcon') {
      windows.get(effect.sessionId)?.webContents.send(channels.pickMenuBarIcon, core.menuBarIcon())
    }
    if (effect.type === 'playActivitySound') activitySoundPlayer.play(effect.sound)
    if (effect.type === 'pickActivitySound') {
      windows.get(effect.sessionId)?.webContents.send(channels.pickActivitySound, core.settings().activity.sound)
    }
    if (effect.type === 'pickBuild') windows.get(effect.sessionId)?.webContents.send(channels.pickBuild)
    if (effect.type === 'pickThemeImport') {
      pickFileToImport(effect.sessionId, 'Import Theme', (source) => core.themeImportPicked(effect.sessionId, source))
    }
    if (effect.type === 'showThemeImport') {
      windows.get(effect.sessionId)?.webContents.send(channels.showThemeImport, effect.themeImport)
    }
    if (effect.type === 'writeThemeFile') {
      const saved = themeFiles.write(effect.fileName, effect.text)
      if (!saved.written) notify(`Couldn't save ${effect.fileName}`, saved.reason)
    }
    if (effect.type === 'themesRejected') {
      // A file named alone was skipped; a field rejected in a file takes the Default Theme's value.
      const rejected = effect.rejected.join(', ')
      notify('Some Themes were rejected', `Files skipped or fields given the Default Theme's values: ${rejected}.`)
    }
    if (effect.type === 'quit') {
      savedForQuit = true
      app.quit()
    }
    if (effect.type === 'findInPane') windows.get(effect.sessionId)?.webContents.send(channels.findInPane, effect.paneId)
    // The Pane's headless terminal in Blind Spot clears its screen too, so a window reopened onto the Shell shows it so.
    if (effect.type === 'clearScreen') {
      windows.get(effect.sessionId)?.webContents.send(channels.clearScreen, effect.paneId)
      shellHost.clearScreen(effect.paneId)
    }
    if (effect.type === 'copy') windows.get(effect.sessionId)?.webContents.send(channels.copy)
    // The clipboard is read asynchronously; a window that closed meanwhile gets nothing.
    if (effect.type === 'paste') {
      clipboard.readText().then((text) => windows.get(effect.sessionId)?.webContents.send(channels.paste, text))
    }
    if (effect.type === 'copyToClipboard') {
      clipboard.writeText(effect.text)
      windows.get(effect.sessionId)?.webContents.send(channels.showCopyBanner)
    }
    if (effect.type === 'resetPalettePosition') {
      palettePositionFile.clear()
      windows.forEach(sendPalettePosition)
    }
    if (effect.type === 'pickWorkflow') windows.get(effect.sessionId)?.webContents.send(channels.pickWorkflow)
    if (effect.type === 'workflowsRejected') {
      notify('Some Workflows were rejected', `Files skipped: ${effect.rejected.join(', ')}.`)
    }
    if (effect.type === 'confirmWorkflow') confirmWorkflow(effect)
    if (effect.type === 'workflowStopped') {
      const text = `${effect.workflow} stopped at Step ${effect.step}`
      windows.get(effect.sessionId)?.webContents.send(channels.showBanner, text)
    }
    if (effect.type === 'createWorkflowFile') createWorkflowFile(effect)
    if (effect.type === 'workflowNotCreated') {
      windows.get(effect.sessionId)?.webContents.send(channels.showBanner, workflowNotCreatedText(effect))
    }
    if (effect.type === 'pickWorkflowImport') {
      pickFileToImport(effect.sessionId, 'Import Workflow', (source) =>
        core.workflowImportPicked(effect.sessionId, source)
      )
    }
    if (effect.type === 'showWorkflowImport') {
      windows.get(effect.sessionId)?.webContents.send(channels.showWorkflowImport, effect.workflowImport)
    }
    if (effect.type === 'writeWorkflowFile') writeWorkflowFile(effect)
  })

  // The schema is written too, in case the folder went since launch, so the new file's `$schema` finds it. A file that
  // couldn't be written, e.g. one made meanwhile by that name, is told in a notification giving why, and not opened.
  function createWorkflowFile ({ fileName, text }: Extract<Effect, { type: 'createWorkflowFile' }>) {
    const created = workflowFiles.write(fileName, text)
    if (!created.written) {
      notify(`Couldn't create ${fileName}`, created.reason)
      return
    }
    workflowFiles.writeSchema()
    openForEditing(join(workflowFiles.directory, fileName))
  }

  function workflowNotCreatedText (effect: Extract<Effect, { type: 'workflowNotCreated' }>) {
    if (effect.reason === 'noFileName') return `${effect.name} has no letter or digit to name its file after`
    if (effect.reason === 'nameTaken') return `A Workflow named ${effect.name} exists already`
    return `${effect.fileName} exists already in the workflows folder`
  }

  // Each window's terminals keep what the lost Shells printed, marked off from the fresh Shell's output as a restored
  // Pane's is, and follow the fresh Shell the core has started.
  function shellsLost () {
    notify('The Shells ended unexpectedly', 'Every Pane keeps its output, and the Open Sessions have fresh Shells.')
    for (const panes of attachedPanes.values()) {
      for (const [paneId, onData] of panes) {
        onData(`\x1b[0m\r\n${restoredMarker(Date.now())}\r\n`)
        shellHost.attach(paneId, onData)
      }
    }
  }

  // A system notification, seen even while Blind is hidden behind the editor a file was saved from.
  function notify (title: string, body: string) {
    new Notification({ title, body }).show()
  }

  // Attached to the Session's window, so the file picker shows above the floating panel. Any file can be picked, since
  // Ghostty's theme files have no extension; one that isn't a theme, or a Workflow file, is refused once read, as a
  // Theme's source is read: up to 1 MB. Cancelling does nothing.
  async function pickFileToImport (sessionId: SessionId, title: string, picked: (source: ThemeSource) => void) {
    const window = windows.get(sessionId)
    if (!window) return
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title,
      buttonLabel: 'Import',
      properties: ['openFile'],
    })
    if (canceled || filePaths.length === 0 || window.isDestroyed()) return
    picked(readThemeSource(filePaths[0]))
  }

  // The schema is written too, as for a new Workflow file, so a file naming `./workflow.schema.json` finds it. A file
  // that couldn't be written is told in a notification giving why.
  function writeWorkflowFile ({ fileName, text }: Extract<Effect, { type: 'writeWorkflowFile' }>) {
    const saved = workflowFiles.write(fileName, text)
    if (!saved.written) {
      notify(`Couldn't save ${fileName}`, saved.reason)
      return
    }
    workflowFiles.writeSchema()
  }

  function openFile (file: ConfigFile) {
    file.createIfMissing()
    openForEditing(file.path)
  }

  // The settings the core wrote are applied as a save by hand is, since the file's watch takes them as read. A file that
  // couldn't be written is told in a notification giving why, and the settings go back to the file as it is.
  function writeSettings (text: string) {
    const saved = settingsFile.write(text)
    if (saved.written) return applySettings()
    notify("Couldn't save settings.jsonc", saved.reason)
    const read = settingsFile.read()
    if (read.readable) core.settingsNotSaved(read.text)
    else core.settingsUnreadable()
  }

  // With no app set to open `.jsonc` files, the file is shown in Finder instead.
  async function openForEditing (path: string) {
    const failure = await shell.openPath(path)
    if (failure) shell.showItemInFolder(path)
  }

  // Set once everything is saved, letting the next quit through.
  let savedForQuit = false
  // Set from the confirmation dialog appearing until the quit is cancelled or saved, so a second quit doesn't ask again.
  let quitInProgress = false
  // Set while the dialog is up for a restart, or for a quit that a restart was asked for during, so that confirming it
  // starts Blind again.
  let restartOnQuit = false
  // Set once saving for a quit has begun, so that ways of quitting that meet, e.g. SIGTERM while the dialog is up, save
  // and quit once.
  let saving = false
  // Each window waiting to report its scrollback, by its page.
  const scrollbackFlushes = new Map<WebContents, () => void>()

  // Asks the windows' terminals, every window's by default, for their latest scrollback, waiting a bounded time for the
  // answers.
  function flushScrollback (targets = [...windows.values()]) {
    const pages = targets.filter((window) => !window.isDestroyed()).map((window) => window.webContents)
    return Promise.all(
      pages.map(
        (page) =>
          new Promise<void>((resolve) => {
            const timer = setTimeout(done, scrollbackFlushTimeoutMilliseconds)
            function done () {
              clearTimeout(timer)
              scrollbackFlushes.delete(page)
              resolve()
            }
            scrollbackFlushes.set(page, done)
            page.send(channels.flushScrollback)
          })
      )
    )
  }

  // Attached to the visible window, if any, so the dialog shows above the floating panel. With none, e.g. when quit
  // from outside while hidden, the app comes forward to show it. Answers with the chosen button's index and whether the
  // checkbox, if any, was ticked.
  async function ask (options: Electron.MessageBoxOptions) {
    const parent = [...windows.values()].find((window) => window.isVisible())
    if (!parent) app.focus({ steal: true })
    return parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
  }

  // Saves and quits, taking the terminals' latest scrollback first unless told not to wait for it. The Shells end as
  // `endShells` says, or else as the shell.onQuit setting does.
  async function saveAndQuit ({ waitForScrollback, endShells }: { waitForScrollback: boolean; endShells?: boolean }) {
    if (savedForQuit || saving) return
    saving = true
    if (waitForScrollback) await Promise.all([flushScrollback(), shellHost.reportWindowlessScrollback()])
    core.quitConfirmed(endShells === undefined ? undefined : { endShells })
  }

  // The page asking whether to quit, and how its answer is taken.
  let quitQuestion: { page: WebContents; answer: (confirmed: boolean) => void } | undefined

  // Over the Current Session's window, which the core has shown. A page gone before it answers has cancelled. With no
  // Open Session there's no window to ask in, so an alert asks instead.
  function askQuit (asked: QuitPrompt) {
    const sessionId = core.state().currentSessionId
    if (sessionId === undefined) return askQuitInAlert(asked)
    const page = windowFor(sessionId).webContents
    return new Promise<boolean>((resolve) => {
      const cancel = () => quitQuestion?.answer(false)
      quitQuestion = {
        page,
        answer: (confirmed) => {
          quitQuestion = undefined
          page.off('destroyed', cancel)
          resolve(confirmed)
        },
      }
      page.once('destroyed', cancel)
      if (page.isLoading()) page.once('did-finish-load', () => page.send(channels.askQuit, asked))
      else page.send(channels.askQuit, asked)
    })
  }

  async function askQuitInAlert (asked: QuitPrompt) {
    const { title, detail, lists, confirm } = quitPromptText(asked)
    const listed = lists.map(
      ({ heading, sessions }) =>
        `\n\n${heading ? `${heading}:\n` : ''}${sessions.map((session) => `• ${quitSessionLine(session)}`).join('\n')}`
    )
    const { response } = await ask({
      type: 'question',
      message: title,
      detail: detail + listed.join(''),
      buttons: [confirm, 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    })
    return response === 0
  }

  // A quit that needs no confirmation, unless one is up already, which answers for it.
  function quitUnasked ({ endShells }: Extract<Effect, { type: 'saveForQuit' }>) {
    if (quitInProgress) return
    quitInProgress = true
    saveAndQuit({ waitForScrollback: true, endShells: endShells === true })
  }

  // A restart starts Blind again once it has quit, from the copy now in its place, e.g. one just installed; cancelled,
  // nothing of it is left to happen later.
  async function confirmQuit (effect: Extract<Effect, { type: 'confirmQuit' }>) {
    if (quitInProgress) {
      restartOnQuit ||= effect.restart === true
      return
    }
    quitInProgress = true
    restartOnQuit = effect.restart === true
    if (!(await askQuit(effect))) {
      quitInProgress = false
      restartOnQuit = false
      return
    }
    if (restartOnQuit) app.relaunch()
    await saveAndQuit({ waitForScrollback: true, endShells: effect.endShells === true })
  }

  // Like the quit confirmation, Return accepts and Escape cancels.
  async function confirmDelete ({ sessionId, programs }: Extract<Effect, { type: 'confirmDelete' }>) {
    const label = core.sessionLabel(sessionId)
    if (label === undefined) return
    const ending = programs ? `, ending ${listInProse(programs.map(programLabel))}` : ''
    const { response } = await ask({
      type: 'warning',
      message: `Delete ${label}?`,
      detail: `Its Shells stop${ending}, and its Tabs, Panes and scrollback are removed for good.`,
      buttons: ['Delete', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) core.deleteConfirmed(sessionId)
  }

  // Like the delete confirmation, Return closes and Escape cancels.
  async function confirmClosePane ({ paneId, program }: Extract<Effect, { type: 'confirmClosePane' }>) {
    const { response } = await ask({
      type: 'warning',
      message: 'Close Pane?',
      detail: `It ends ${program}.`,
      buttons: ['Close', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) core.closePaneConfirmed(paneId)
  }

  // Like the close confirmation, Return runs and Escape cancels.
  async function confirmWorkflow ({ workflow, program }: Extract<Effect, { type: 'confirmWorkflow' }>) {
    const { response } = await ask({
      type: 'warning',
      message: `Run ${workflow} here?`,
      detail: `The Current Pane runs ${program}, which its Steps will type into.`,
      buttons: ['Run', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) core.workflowConfirmed()
  }

  // Blurs what's behind a Session window as the settings say, through the native addon. `none` sets the lightest blur
  // rather than none at all, so that `blur` can come back. Only a visible window: macOS makes a window's backing only
  // once it is first shown, and a window's blur is set again each time it shows.
  function applyBackgroundEffect (window: BrowserWindow) {
    if (window.isDestroyed() || !window.isVisible()) return
    const { effect, blurRadius } = core.settings().background
    windowEffects.setBlurRadius(window, effect === 'blur' ? blurRadius : minimumBlurRadius)
  }

  // Says that windows can't blur, while blur is wanted: once per launch, and not again until Blind's version or commit,
  // or macOS's version, changes once "Don't show again" is ticked. Report on GitHub opens a new issue, filled in.
  async function warnIfBlurUnavailable () {
    const failure = windowEffects.blurFailure
    if (!failure) return
    const running = { build, os: process.getSystemVersion() }
    const check = {
      backgroundEffect: core.settings().background.effect,
      warnedThisLaunch: blurWarnedThisLaunch,
      dismissedFor: blurWarningFile.dismissedFor(),
      running,
    }
    if (!shouldWarnBlurUnavailable(check)) return
    blurWarnedThisLaunch = true
    const { response, checkboxChecked } = await ask({
      type: 'warning',
      message: "Windows can't blur",
      detail:
        "Blind blurs what's behind its windows through a private macOS function, which no longer works, so windows show it unblurred. Setting background.effect to none in settings.jsonc stops this message.",
      buttons: ['Report on GitHub', 'OK'],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: "Don't show again",
    })
    if (checkboxChecked) blurWarningFile.dismiss(blurDismissal(running))
    if (response === 0) shell.openExternal(blurIssueUrl(running, failure, homedir()))
  }

  if (!globalShortcut.register(hotkey, () => core.hotkeyPressed())) {
    console.error(`Couldn't register the Hotkey ${hotkey}; another app may own it.`)
  }
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    shellHost.close()
  })
  // Every way of quitting, Cmd+Q included, goes through the core's confirmation.
  app.on('before-quit', (event) => {
    if (savedForQuit) return
    event.preventDefault()
    core.quitRequested()
  })
  // An OS restart or shutdown isn't the user quitting, so it saves and quits without asking. It skips waiting for the
  // terminals, whose scrollback is at most a moment old, so that the system's own quit request finds the app quitting
  // rather than cancelling the OS restart.
  powerMonitor.on('shutdown', () => saveAndQuit({ waitForScrollback: false }))
  // Being told to stop, e.g. by `blind install --force` or `kill`, saves and quits without asking, as an OS restart or
  // shutdown does, though with time to take the terminals' latest scrollback first.
  process.on('SIGTERM', () => saveAndQuit({ waitForScrollback: true }))
  // `blind install` asks for a restart into the copy it has just installed. Only the installed app takes `blind:` URLs,
  // and any app or web page can open one, so a restart this way is always confirmed.
  app.on('open-url', (event, url) => {
    event.preventDefault()
    if (url === 'blind://restart') core.restartRequested()
  })
  // Blind launched again while it runs: a second copy quits and tells this one, and opening this same app again, from
  // Finder, Spotlight, Launchpad or `open`, reaches it as a reopen. Before the core has started, either does nothing.
  app.on('second-instance', () => core.launchedAgain())
  app.on('activate', () => core.launchedAgain())
  // Closing the last Open Session's window leaves the app running, so the Hotkey can open a new Session.
  app.on('window-all-closed', () => {})
  app.on('did-resign-active', () => core.focusLost())
  screen.on('display-added', fitAllWindows)
  screen.on('display-removed', fitAllWindows)
  screen.on('display-metrics-changed', fitAllWindows)

  function sessionView (sessionId: SessionId): SessionView | undefined {
    const session = core.state().sessions.find((candidate) => candidate.id === sessionId)
    if (!session) return undefined
    return {
      sessionLabel: core.shortSessionLabel(sessionId) ?? '',
      sessionActivity: core.sessionShowsActivity(sessionId),
      activityChips: core.activityChips(sessionId),
      tabs: session.tabs.map((tab) => ({
        id: tab.id,
        title: core.tabTitle(tab.id) ?? '',
        panes: core.paneRects(tab.id),
        focusedPaneId: tab.focusedPaneId,
        activity: core.tabHasActivity(tab.id),
        hidden: tab.hidden === true,
      })),
      focusedTabId: session.focusedTabId,
      hiddenTabsWithActivity: core.hiddenTabsWithActivity(sessionId),
      activitySidebar: core.activitySidebarRows(),
    }
  }

  function sendSessionView (sessionId: SessionId, window: BrowserWindow) {
    const view = sessionView(sessionId)
    if (view && !window.isDestroyed()) window.webContents.send(channels.sessionView, view)
  }

  core.onStateChange(() => windows.forEach((window, sessionId) => sendSessionView(sessionId, window)))

  function sendWindowSettings (window: BrowserWindow) {
    if (window.isDestroyed()) return
    const { pane, background, activitySidebar } = core.settings()
    const settings: WindowSettings = {
      pane: { scrollbackLines: pane.scrollbackLines, padding: pane.padding, scrollBar: pane.scrollBar },
      background: { transparency: background.transparency },
      activitySidebar,
    }
    window.webContents.send(channels.windowSettings, settings)
  }

  function sendTheme (window: BrowserWindow) {
    if (!window.isDestroyed()) window.webContents.send(channels.applyTheme, core.theme())
  }

  // Every Session's window shares where the user dragged the Command Palette.
  function sendPalettePosition (window: BrowserWindow) {
    const position = palettePositionFile.read() ?? defaultPalettePosition
    if (!window.isDestroyed()) window.webContents.send(channels.palettePosition, position)
  }

  ipcMain.on(channels.focusPane, (_event, paneId: PaneId) => core.focusPane(paneId))
  ipcMain.handle(channels.searchThemes, (_event, query: string) => core.themeResults(query))
  ipcMain.on(channels.previewTheme, (_event, name: string) => core.previewTheme(name))
  ipcMain.handle(channels.searchMenuBarIcons, (_event, query: string) => core.menuBarIconResults(query))
  ipcMain.on(channels.previewMenuBarIcon, (_event, icon: MenuBarIcon) => core.previewMenuBarIcon(icon))
  ipcMain.handle(channels.searchActivitySounds, (_event, query: string) => core.activitySoundResults(query))
  ipcMain.on(channels.previewActivitySound, (_event, sound: ActivitySound) => core.previewActivitySound(sound))
  ipcMain.handle(channels.searchBuild, (_event, query: string) => core.buildResults(query))
  ipcMain.on(channels.saveThemeImport, () => core.themeImportSaved())
  ipcMain.on(channels.saveWorkflowImport, () => core.workflowImportSaved())
  ipcMain.handle(channels.searchPalette, (_event, query: string) => core.paletteResults(query))
  ipcMain.on(channels.choosePaletteResult, (_event, result: PaletteResult) => core.choosePaletteResult(result))
  ipcMain.on(channels.dismissPalette, () => core.paletteDismissed())
  ipcMain.on(channels.cmdReleased, () => core.cmdReleased())
  ipcMain.on(channels.chooseActivitySidebarPane, (_event, paneId: PaneId) => core.activitySidebarPaneChosen(paneId))
  ipcMain.handle(channels.searchWorkflows, (_event, query: string) => core.workflowResults(query))
  ipcMain.handle(channels.searchSettings, (_event, query: string) => core.settingResults(query))
  ipcMain.handle(channels.searchSettingValues, (_event, setting: string, query: string) =>
    core.settingValueResults(setting, query)
  )
  ipcMain.on(channels.answerPalettePrompt, (_event, prompt: PalettePrompt, answer: string) => {
    if (prompt.type === 'askSessionName') core.renameSession(prompt.sessionId, answer)
    else if (prompt.type === 'askTabTitle') core.renameTab(prompt.tabId, answer)
    else if (prompt.type === 'askWorkflowName') core.newWorkflowNamed(prompt.sessionId, answer)
    else core.workflowValueAnswered(answer)
  })
  ipcMain.on(channels.movePalette, (_event, position: number) => {
    palettePositionFile.save(position)
    windows.forEach(sendPalettePosition)
  })

  // A Pane whose Shell ran on while its Session was closed gets its headless terminal's replay instead of the restored
  // output, at the window's size.
  ipcMain.handle(channels.attachPane, async (event, paneId: PaneId, size: TerminalSize) => {
    const page = event.sender
    const restored = shellHost.isWindowless(paneId) ? undefined : restoredOutput(paneId)
    if (restored !== undefined) page.send(channels.paneData, paneId, restored)
    shellHost.resize(paneId, size)
    const onData = (data: string) => {
      if (!page.isDestroyed()) page.send(channels.paneData, paneId, data)
    }
    attachedTo(page).set(paneId, onData)
    await shellHost.attach(paneId, onData)
  })
  ipcMain.on(channels.writeToPane, (_event, paneId: PaneId, data: string) => shellHost.write(paneId, data))
  ipcMain.on(channels.resizePane, (_event, paneId: PaneId, size: TerminalSize) => shellHost.resize(paneId, size))
  // A windowless Pane's scrollback comes from its headless terminal, not from a closing window's terminal reporting late.
  ipcMain.on(channels.reportScrollback, (_event, paneId: PaneId, scrollback: string) => {
    if (!shellHost.isWindowless(paneId)) core.scrollbackChanged(paneId, scrollback)
  })
  ipcMain.on(channels.reportNotification, (_event, paneId: PaneId) => core.notificationReceived(paneId))
  ipcMain.on(channels.reportProgramStatus, (_event, paneId: PaneId, report: ProgramStatusReport) =>
    core.programStatusReported(paneId, report)
  )
  ipcMain.on(channels.reportTitle, (_event, paneId: PaneId, title: string) => shellHost.reportTitle(paneId, title))
  ipcMain.on(channels.scrollbackFlushed, (event) => scrollbackFlushes.get(event.sender)?.())
  ipcMain.on(channels.copyText, (_event, text: string) => clipboard.writeText(text))
  ipcMain.on(channels.answerQuit, (event, confirmed: boolean) => {
    if (quitQuestion?.page === event.sender) quitQuestion.answer(confirmed)
  })
  ipcMain.handle(channels.openableLinks, (_event, paneId: PaneId, texts: string[]) =>
    texts.map((text) => {
      const target = core.linkTarget(paneId, text)
      return target?.type === 'url' || (target?.type === 'path' && existsSync(target.path))
    })
  )
  ipcMain.on(channels.openLink, (_event, paneId: PaneId, text: string) => {
    const target = core.linkTarget(paneId, text)
    if (target?.type === 'url') shell.openExternal(target.url)
    if (target?.type === 'path') shell.openPath(target.path)
  })

  // A transparent panel filling the visible area, floating above other apps, fullscreen ones included, on every Space.
  // It shows without macOS's zoom animation, so cycling swaps windows in a single frame; the Hotkey fades it instead.
  // Its level sits one above 'floating', so it covers other apps' pinned windows, e.g. Picture-in-Picture, while the
  // system's HUDs, notification banners, menus and launchers like Raycast (level 8) still draw over it.
  function createPanel (options: Electron.BrowserWindowConstructorOptions = {}) {
    const window = new BrowserWindow({
      type: 'panel',
      show: false,
      frame: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: { preload: join(import.meta.dirname, '../preload/index.mjs'), sandbox: false },
      ...options,
    })
    window.setAlwaysOnTop(true, 'floating', 1)
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    fitToPrimaryDisplay(window)
    windowEffects.turnOffShowAnimation(window)
    window.webContents.on('did-finish-load', () => {
      sendWindowSettings(window)
      sendTheme(window)
      sendPalettePosition(window)
    })
    return window
  }

  // The renderer's page.
  function loadPage (window: BrowserWindow) {
    const url = process.env.ELECTRON_RENDERER_URL
    if (url) window.loadURL(url)
    else window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }

  // One window per Open Session, made the first time the Session is shown, with the window's blur behind its Panes.
  function windowFor (sessionId: SessionId) {
    const existing = windows.get(sessionId)
    if (existing) return existing
    const window = createPanel()
    windows.set(sessionId, window)
    window.on('show', () => applyBackgroundEffect(window))
    // A window closing late, after its scrollback flush, leaves alone the window a reopened Session has since made.
    window.on('closed', () => {
      if (windows.get(sessionId) === window) windows.delete(sessionId)
    })
    window.webContents.on('did-finish-load', () => sendSessionView(sessionId, window))
    // Bound shortcuts are taken before the Pane's terminal sees them. Letting go of Cmd, or of any key once Cmd is up,
    // tells the Session Switcher Cmd was let go. Preventing a key-down makes Chromium drop every key-up until the next
    // key-down, Cmd's included, so the Session Switcher's own key goes on to the page, which swallows it.
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyUp' && (input.key === 'Meta' || !input.meta)) core.cmdReleased()
      if (input.type !== 'keyDown') return
      const type = keyboard.type()
      const keyPress = { ...input, ...(type === undefined ? {} : { keyboard: type }) }
      if (core.keyPressed(sessionId, keyPress) && !isSessionCycleKey(keyPress)) event.preventDefault()
    })
    loadPage(window)
    return window
  }

  // Read before starting, so restored Shells start with the configured shell.
  function applySettingsFile (read: ConfigRead) {
    if (read.readable) core.settingsChanged(read.text)
    else core.settingsUnreadable()
  }

  function applyKeyboardShortcutsFile (read: ConfigRead) {
    if (read.readable) core.keyboardShortcutsChanged(read.text)
    else core.keyboardShortcutsUnreadable()
  }

  // Puts the core's settings in effect beyond the core: in the windows, Blind Spot and the menu bar icon's menu.
  function applySettings () {
    windows.forEach(sendWindowSettings)
    shellHost.setScrollbackLines(core.settings().pane.scrollbackLines)
    shellHost.setOnQuit(core.settings().shell.onQuit)
    windows.forEach(applyBackgroundEffect)
    warnIfBlurUnavailable()
    // The cycle order setting may have changed.
    menuBarIcon.update()
  }

  // Made before the settings file is read, which can change the icon. The installed app carries `resources/` outside its
  // archive.
  const resourcesDirectory = app.isPackaged ? process.resourcesPath : app.getAppPath()
  const menuBarIcon = createMenuBarIcon(core, join(resourcesDirectory, 'resources'))

  // The Themes load first, so the theme setting can name a Theme file's Theme.
  themeFiles.writeSchema()
  core.themeFilesChanged(themeFiles.read())
  themeFiles.watch((files) => core.themeFilesChanged(files))
  workflowFiles.writeSchema()
  core.workflowFilesChanged(workflowFiles.read())
  workflowFiles.watch((files) => core.workflowFilesChanged(files))
  settingsFile.writeSchema()
  applySettingsFile(settingsFile.read())
  settingsFile.watch((read) => {
    applySettingsFile(read)
    applySettings()
  })
  // Shortcuts act only through the core, so a change to them puts nothing else in effect.
  keyboardShortcutsFile.writeSchema()
  applyKeyboardShortcutsFile(keyboardShortcutsFile.read())
  keyboardShortcutsFile.watch(applyKeyboardShortcutsFile)
  // The installed app opens at login, hidden or shown as the loginLaunch.start setting says.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true })
  // The Shells still running from before the app quit are known before the core restores the Sessions. Once the
  // settings are read, so Blind Spot hears what to do with them should the app go.
  // Without it no Shell can run, so the app says why and goes.
  const connection = await shellHost.connect().catch((error: Error) => {
    dialog.showErrorBox("Blind couldn't start its Shells", `${error.message}. Its log is ${join(dataDirectory, 'blind-spot.log')}.`)
    app.exit(1)
  })
  if (!connection) return
  const { endedOtherVersion } = connection
  if (endedOtherVersion) {
    notify('The update ended the Shells', 'Shells running from before the update ended with it. Every Pane has a fresh Shell.')
  }
  const { shown } = core.start({ atLogin: app.getLoginItemSettings().wasOpenedAtLogin })
  // Showing now, not on ready-to-show, keeps the window in step with the core.
  if (shown) showWindow(windowFor(core.state().currentSessionId!))
  warnIfBlurUnavailable()
})
