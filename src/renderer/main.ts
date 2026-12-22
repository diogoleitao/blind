import { FitAddon } from '@xterm/addon-fit'
import { type ISearchOptions, SearchAddon } from '@xterm/addon-search'
import { SerializeAddon } from '@xterm/addon-serialize'
import {
  type IBufferCellPosition,
  type ILink,
  type ILinkProvider,
  type ITerminalOptions,
  Terminal,
} from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { type ActivitySidebarRow, movedSelection, selectionAfter } from '../core/activity-sidebar'
import { isNotification, notificationOscs, programStatus, programStatusSupported } from '../core/attention'
import { clearScreen } from '../core/clear-screen'
import { mixColours, withOpacity } from '../core/colours'
import { defaultSettings } from '../core/config'
import type { KindMarker, PaletteResult, QuitSession } from '../core/core'
import { invalidMark } from '../core/editable-settings'
import { matchCountText } from '../core/find-in-pane'
import { isSessionCycleKey, type KeyPress } from '../core/key-bindings'
import type { PaneRect } from '../core/layout'
import { findLinks } from '../core/links'
import type { OverviewRow } from '../core/overview'
import { defaultPalettePosition, palettePositionWithinWindow } from '../core/palette-position'
import { type ScrollRegion, watchScrollRegion } from '../core/scroll-region'
import type { PaneId } from '../core/state'
import { terminalInput } from '../core/terminal-keys'
import { ansiColourNames, type ReadyThemeImport, type ThemeImport, themeImportRefusalMessage } from '../core/theme-import'
import { type Colour, defaultTheme, type Theme } from '../core/themes'
import type {
  PalettePrompt,
  SessionSwitcherView,
  SessionView,
  ShownWorkflowImport,
  WindowSettings,
} from '../core/window-messages'
import { workflowImportRefusalMessage } from '../core/workflows'
import type { BlindApi, WindowMessage } from '../shared/ipc'
import { programLabel, type QuitPrompt, quitPromptText, quitSessionSummary } from '../shared/quit-prompt'

declare global {
  interface Window {
    blind: BlindApi;
  }
}

// How long after output starts a Pane's scrollback is reported, so a burst of output is reported once.
const reportDelayMilliseconds = 1_000

interface PaneTerminal {
  element: HTMLDivElement;
  terminal: Terminal;
  fit: FitAddon;
  serialize: SerializeAddon;
  search: SearchAddon;
  scrollRegion: () => ScrollRegion | undefined;
  // Pending while output waits to be reported.
  reportTimer?: ReturnType<typeof setTimeout>;
}

const { blind } = window
const panesElement = document.getElementById('panes')!
const tabBar = document.getElementById('tab-bar')!
const tabsElement = document.getElementById('tabs')!
const sessionLabelRow = document.getElementById('session-label')!
const sessionLabelPill = sessionLabelRow.querySelector('.pill')!
const terminals = new Map<PaneId, PaneTerminal>()
let focusedPaneId: PaneId | undefined
// Both replaced by the main process's before any terminal opens.
let windowSettings: WindowSettings = {
  pane: defaultSettings.pane,
  background: defaultSettings.background,
  activitySidebar: defaultSettings.activitySidebar,
}
let theme: Theme = defaultTheme

// How wide a Pane's scroll bar is. xterm.js takes it from the overview ruler's width, which also keeps that much room
// for the bar beside the text while there is scrollback. The stylesheet needs it to give that room back.
const scrollBarWidth = 8
document.documentElement.style.setProperty('--scroll-bar-width', `${scrollBarWidth}px`)

// The Theme's divider colour pulled a quarter of the way towards its text colour: the dividers between Panes, the Tab
// dividers, the Bezel and the scroll bar's thumb.
function strongDivider ({ terminal, chrome }: Theme) {
  return mixColours(terminal.foreground, chrome.divider, 0.25)
}

// The terminal's options for the Theme. The terminal's background stays clear, since the page's background shows
// through, keeping the window's transparency and blur.
function terminalOptions (theme: Theme): ITerminalOptions {
  const { font, cursor, terminal } = theme
  const { cursorText, selection, selectionText, ...colours } = terminal
  const scrollBarThumb = strongDivider(theme)
  return {
    fontFamily: `${JSON.stringify(font.family)}, monospace`,
    fontSize: font.size,
    cursorStyle: cursor.style,
    cursorBlink: cursor.blink,
    overviewRuler: { width: scrollBarWidth },
    theme: {
      ...colours,
      background: '#00000000',
      cursorAccent: cursorText,
      selectionBackground: selection,
      selectionForeground: selectionText,
      scrollbarSliderBackground: scrollBarThumb,
      scrollbarSliderHoverBackground: scrollBarThumb,
      scrollbarSliderActiveBackground: scrollBarThumb,
    },
  }
}

// The page's colours, as the CSS variables the stylesheet uses, e.g. `--palette-muted-text`. The terminal's background
// is the window's, as transparent as the background.transparency setting says.
function applyChromeColours (theme: Theme) {
  const { terminal, chrome } = theme
  const root = document.documentElement.style
  const opacity = 1 - windowSettings.background.transparency / 100
  root.setProperty('--window-background', withOpacity(terminal.background, opacity))
  root.setProperty('--strong-divider', strongDivider(theme))
  for (const [name, colour] of Object.entries(chrome)) {
    root.setProperty(`--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, colour)
  }
}

// Open terminals take the Theme at once; a new font changes how many rows and columns fit.
function applyTheme (next: Theme) {
  theme = next
  applyChromeColours(theme)
  for (const pane of terminals.values()) {
    Object.assign(pane.terminal.options, terminalOptions(theme))
    pane.fit.fit()
  }
}

// Puts a Pane's element at its rectangle, with a divider along each edge it shares with another Pane.
function place (element: HTMLDivElement, rect: PaneRect) {
  Object.assign(element.style, {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.width * 100}%`,
    height: `${rect.height * 100}%`,
  })
  element.classList.toggle('divided-left', rect.x > 0)
  element.classList.toggle('divided-top', rect.y > 0)
}

// The terminal sits inside the Pane's element, so the fit leaves room for the Pane's dividers. The element is placed
// before the terminal opens, so the Shell starts at the Pane's size.
function openPane (rect: PaneRect): PaneTerminal {
  const { paneId } = rect
  const element = document.createElement('div')
  element.className = 'pane'
  place(element, rect)
  const terminalElement = document.createElement('div')
  terminalElement.className = 'terminal'
  element.append(terminalElement)
  panesElement.append(element)
  // Option types macOS's special characters, e.g. `€` for Option+Shift+2, rather than sending Meta sequences.
  const terminal = new Terminal({
    allowTransparency: true,
    ...terminalOptions(theme),
    scrollback: windowSettings.pane.scrollbackLines,
    macOptionIsMeta: false,
    // The search addon highlights matches with decorations, which xterm.js still counts as proposed API.
    allowProposedApi: true,
    // Links a program prints with OSC 8, which the terminal only offers when they're http(s) URLs.
    linkHandler: { activate: (event, uri) => openLinkOnCmdClick(paneId, event, uri) },
  })
  const fit = new FitAddon()
  const serialize = new SerializeAddon()
  const search = new SearchAddon()
  terminal.loadAddon(fit)
  terminal.loadAddon(serialize)
  terminal.loadAddon(search)
  terminal.registerLinkProvider(linkProvider(paneId, terminal))
  watchForActivity(paneId, terminal)
  terminal.attachCustomKeyEventHandler((event) => {
    const input = terminalInput(keyPress(event))
    if (input === undefined) return true
    if (event.type === 'keydown') terminal.input(input)
    return false
  })
  search.onDidChangeResults(({ resultIndex, resultCount }) => {
    if (findingPaneId === paneId) showFindResults(resultIndex, resultCount)
  })
  const scrollRegion = watchScrollRegion(terminal)
  terminal.open(terminalElement)
  fit.fit()
  terminal.onData((data) => blind.send({ type: 'writeToPane', paneId, data }))
  terminal.onResize((size) => blind.send({ type: 'resizePane', paneId, size }))
  terminal.onTitleChange((title) => blind.send({ type: 'reportTitle', paneId, title }))
  element.addEventListener('mousedown', () => blind.send({ type: 'focusPane', paneId }))
  blind.ask({ type: 'attachPane', paneId, size: { cols: terminal.cols, rows: terminal.rows } })
  return { element, terminal, fit, serialize, search, scrollRegion }
}

// Passes on what asks for the user's attention: a program's OSC 7501 status reports, its query answered so it sends
// them, and its desktop notifications. The terminal shows none of them.
function watchForActivity (paneId: PaneId, terminal: Terminal) {
  terminal.parser.registerOscHandler(7501, (payload) => {
    const status = programStatus(payload)
    if (status?.type === 'query') blind.send({ type: 'writeToPane', paneId, data: programStatusSupported })
    if (status?.type === 'report') {
      blind.send({ type: 'reportProgramStatus', paneId, report: { id: status.id, state: status.state } })
    }
    return true
  })
  for (const osc of notificationOscs) {
    terminal.parser.registerOscHandler(osc, (payload) => {
      if (isNotification(osc, payload)) blind.send({ type: 'reportNotification', paneId })
      return true
    })
  }
}

// A browser key event as the `KeyPress` core decides on.
function keyPress ({ key, code, metaKey, shiftKey, altKey, ctrlKey }: KeyboardEvent): KeyPress {
  return { key, code, meta: metaKey, shift: shiftKey, alt: altKey, control: ctrlKey }
}

// A plain click on a link is left to selecting text.
function openLinkOnCmdClick (paneId: PaneId, event: MouseEvent, text: string) {
  if (event.metaKey) blind.send({ type: 'openLink', paneId, text })
}

// The text of the buffer line at `y`, one-based, joined with the lines it wraps onto and from, and each of its
// characters' first and last cell. A wide character's two cells hold one character.
function wrappedLine (terminal: Terminal, y: number) {
  const buffer = terminal.buffer.active
  let first = y - 1
  while (first > 0 && buffer.getLine(first)?.isWrapped) first -= 1
  let text = ''
  const cells: { start: IBufferCellPosition; end: IBufferCellPosition }[] = []
  for (let row = first; row === first || buffer.getLine(row)?.isWrapped; row += 1) {
    const line = buffer.getLine(row)
    if (!line) break
    for (let x = 0; x < terminal.cols; x += 1) {
      const cell = line.getCell(x)
      if (!cell || cell.getWidth() === 0) continue
      const characters = cell.getChars() || ' '
      text += characters
      for (let unit = 0; unit < characters.length; unit += 1) {
        cells.push({ start: { x: x + 1, y: row + 1 }, end: { x: x + cell.getWidth(), y: row + 1 } })
      }
    }
  }
  return { text, cells }
}

// URLs, and paths to files or folders that exist, on the line and the lines it wraps with, opened by Cmd+click.
function linkProvider (paneId: PaneId, terminal: Terminal): ILinkProvider {
  return {
    provideLinks (y, callback) {
      const { text, cells } = wrappedLine(terminal, y)
      const links = findLinks(text)
        .map((link) => ({ text: link.text, range: { start: cells[link.start].start, end: cells[link.end - 1].end } }))
        .filter(({ range }) => range.start.y <= y && y <= range.end.y)
      if (links.length === 0) return callback(undefined)
      blind.ask({ type: 'openableLinks', paneId, texts: links.map((link) => link.text) }).then((openable) => {
        callback(
          links
            .filter((_, index) => openable[index])
            .map((link) => {
              const provided: ILink = {
                ...link,
                decorations: { underline: cmdHeld, pointerCursor: cmdHeld },
                activate: (event, text) => openLinkOnCmdClick(paneId, event, text),
                hover: () => {
                  hoveredLink = provided
                },
                leave: () => {
                  if (hoveredLink === provided) hoveredLink = undefined
                },
              }
              return provided
            })
        )
      })
    },
  }
}

// Whether Cmd is held, so a link shows its underline and hand cursor only while Cmd+click would open it.
let cmdHeld = false
// The link under the mouse. Once hovered, the terminal watches its decorations for changes.
let hoveredLink: ILink | undefined

function holdCmd (held: boolean) {
  if (held === cmdHeld) return
  cmdHeld = held
  if (hoveredLink?.decorations) Object.assign(hoveredLink.decorations, { underline: held, pointerCursor: held })
}

// Pressing or letting go of Cmd alone is a key event; a mouse move catches up with a Cmd changed while the window
// wasn't listening.
window.addEventListener('keydown', (event) => holdCmd(event.metaKey), true)
window.addEventListener('keyup', (event) => holdCmd(event.metaKey), true)
window.addEventListener('mousemove', (event) => holdCmd(event.metaKey), true)
window.addEventListener('blur', () => holdCmd(false))

// The Pane's terminal clears its screen into the scrollback, its cursor's line, usually the Shell's prompt, going to the
// top. The view then goes to the prompt, and the terminal reports what it holds for Restore.
function clearPaneScreen (paneId: PaneId) {
  const pane = terminals.get(paneId)
  if (!pane) return
  clearScreen(pane.terminal, pane.scrollRegion, () => {
    pane.terminal.scrollToBottom()
    reportScrollback(paneId, pane)
  })
}

// The text field taking typing, e.g. the Command Palette's or the find bar's; absent while a terminal takes it.
function focusedField () {
  return document.activeElement instanceof HTMLInputElement ? document.activeElement : undefined
}

// Copies what is selected in the focused text field, or else in the focused Pane's terminal. Nothing selected leaves
// the clipboard as it was.
function copySelection () {
  const field = focusedField()
  const selected = field
    ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)
    : focusedPaneId && terminals.get(focusedPaneId)?.terminal.getSelection()
  if (selected) blind.send({ type: 'copyText', text: selected })
}

// Into a text field the text goes on one line, replacing what is selected there, as typing it would; the terminal
// takes it as a paste, which programs that ask can tell from typing.
function paste (text: string) {
  const field = focusedField()
  if (!field) {
    if (focusedPaneId) terminals.get(focusedPaneId)?.terminal.paste(text)
    return
  }
  field.setRangeText(text.replace(/\r?\n/g, ' '), field.selectionStart ?? 0, field.selectionEnd ?? 0, 'end')
  field.dispatchEvent(new Event('input'))
}

const findBar = document.getElementById('find')!
const findInput = document.getElementById('find-input') as HTMLInputElement
const findCount = document.getElementById('find-count')!
// The Pane the find bar searches; absent while it's closed.
let findingPaneId: PaneId | undefined

// Every match outlined, the current one selected as well.
function searchOptions ({ terminal }: Theme): ISearchOptions {
  const opaque = (colour: Colour) => colour.slice(0, 7)
  return {
    decorations: {
      matchBorder: opaque(terminal.yellow),
      matchOverviewRuler: opaque(terminal.yellow),
      activeMatchBorder: opaque(terminal.cursor),
      activeMatchColorOverviewRuler: opaque(terminal.cursor),
    },
  }
}

function showFindResults (resultIndex: number, resultCount: number) {
  findCount.textContent = matchCountText(findInput.value, resultIndex, resultCount)
}

// Closes the find bar while it has the keyboard, and otherwise opens it, or gives an open one the keyboard back, e.g.
// after a click in the Pane.
function toggleFind (paneId: PaneId) {
  if (findingPaneId === paneId && document.activeElement === findInput) closeFind()
  else openFind(paneId)
}

// Opening again, e.g. by Cmd+F from the Pane while it's open, selects what was searched for, so typing replaces it.
// Opening drops the text selected in the Pane's terminal, as searching starts from a selection, so the first match is
// the newest.
function openFind (paneId: PaneId) {
  if (findingPaneId !== undefined && findingPaneId !== paneId) closeFind()
  terminals.get(paneId)?.terminal.clearSelection()
  findingPaneId = paneId
  findBar.hidden = false
  findInput.focus()
  findInput.select()
}

// The Pane's terminal takes the keyboard back unless the Pane went.
function closeFind () {
  if (findingPaneId === undefined) return
  const pane = terminals.get(findingPaneId)
  findingPaneId = undefined
  findBar.hidden = true
  findCount.textContent = ''
  pane?.search.clearDecorations()
  pane?.terminal.focus()
}

// Matches go from the newest, the last in the scrollback, to the oldest. Searching goes on from the current match, the
// terminal's selection, and starts from the newest match when there's none.
function find (direction: 'older' | 'newer') {
  const pane = findingPaneId && terminals.get(findingPaneId)
  if (!pane) return
  if (findInput.value === '') {
    pane.search.clearDecorations()
    pane.terminal.clearSelection()
    showFindResults(-1, 0)
    return
  }
  const options = searchOptions(theme)
  if (direction === 'older') pane.search.findPrevious(findInput.value, options)
  else pane.search.findNext(findInput.value, options)
}

// Typing keeps the current match while it still matches what's typed, e.g. `fo` then `o` of the same `foo`. Otherwise
// the search addon goes on to an older match, so this starts again from the newest.
function findAsTyped () {
  const pane = findingPaneId && terminals.get(findingPaneId)
  if (!pane) return
  const current = pane.terminal.getSelectionPosition()
  find('older')
  const found = pane.terminal.getSelectionPosition()
  if (!current || !found || (found.start.x === current.start.x && found.start.y === current.start.y)) return
  pane.terminal.clearSelection()
  find('older')
}

findInput.addEventListener('input', findAsTyped)
findInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeFind()
  else if (event.key === 'Enter') find(event.shiftKey ? 'newer' : 'older')
  else return
  event.preventDefault()
})

// A full-screen program's screen and the modes it set belong to a process that won't be there after Restore.
function reportScrollback (paneId: PaneId, pane: PaneTerminal) {
  clearTimeout(pane.reportTimer)
  pane.reportTimer = undefined
  const scrollback = pane.serialize.serialize({
    scrollback: windowSettings.pane.scrollbackLines,
    excludeAltBuffer: true,
    excludeModes: true,
  })
  blind.send({ type: 'reportScrollback', paneId, scrollback })
}

// Open terminals keep their scrollback up to the new number of lines from now on. The background takes the new
// transparency at once. Padding the Panes, or not, hiding their scroll bars, or not, and having scrollback, or not,
// change the space their terminals have, which the stylesheet works out. The Activity Sidebar moves to its side, and the
// Overview to the other.
function applyWindowSettings (settings: WindowSettings) {
  windowSettings = settings
  for (const pane of terminals.values()) pane.terminal.options.scrollback = settings.pane.scrollbackLines
  applyChromeColours(theme)
  document.body.classList.toggle('padded-panes', settings.pane.padding === 'padded')
  document.body.classList.toggle('scroll-bar-hidden', settings.pane.scrollBar === 'none')
  document.body.classList.toggle('has-scrollback', settings.pane.scrollbackLines > 0)
  document.body.classList.toggle('activity-sidebar-left', settings.activitySidebar.side === 'left')
  for (const pane of terminals.values()) pane.fit.fit()
}

function writeToTerminal (paneId: PaneId, data: string) {
  const pane = terminals.get(paneId)
  if (!pane) return
  pane.terminal.write(data)
  pane.reportTimer ??= setTimeout(() => reportScrollback(paneId, pane), reportDelayMilliseconds)
}

// A pill holding the text, which it cuts short with an ellipsis when there's no room.
function pill (text: string) {
  const element = document.createElement('span')
  element.className = 'pill'
  element.textContent = text
  return element
}

// The dot marking a Tab, a Session or a Command Palette result with Activity.
function activityDot () {
  const element = document.createElement('span')
  element.className = 'activity-dot'
  return element
}

// A pill naming another Session with Activity, or saying there are more than the Tab bar names.
function activityChip (text: string) {
  const element = document.createElement('span')
  element.className = 'activity-chip'
  element.append(activityDot(), text)
  return element
}

// Shown once the Session's view arrives.
function renderTabBar (view: SessionView) {
  tabBar.hidden = false
  sessionLabelPill.textContent = view.sessionLabel
  if (view.sessionActivity) sessionLabelPill.prepend(activityDot())
  sessionLabelRow.replaceChildren(sessionLabelPill, ...view.activityChips.map(activityChip))
  tabsElement.replaceChildren(
    ...view.tabs
      .filter((tab) => !tab.hidden)
      .map((tab) => {
        const element = document.createElement('div')
        element.className = 'tab'
        element.classList.toggle('focused', tab.id === view.focusedTabId)
        const title = pill(tab.title)
        if (tab.activity) title.prepend(activityDot())
        element.append(title)
        return element
      }),
    ...hiddenTabsActivityElement(view.hiddenTabsWithActivity)
  )
}

// After the shown Tabs, `+N` for the Hidden Tabs with Activity, while there are any.
function hiddenTabsActivityElement (count: number) {
  if (count === 0) return []
  const element = document.createElement('div')
  element.className = 'tab hidden-tabs-activity'
  const label = pill(`+${count}`)
  label.prepend(activityDot())
  element.append(label)
  return [element]
}

const banner = document.getElementById('banner')!
// How long a Banner shows in full before its fade, which the stylesheet times.
const bannerHoldMilliseconds = 250
// Pending while a Banner shows in full.
let bannerTimer: ReturnType<typeof setTimeout> | undefined

// Shows a Banner at once, then fades it out. Showing one again, e.g. by another cycle press, starts it over. The Copy
// Banner shows over the Command Palette, which stays open beneath it.
function showBanner (text: string, { overPalette = false } = {}) {
  clearTimeout(bannerTimer)
  banner.textContent = text
  banner.classList.toggle('over-palette', overPalette)
  banner.classList.remove('fading')
  banner.hidden = false
  bannerTimer = setTimeout(() => banner.classList.add('fading'), bannerHoldMilliseconds)
}

function hideBanner () {
  clearTimeout(bannerTimer)
  banner.hidden = true
  banner.classList.remove('fading')
}

banner.addEventListener('transitionend', hideBanner)
// Cycling away hides this window, and it keeps no Banner for when it's shown again.
window.addEventListener('blur', hideBanner)

const sessionSwitcher = document.getElementById('session-switcher')!

// Each Open Session's row: its Activity dot, its label, "current" on the Current Session's, and its number, if it has
// one.
function showSessionSwitcher ({ rows, highlighted }: SessionSwitcherView) {
  sessionSwitcher.replaceChildren(
    ...rows.map((row, index) => {
      const element = document.createElement('div')
      element.className = index === highlighted ? 'row highlighted' : 'row'
      const dotSlot = document.createElement('span')
      dotSlot.className = 'dot-slot'
      if (row.activity) dotSlot.append(activityDot())
      const label = document.createElement('span')
      label.className = 'label'
      label.textContent = row.label
      element.append(dotSlot, label)
      if (row.current) {
        const current = document.createElement('span')
        current.className = 'current'
        current.textContent = 'current'
        element.append(current)
      }
      const number = document.createElement('span')
      number.className = 'number'
      number.textContent = row.number === undefined ? '' : String(row.number)
      element.append(number)
      return element
    })
  )
  sessionSwitcher.hidden = false
}

function hideSessionSwitcher () {
  sessionSwitcher.hidden = true
}

// The main process has already worked the Session Switcher with its key, which it leaves to the page so the key-up of
// Cmd still arrives; the page keeps it from the Pane's terminal. The page can't tell the keyboard's layout, so it keeps
// back that key for either layout, which also leaves an ISO keyboard's Cmd+` to do nothing. A mouse move without Cmd
// while the Session Switcher shows catches up with Cmd let go while the window didn't see it.
window.addEventListener('keydown', (event) => {
  const pressed = keyPress(event)
  const onEither = (['ansi', 'iso'] as const).some((keyboard) => isSessionCycleKey({ ...pressed, keyboard }))
  if (!onEither) return
  event.preventDefault()
  event.stopImmediatePropagation()
}, true)
window.addEventListener('mousemove', (event) => {
  if (!sessionSwitcher.hidden && !event.metaKey) blind.send({ type: 'cmdReleased' })
}, true)
window.addEventListener('blur', hideSessionSwitcher)

// Every Pane's terminal stays open, hidden but laid out, so switching Tabs keeps its scrollback and size.
function render (view: SessionView) {
  renderTabBar(view)
  updateActivitySidebar(view.activitySidebar)
  updateOverview(view.overview)
  const panes = view.tabs.flatMap((tab) => tab.panes.map((rect) => ({ tab, rect })))
  const paneIds = new Set(panes.map(({ rect }) => rect.paneId))
  for (const [paneId, pane] of terminals) {
    if (paneIds.has(paneId)) continue
    clearTimeout(pane.reportTimer)
    pane.terminal.dispose()
    pane.element.remove()
    terminals.delete(paneId)
  }
  const focusedTab = view.tabs.find((tab) => tab.id === view.focusedTabId)
  for (const { tab, rect } of panes) {
    const pane = terminals.get(rect.paneId) ?? openPane(rect)
    terminals.set(rect.paneId, pane)
    place(pane.element, rect)
    pane.element.classList.toggle('hidden', tab !== focusedTab)
  }
  // Splits, closed Panes, and the Tab bar appearing or disappearing all change the space the Panes have.
  for (const pane of terminals.values()) pane.fit.fit()
  if (focusedTab && focusedTab.focusedPaneId !== focusedPaneId) {
    // The find bar searches the focused Pane only. An open Activity Sidebar or Overview keeps the keyboard, and hands it
    // to the newly focused Pane as it closes.
    closeFind()
    focusedPaneId = focusedTab.focusedPaneId
    if (!activitySidebarIsOpen() && !overviewIsOpen()) terminals.get(focusedPaneId)?.terminal.focus()
  }
}

const palette = document.getElementById('palette')!
const paletteInput = document.getElementById('palette-input') as HTMLInputElement
const paletteList = document.getElementById('palette-results')!
const paletteImport = document.getElementById('palette-import')!
let paletteResults: PaletteResult[] = []
let selectedResult = 0
// Counts searches, so that results arriving after a newer search's are dropped.
let searchCount = 0
// Settles once the latest search's results are shown, so Enter never chooses from a list typing has outdated.
let latestSearch = Promise.resolve()
// Set while the palette asks for a name or title instead of searching.
let prompt: PalettePrompt | undefined
// Set while the palette lists the Themes, the menu bar icons or the Activity sounds instead of searching, each selected
// one previewed, or lists the Build, the Workflows to start or to edit, the settings or a setting's values.
let picking:
  | 'theme'
  | 'menuBarIcon'
  | 'activitySound'
  | 'build'
  | 'workflow'
  | 'workflowToEdit'
  | 'setting'
  | 'settingValue'
  | undefined
// The setting whose values the palette lists, chosen from the settings list, which choosing a value or Escape goes back
// to; absent otherwise.
let settingPicked: string | undefined
// Set while the palette shows the Theme file or the Workflow an Import makes, to be saved, or why the Import was
// refused.
let shownImport: { of: 'theme'; shown: ThemeImport } | { of: 'workflow'; shown: ShownWorkflowImport } | undefined
// The choice the next results select, once: the one in effect when the palette started listing them.
let choiceToSelect: string | undefined
// The choice the picker last previewed, starting at the one in effect.
let previewedChoice: string | undefined

// What the input shows while it's empty, e.g. `PR review › extra (optional)` for a Workflow's optional placeholder.
function promptPlaceholder (asked: PalettePrompt) {
  if (asked.type === 'askSessionName') return 'Session name'
  if (asked.type === 'askTabTitle') return 'Tab title, or empty to follow the running program'
  if (asked.type === 'askWorkflowName') return 'New Workflow name'
  return `${asked.workflow} › ${asked.placeholder}${asked.optional ? ' (optional)' : ''}`
}

const resultKinds: Record<PaletteResult['type'], string> = {
  session: 'Session',
  tab: 'Tab',
  pane: 'Pane',
  action: 'Action',
  theme: 'Theme',
  menuBarIcon: 'Menu Bar Icon',
  activitySound: 'Activity Sound',
  build: 'Build',
  workflow: 'Workflow',
  setting: 'Setting',
  settingValue: 'Value',
  settingNotice: '',
}

// Whether the result is the Current Session, Current Tab or Current Pane, which can be selected but not chosen.
function isCurrent (result: PaletteResult) {
  return 'current' in result && result.current
}

// Whether the result says why nothing can be chosen, which can be selected but not chosen.
function isNotice (result: PaletteResult) {
  return result.type === 'settingNotice'
}

// Whether the result is a Hidden Tab or one of its Panes.
function isOfHiddenTab (result: PaletteResult) {
  return 'hiddenTab' in result && result.hiddenTab === true
}

// What kind of result it is, e.g. `Tab`, or `Current Tab` for the Current Tab.
function resultKind (result: PaletteResult) {
  return isCurrent(result) ? `Current ${resultKinds[result.type]}` : resultKinds[result.type]
}

// What places a result: a Closed Session's mark, a Tab's Session, or a Pane's working directory and Session.
function resultDetail (result: PaletteResult) {
  if (result.type === 'session') return result.closed ? 'Closed' : ''
  if (result.type === 'tab') return result.sessionLabel
  if (result.type === 'pane') return `${result.workingDirectory} · ${result.sessionLabel}`
  if (result.type === 'setting') return `${result.value}${result.invalid ? invalidMark : ''}`
  return ''
}

// The mark before a Session's, Tab's or Pane's name, e.g. `Ⓣ`, under the commandPalette.kindMarkers setting.
function kindMarkerElement (marker: KindMarker) {
  const element = document.createElement('span')
  element.className = 'kind-marker'
  element.textContent = marker
  return element
}

// The `✓` before the name of the Theme, menu bar icon or Activity sound in effect, while the picker lists them.
function inEffectMark () {
  const element = document.createElement('span')
  element.className = 'in-effect-mark'
  element.textContent = '✓'
  return element
}

// How deep the result sits in the nested view; undefined outside it.
function levelOf (result: PaletteResult | undefined) {
  return result && 'level' in result ? result.level : undefined
}

function renderPalette () {
  paletteList.replaceChildren(
    ...paletteResults.map((result, index) => {
      const level = levelOf(result)
      const element = document.createElement('li')
      element.className = 'result'
      element.classList.toggle('selected', index === selectedResult)
      element.classList.toggle('current', isCurrent(result))
      element.classList.toggle('notice', isNotice(result))
      element.classList.toggle('hidden-tab', isOfHiddenTab(result))
      element.classList.toggle('top-level', level === 0)
      element.classList.toggle('parent', level === 0 && Boolean(levelOf(paletteResults[index + 1])))
      if (level) element.classList.add(`level-${level}`)
      // A nested Tab or Pane shows its title alone under its Session or Tab.
      const label = document.createElement('span')
      if (level) label.append('↳ ')
      if ('marker' in result && result.marker) label.append(kindMarkerElement(result.marker))
      if ('activity' in result && result.activity) label.append(activityDot())
      if ('inEffect' in result && result.inEffect) label.append(inEffectMark())
      label.append(result.label)
      const detail = document.createElement('span')
      detail.className = 'detail'
      detail.textContent = level ? '' : resultDetail(result)
      const kind = document.createElement('span')
      kind.className = 'kind'
      kind.textContent = resultKind(result)
      element.append(label, detail, kind)
      if (result.type === 'setting' && index === selectedResult && result.description) {
        const description = document.createElement('span')
        description.className = 'description'
        description.textContent = result.description
        element.classList.add('described')
        element.append(description)
      }
      element.addEventListener('mousedown', () => chooseResult(index))
      return element
    })
  )
  scrollToSelectedResult()
}

// Only scrolls while the palette shows.
function scrollToSelectedResult () {
  paletteList.children[selectedResult]?.scrollIntoView({ block: 'nearest' })
}

// The Theme's name, the menu bar icon, the Activity sound, the setting or the setting's value a result is; absent for
// any other result.
function choiceOf (result: PaletteResult) {
  if (result.type === 'theme') return result.name
  if (result.type === 'menuBarIcon') return result.icon
  if (result.type === 'activitySound') return result.sound
  if (result.type === 'setting') return result.name
  if (result.type === 'settingValue') return String(result.value)
  return undefined
}

// Puts the selected Theme or menu bar icon in effect, or plays the selected Activity sound, while the palette lists them.
// Only a selection moved to another choice previews it, so opening the picker or typing that leaves the selection where
// it was plays no sound.
function previewSelectedChoice () {
  const result = paletteResults[selectedResult]
  const choice = result && choiceOf(result)
  if (choice === undefined || choice === previewedChoice) return
  previewedChoice = choice
  if (picking === 'theme' && result?.type === 'theme') blind.send({ type: 'previewTheme', name: result.name })
  if (picking === 'menuBarIcon' && result?.type === 'menuBarIcon') {
    blind.send({ type: 'previewMenuBarIcon', icon: result.icon })
  }
  if (picking === 'activitySound' && result?.type === 'activitySound') {
    blind.send({ type: 'previewActivitySound', sound: result.sound })
  }
}

// What the Command Palette asks for what was typed in it, as it lists each picker's choices or searches.
const pickerSearches = {
  theme: (search: string) => blind.ask({ type: 'searchThemes', search }),
  menuBarIcon: (search: string) => blind.ask({ type: 'searchMenuBarIcons', search }),
  activitySound: (search: string) => blind.ask({ type: 'searchActivitySounds', search }),
  build: (search: string) => blind.ask({ type: 'searchBuild', search }),
  workflow: (search: string) => blind.ask({ type: 'searchWorkflows', search }),
  workflowToEdit: (search: string) => blind.ask({ type: 'searchWorkflows', search, edit: true }),
  setting: (search: string) => blind.ask({ type: 'searchSettings', search }),
  settingValue: (search: string) => blind.ask({ type: 'searchSettingValues', setting: settingPicked!, search }),
}

function searchPalette () {
  searchCount += 1
  const search = searchCount
  const searching = picking ? pickerSearches[picking] : (text: string) => blind.ask({ type: 'searchPalette', search: text })
  latestSearch = searching(paletteInput.value).then((results) => {
    if (search !== searchCount) return
    paletteResults = results
    selectedResult = Math.max(
      0,
      results.findIndex((result) => choiceToSelect !== undefined && choiceOf(result) === choiceToSelect)
    )
    choiceToSelect = undefined
    renderPalette()
    previewSelectedChoice()
  })
}

// The Command Palette's position, as the main process last sent it, which may lie past the window's limits; and the
// position it is shown at, within them.
let palettePosition = defaultPalettePosition
let shownPalettePosition = defaultPalettePosition
// Set while the user drags the palette by its edge: where the pointer and the shown position were when it started, and
// the position the pointer has since moved it to, if it has moved.
let paletteDrag: { pointerY: number; from: number; to?: number } | undefined
// The palette's lowest position still leaves room for the search field and this many results.
const resultsAtLowestPosition = 3

// A result's height, measured on a stand-in row, since the palette may list none, or only the nested view's smaller ones.
function resultHeight () {
  const probe = document.createElement('li')
  probe.className = 'result'
  probe.textContent = 'Result'
  paletteList.append(probe)
  const height = probe.offsetHeight
  probe.remove()
  return height
}

// The space the results list's padding takes above and below its results.
function resultsPadding () {
  const style = getComputedStyle(paletteList)
  return parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
}

// Puts the palette at its position, or where a drag has moved it, within the window's limits, measured on the palette
// as shown, so only while it is. The results list reaches at most half the window's height, and no further than the
// window's bottom edge.
function placePalette () {
  if (palette.hidden) return
  const edgeAndSearchField = palette.offsetHeight - paletteList.offsetHeight
  const padding = resultsPadding()
  const smallestPaletteHeight = edgeAndSearchField + padding + resultsAtLowestPosition * resultHeight()
  shownPalettePosition = palettePositionWithinWindow(paletteDrag?.to ?? palettePosition, {
    windowHeight: innerHeight,
    smallestPaletteHeight,
  })
  const top = shownPalettePosition * innerHeight
  palette.style.top = `${top}px`
  paletteList.style.maxHeight = `${Math.max(0, Math.min(innerHeight / 2, innerHeight - top - edgeAndSearchField - padding))}px`
}

function movePaletteTo (position: number) {
  palettePosition = position
  placePalette()
}

// The input takes the keyboard once the palette shows, and the selected result, listed while it was hidden, scrolls
// into view.
function showPalette () {
  palette.hidden = false
  placePalette()
  scrollToSelectedResult()
  paletteInput.focus()
}

// Searches, and shows the palette once the results are in, so it never shows with the results it had before. Until
// then the keyboard stays with the focused Pane. A newer search, or a prompt, takes over the showing.
function searchThenShowPalette () {
  searchPalette()
  const search = searchCount
  latestSearch.then(() => {
    if (search === searchCount) showPalette()
  })
}

function openPalette () {
  closeActivitySidebar()
  closeOverview()
  prompt = undefined
  picking = undefined
  settingPicked = undefined
  leaveImport()
  paletteInput.placeholder = ''
  paletteInput.value = ''
  searchThenShowPalette()
}

// Closes the palette whatever it shows, a prompt, a picker or an Import included.
function togglePalette () {
  if (palette.hidden) openPalette()
  else dismissPalette()
}

// Offers the suggestion selected, so typing replaces it and Enter accepts it. A search still in flight is dropped.
function openPrompt (asked: PalettePrompt) {
  prompt = asked
  picking = undefined
  settingPicked = undefined
  leaveImport()
  searchCount += 1
  paletteResults = []
  renderPalette()
  paletteInput.placeholder = promptPlaceholder(asked)
  paletteInput.value = 'suggestion' in asked ? asked.suggestion : ''
  showPalette()
  paletteInput.select()
}

const pickerPlaceholders = {
  theme: 'Theme',
  menuBarIcon: 'Menu bar icon',
  activitySound: 'Activity sound',
  build: 'Build',
  workflow: 'Workflow',
  workflowToEdit: 'Workflow',
  setting: 'Setting',
  settingValue: 'Value',
}

// Lists the Themes, the menu bar icons, the Activity sounds, the Build, the Workflows, the settings or a setting's values
// with the one in effect selected. Choosing a Theme, icon or sound keeps it; dismissing restores the one from before.
// The Build has none in effect, so its first part is selected. `setting` names the setting whose values are listed,
// chosen from the settings list, and a setting's typed value is asked for under its name.
function openPicker (kind: NonNullable<typeof picking>, inEffect?: string, setting?: string) {
  prompt = undefined
  picking = kind
  settingPicked = setting
  leaveImport()
  choiceToSelect = inEffect
  previewedChoice = inEffect
  paletteInput.placeholder = kind === 'settingValue' && setting !== undefined ? setting : pickerPlaceholders[kind]
  paletteInput.value = ''
  searchThenShowPalette()
}

// Lists the settings, the one given selected, or else the first.
function openSettingsList (selected?: string) {
  openPicker('setting', selected)
}

// The settings whose values the Theme, menu bar icon and Activity sound pickers list, previewing them as they do.
const settingPickers: Record<string, 'theme' | 'menuBarIcon' | 'activitySound'> = {
  theme: 'theme',
  menuBarIcon: 'menuBarIcon',
  'activity.sound': 'activitySound',
}

// Lists the setting's values with the one in effect selected, under its name, as Change Theme, Change Menu Bar Icon and
// Change Activity Sound do for theirs. A value typed in is asked for under the setting's name.
function openSettingValues ({ name, value }: Extract<PaletteResult, { type: 'setting' }>) {
  openPicker(settingPickers[name] ?? 'settingValue', value, name)
}

// Leaves the setting's values for the settings list, the setting selected, putting back any value previewed.
function backToSettingsList (setting: string) {
  blind.send({ type: 'dismissPalette' })
  openSettingsList(setting)
}

// The input takes typing again, and the Import's panel goes.
function leaveImport () {
  shownImport = undefined
  paletteInput.readOnly = false
  paletteImport.hidden = true
  paletteImport.replaceChildren()
}

// A run of text in a colour, e.g. a prompt's folder in the Theme's blue.
function colouredText (text: string, colour: string) {
  const element = document.createElement('span')
  element.textContent = text
  element.style.color = colour
  return element
}

// The keys that answer the Import's panel, each also clickable: `⏎ Save`, or `⏎ Pick another file`, and Escape.
function importKeys (enterLabel: string, escapeLabel: string) {
  const keys = document.createElement('div')
  keys.className = 'import-keys'
  for (const [key, label, answer] of [
    ['⏎', enterLabel, () => answerImport()],
    ['esc', escapeLabel, dismissPalette],
  ] as const) {
    const button = document.createElement('span')
    button.className = 'import-key'
    const kbd = document.createElement('kbd')
    kbd.textContent = key
    button.append(kbd, label)
    button.addEventListener('mousedown', answer)
    keys.append(button)
  }
  return keys
}

// A small sample of the Theme in its own colours, its 16 ANSI colours, and its main chrome colours, then the name of
// the file it will be saved as.
function themeImportPreview ({ theme, fileName }: ReadyThemeImport) {
  const { terminal, chrome } = theme
  const sample = document.createElement('div')
  sample.className = 'import-sample'
  sample.style.background = terminal.background
  sample.style.color = terminal.foreground
  sample.style.fontFamily = `"${theme.font.family}", monospace`
  const tabs = document.createElement('div')
  const focusedTab = colouredText('zsh', chrome.accentText)
  focusedTab.className = 'import-tab'
  focusedTab.style.background = chrome.accent
  const otherTab = colouredText('npm test', chrome.tabText)
  otherTab.className = 'import-tab'
  tabs.append(focusedTab, otherTab)
  const prompt = document.createElement('div')
  prompt.append(
    colouredText('~/code', terminal.blue),
    ' ',
    colouredText('main', terminal.magenta),
    ' ',
    colouredText('❯', terminal.green),
    ' ls'
  )
  sample.append(tabs, prompt)
  const swatches = document.createElement('div')
  swatches.className = 'import-swatches'
  for (const name of ansiColourNames) {
    const swatch = document.createElement('span')
    swatch.title = name
    swatch.style.background = terminal[name]
    swatches.append(swatch)
  }
  const chips = document.createElement('div')
  chips.className = 'import-chips'
  for (const [label, colour] of [
    ['Accent', chrome.accent],
    ['Divider', chrome.divider],
    ['Activity', chrome.activity],
    ['Session Banner', chrome.sessionBannerBackground],
    ['Command Palette', chrome.paletteBackground],
  ]) {
    const chip = document.createElement('span')
    const swatch = document.createElement('i')
    swatch.style.background = colour
    chip.append(swatch, label)
    chips.append(chip)
  }
  return [sample, swatches, chips, savedAs(fileName), importKeys('Save', 'Cancel')]
}

// The name of the file an Import will save.
function savedAs (fileName: string) {
  const line = document.createElement('div')
  const name = document.createElement('b')
  name.textContent = fileName
  line.append('Will be saved as ', name)
  return line
}

// The Workflow's Steps, numbered from 1, each with its kind and its text or action, placeholders as written, then the
// name of the file it will be saved as.
function workflowImportPreview ({ steps, fileName }: Extract<ShownWorkflowImport, { type: 'ready' }>) {
  const list = document.createElement('ol')
  list.className = 'import-steps'
  for (const { number, kind, text } of steps) {
    const item = document.createElement('li')
    const numberElement = document.createElement('span')
    numberElement.className = 'import-step-number'
    numberElement.textContent = String(number)
    const kindElement = document.createElement('span')
    kindElement.className = 'import-step-kind'
    kindElement.textContent = kind
    const textElement = document.createElement('span')
    textElement.className = 'import-step-text'
    textElement.textContent = text
    item.append(numberElement, kindElement, textElement)
    list.append(item)
  }
  return [list, savedAs(fileName), importKeys('Save', 'Cancel')]
}

// Why the Import was refused, and what to do about it.
function importRefusal ({ title, detail }: { title: string; detail: string }) {
  const titleElement = document.createElement('div')
  titleElement.className = 'import-title'
  titleElement.textContent = title
  const detailElement = document.createElement('div')
  detailElement.className = 'import-detail'
  detailElement.textContent = detail
  return [titleElement, detailElement, importKeys('Pick another file', 'Close')]
}

// Shows what an Import makes under its label, e.g. `Import Theme › name`, Enter saving it; or why the Import was
// refused, Enter picking another file. Escape cancels either. A search still in flight is dropped.
function openImport (opened: NonNullable<typeof shownImport>, label: string, panel: (string | Node)[]) {
  prompt = undefined
  picking = undefined
  settingPicked = undefined
  shownImport = opened
  searchCount += 1
  paletteResults = []
  renderPalette()
  paletteInput.readOnly = true
  paletteInput.placeholder = ''
  paletteInput.value = label
  paletteImport.replaceChildren(...panel)
  paletteImport.hidden = false
  showPalette()
}

// Shows the Theme file an Import makes under `Import Theme › name`, or why the Import was refused.
function openThemeImport (shown: ThemeImport) {
  const label = `Import Theme › ${shown.type === 'ready' ? shown.name : shown.sourceFileName}`
  const panel = shown.type === 'ready' ? themeImportPreview(shown) : importRefusal(themeImportRefusalMessage(shown))
  openImport({ of: 'theme', shown }, label, panel)
}

// Shows the Workflow an Import makes under `Import Workflow › name`, or why the Import was refused.
function openWorkflowImport (shown: ShownWorkflowImport) {
  const label = `Import Workflow › ${shown.type === 'ready' ? shown.name : shown.sourceFileName}`
  const panel =
    shown.type === 'ready' ? workflowImportPreview(shown) : importRefusal(workflowImportRefusalMessage(shown))
  openImport({ of: 'workflow', shown }, label, panel)
}

// Enter on the Import's panel: saves the file, or picks another file after a refusal.
function answerImport () {
  const answered = shownImport
  if (!answered) return
  closePalette()
  if (answered.shown.type === 'refused') {
    const action = answered.of === 'theme' ? 'importTheme' : 'importWorkflow'
    const label = answered.of === 'theme' ? 'Import Theme' : 'Import Workflow'
    blind.send({ type: 'choosePaletteResult', result: { type: 'action', action, label } })
  } else if (answered.of === 'theme') blind.send({ type: 'saveThemeImport' })
  else blind.send({ type: 'saveWorkflowImport' })
}

// The focused Pane's terminal takes the keyboard back. A drag under way ends without moving the palette, and a search
// still in flight is dropped, so it can't show the palette again.
function closePalette () {
  if (palette.hidden) return
  palette.hidden = true
  searchCount += 1
  prompt = undefined
  picking = undefined
  settingPicked = undefined
  leaveImport()
  paletteDrag = undefined
  if (focusedPaneId) terminals.get(focusedPaneId)?.terminal.focus()
}

// Closing without a choice, by Escape, by its shortcut or by clicking away. Choosing closes the palette first, so a blur that follows
// isn't taken for one.
function dismissPalette () {
  if (palette.hidden) return
  closePalette()
  blind.send({ type: 'dismissPalette' })
}

// The typed text answers the prompt that was showing; `closePalette` clears it. A Workflow's required placeholder
// answered empty, or a new Workflow's name answered blank, keeps its prompt open.
function answerPrompt (shown: PalettePrompt) {
  const answer = paletteInput.value
  if (shown.type === 'askWorkflowValue' && !shown.optional && answer === '') return
  if (shown.type === 'askWorkflowName' && answer.trim() === '') return
  closePalette()
  blind.send({ type: 'answerPalettePrompt', prompt: shown, answer })
}

// Does nothing once the palette has closed, e.g. by Escape while Enter waited for a search. Choosing where the user
// already is does nothing either, nor does choosing a notice, and leaves the palette open, as copying a part of the
// Build does. Choosing a setting lists its values, and choosing one of those keeps it and goes back to the settings.
function chooseResult (index: number) {
  const result = paletteResults[index]
  if (palette.hidden || !result || isCurrent(result) || isNotice(result)) return
  if (result.type === 'build') return blind.send({ type: 'choosePaletteResult', result })
  if (result.type === 'setting') return openSettingValues(result)
  const setting = settingPicked
  if (setting !== undefined) {
    blind.send({ type: 'choosePaletteResult', result })
    return openSettingsList(setting)
  }
  closePalette()
  blind.send({ type: 'choosePaletteResult', result })
}

// Escape goes back from a setting's values to the settings list, and otherwise closes the palette.
function escapePalette () {
  if (settingPicked === undefined) return dismissPalette()
  backToSettingsList(settingPicked)
}

function moveSelection (offset: number) {
  const count = paletteResults.length
  if (count === 0) return
  selectedResult = (selectedResult + offset + count) % count
  renderPalette()
  previewSelectedChoice()
}

paletteInput.addEventListener('input', () => {
  if (!prompt) searchPalette()
})
paletteInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') escapePalette()
  else if (event.key === 'Enter' && prompt) answerPrompt(prompt)
  else if (prompt) return
  else if (event.key === 'Enter' && shownImport) answerImport()
  else if (shownImport) return
  else if (event.key === 'ArrowDown') moveSelection(1)
  else if (event.key === 'ArrowUp') moveSelection(-1)
  else if (event.key === 'Enter') latestSearch.then(() => chooseResult(selectedResult))
  else return
  event.preventDefault()
})
// Clicks inside the palette keep the input focused; clicking a Pane, or the app hiding, closes the palette. Pressing
// its edge, around the input and the results, with the primary button starts dragging it up or down.
palette.addEventListener('mousedown', (event) => {
  if (event.target !== paletteInput) event.preventDefault()
  if (event.target === palette && event.button === 0) {
    paletteDrag = { pointerY: event.clientY, from: shownPalettePosition }
  }
})
window.addEventListener('mousemove', (event) => {
  if (!paletteDrag || event.clientY === paletteDrag.pointerY) return
  paletteDrag.to = paletteDrag.from + (event.clientY - paletteDrag.pointerY) / innerHeight
  placePalette()
})
// Every Session's window takes the position the drag ended at, as shown. A press that moved nothing keeps the position
// as it was, which a window too short for it shows higher.
window.addEventListener('mouseup', () => {
  if (!paletteDrag) return
  const moved = paletteDrag.to !== undefined && paletteDrag.to !== paletteDrag.from
  paletteDrag = undefined
  if (!moved) return
  palettePosition = shownPalettePosition
  blind.send({ type: 'movePalette', position: shownPalettePosition })
})
paletteInput.addEventListener('blur', dismissPalette)

const activitySidebar = document.getElementById('activity-sidebar')!
const activitySidebarBackdrop = document.getElementById('activity-sidebar-backdrop')!
// What the Activity Sidebar lists, as the Session's view last said, open or not.
let activitySidebarRows: ActivitySidebarRow[] = []
// The Pane the selected row stands for, while the Activity Sidebar is open and lists any.
let selectedActivityPane: PaneId | undefined

function activitySidebarIsOpen () {
  return activitySidebar.classList.contains('open')
}

function renderActivitySidebar () {
  if (activitySidebarRows.length === 0) {
    const empty = document.createElement('li')
    empty.className = 'activity-row heading'
    empty.textContent = 'No Activity'
    activitySidebar.replaceChildren(empty)
    return
  }
  activitySidebar.replaceChildren(
    ...activitySidebarRows.map(({ label, level, paneId, group, hiddenTab }) => {
      const element = document.createElement('li')
      element.className = group ? 'activity-row group' : `activity-row level-${level}`
      element.classList.toggle('heading', paneId === undefined)
      element.classList.toggle('hidden-tab', hiddenTab === true)
      element.classList.toggle('selected', paneId !== undefined && paneId === selectedActivityPane)
      element.textContent = label
      element.title = label
      return element
    })
  )
  activitySidebar.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
}

// Takes the keyboard, with its first row selected, closing the Command Palette and the Overview. It slides in, however
// it last closed.
function openActivitySidebar () {
  dismissPalette()
  hideOverview()
  selectedActivityPane = selectionAfter([], activitySidebarRows, undefined)
  renderActivitySidebar()
  activitySidebar.classList.remove('instant')
  activitySidebar.classList.add('open')
  activitySidebarBackdrop.hidden = false
  activitySidebar.focus()
}

// Leaves the keyboard where it went, e.g. to the Command Palette or the find bar.
function hideActivitySidebar () {
  activitySidebar.classList.remove('open')
  activitySidebarBackdrop.hidden = true
}

// The focused Pane's terminal takes the keyboard back.
function closeActivitySidebar () {
  if (!activitySidebarIsOpen()) return
  hideActivitySidebar()
  if (focusedPaneId) terminals.get(focusedPaneId)?.terminal.focus()
}

// Without sliding out, as the window loses focus: it may be hidden by then, and would finish sliding once shown again.
function closeActivitySidebarAtOnce () {
  activitySidebar.classList.add('instant')
  closeActivitySidebar()
}

function toggleActivitySidebar () {
  if (activitySidebarIsOpen()) closeActivitySidebar()
  else openActivitySidebar()
}

// Closes first, so the jump finds the keyboard with the Pane's terminal.
function chooseActivitySidebarPane (paneId: PaneId | undefined) {
  if (paneId === undefined || !activitySidebarIsOpen()) return
  closeActivitySidebar()
  blind.send({ type: 'chooseActivitySidebarPane', paneId })
}

// Kept while closed, for the next opening. While open, the rows change in place and the selection follows its Pane, or
// the nearest row left when its Pane's Activity clears.
function updateActivitySidebar (rows: ActivitySidebarRow[]) {
  const previous = activitySidebarRows
  activitySidebarRows = rows
  if (!activitySidebarIsOpen()) return
  selectedActivityPane = selectionAfter(previous, rows, selectedActivityPane)
  renderActivitySidebar()
}

activitySidebar.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    selectedActivityPane = movedSelection(activitySidebarRows, selectedActivityPane, event.key === 'ArrowDown' ? 1 : -1)
    renderActivitySidebar()
  } else if (event.key === 'Enter') chooseActivitySidebarPane(selectedActivityPane)
  else if (event.key === 'Escape') closeActivitySidebar()
  else return
  event.preventDefault()
})
// Clicks do nothing, on purpose: the keyboard is the only way to use it. Clicks inside keep the keyboard with the
// sidebar. A click outside lands on the backdrop, which swallows it, so it reaches nothing beneath.
activitySidebar.addEventListener('mousedown', (event) => event.preventDefault())
activitySidebarBackdrop.addEventListener('mousedown', (event) => event.preventDefault())
// The keyboard going elsewhere closes it: to the Command Palette or the find bar, which keep it, or out of the window,
// as the app hides, another Session's window takes its place, or another app is clicked, which leaves the focused
// Pane's terminal to take it back when the window does.
activitySidebar.addEventListener('focusout', (event) => {
  if (event.relatedTarget === null) closeActivitySidebarAtOnce()
  else hideActivitySidebar()
})
window.addEventListener('blur', closeActivitySidebarAtOnce)

const overview = document.getElementById('overview')!
const overviewBackdrop = document.getElementById('overview-backdrop')!
// What the Overview lists, as the Session's view last said, open or not.
let overviewRows: OverviewRow[] = []

function overviewIsOpen () {
  return overview.classList.contains('open')
}

// Each Session's heading, then its Tabs under it, a Thinking Tab's title followed by a loader. Rows can't be selected.
function renderOverview () {
  overview.replaceChildren(
    ...overviewRows.map(({ label, level, hiddenTab, thinking }) => {
      const element = document.createElement('li')
      element.className = `overview-row level-${level}`
      element.classList.toggle('hidden-tab', hiddenTab === true)
      const title = document.createElement('span')
      title.className = 'overview-title'
      title.textContent = label
      element.title = label
      element.append(title)
      if (thinking) {
        const loader = document.createElement('span')
        loader.className = 'overview-loader'
        element.append(loader)
      }
      return element
    })
  )
}

// Takes the keyboard, closing the Command Palette and the Activity Sidebar. It slides in, however it last closed.
function openOverview () {
  dismissPalette()
  hideActivitySidebar()
  renderOverview()
  overview.scrollTop = 0
  overview.classList.remove('instant')
  overview.classList.add('open')
  overviewBackdrop.hidden = false
  overview.focus()
}

// Leaves the keyboard where it went, e.g. to the Activity Sidebar or the Command Palette.
function hideOverview () {
  overview.classList.remove('open')
  overviewBackdrop.hidden = true
}

// The focused Pane's terminal takes the keyboard back.
function closeOverview () {
  if (!overviewIsOpen()) return
  hideOverview()
  if (focusedPaneId) terminals.get(focusedPaneId)?.terminal.focus()
}

// Without sliding out, as the window loses focus, as the Activity Sidebar does.
function closeOverviewAtOnce () {
  overview.classList.add('instant')
  closeOverview()
}

function toggleOverview () {
  if (overviewIsOpen()) closeOverview()
  else openOverview()
}

// Kept while closed, for the next opening. While open, the rows change in place.
function updateOverview (rows: OverviewRow[]) {
  overviewRows = rows
  if (overviewIsOpen()) renderOverview()
}

// The keyboard scrolls it, Up and Down by a Tab's row and Page Up and Page Down by what it shows; Escape closes it, as
// Cmd+O does from the core. Every other key it holds goes nowhere, but for those with Cmd, which the application menu
// still takes, e.g. Cmd+Q.
overview.addEventListener('keydown', (event) => {
  const row = overview.querySelector<HTMLElement>('.overview-row.level-1')?.offsetHeight ?? 0
  const scrolls: Record<string, number> = {
    ArrowUp: -row,
    ArrowDown: row,
    PageUp: -overview.clientHeight,
    PageDown: overview.clientHeight,
  }
  if (event.key === 'Escape') closeOverview()
  else if (event.key in scrolls) overview.scrollBy({ top: scrolls[event.key] })
  if (!event.metaKey) event.preventDefault()
})
// Clicks do nothing, as in the Activity Sidebar, and a click outside lands on the backdrop, which swallows it. The wheel
// still scrolls it.
overview.addEventListener('mousedown', (event) => event.preventDefault())
overviewBackdrop.addEventListener('mousedown', (event) => event.preventDefault())
// The keyboard going elsewhere closes it, as it closes the Activity Sidebar.
overview.addEventListener('focusout', (event) => {
  if (event.relatedTarget === null) closeOverviewAtOnce()
  else hideOverview()
})
window.addEventListener('blur', closeOverviewAtOnce)

const quitDialog = document.getElementById('quit-dialog')!
const quitBackdrop = document.getElementById('quit-backdrop')!

// A Session the quit confirmation names: with programs, a section that opens to list them, open from the start when
// it's the only Session named; without, its label alone.
function quitSessionElement (session: QuitSession, open: boolean) {
  if (session.programs.length === 0) {
    const element = document.createElement('div')
    element.className = 'quit-session'
    element.textContent = session.label
    return element
  }
  const element = document.createElement('details')
  element.className = 'quit-session'
  element.open = open
  const summary = document.createElement('summary')
  summary.textContent = quitSessionSummary(session)
  const programs = document.createElement('ul')
  programs.replaceChildren(
    ...session.programs.map((program) => {
      const item = document.createElement('li')
      item.className = 'quit-program'
      item.textContent = programLabel(program)
      return item
    })
  )
  element.append(summary, programs)
  return element
}

// The keys that answer the confirmation, each also clickable: Return confirms and Escape cancels.
function quitKeys (confirm: string) {
  const keys = document.createElement('div')
  keys.className = 'import-keys'
  for (const [key, label, confirmed] of [
    ['⏎', confirm, true],
    ['esc', 'Cancel', false],
  ] as const) {
    const button = document.createElement('span')
    button.className = 'import-key'
    const kbd = document.createElement('kbd')
    kbd.textContent = key
    button.append(kbd, label)
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
      answerQuit(confirmed)
    })
    keys.append(button)
  }
  return keys
}

// Takes the keyboard, over everything else in the window, until answered.
function openQuitDialog (asked: QuitPrompt) {
  dismissPalette()
  closeActivitySidebar()
  closeOverview()
  closeFind()
  const { title, detail, lists, confirm } = quitPromptText(asked)
  const titleElement = document.createElement('div')
  titleElement.className = 'quit-title'
  titleElement.textContent = title
  const detailElement = document.createElement('div')
  detailElement.className = 'quit-detail'
  detailElement.textContent = detail
  const onlyOne = lists.flatMap((list) => list.sessions).length === 1
  const listsElement = document.createElement('div')
  listsElement.className = 'quit-lists'
  for (const { heading, sessions } of lists) {
    if (heading) {
      const headingElement = document.createElement('div')
      headingElement.className = 'quit-heading'
      headingElement.textContent = heading
      listsElement.append(headingElement)
    }
    listsElement.append(...sessions.map((session) => quitSessionElement(session, onlyOne)))
  }
  quitDialog.replaceChildren(titleElement, detailElement, listsElement, quitKeys(confirm))
  quitDialog.hidden = false
  quitBackdrop.hidden = false
  quitDialog.focus()
}

// The focused Pane's terminal takes the keyboard back once the quit is cancelled.
function answerQuit (confirmed: boolean) {
  if (quitDialog.hidden) return
  quitDialog.hidden = true
  quitBackdrop.hidden = true
  if (!confirmed && focusedPaneId) terminals.get(focusedPaneId)?.terminal.focus()
  blind.send({ type: 'answerQuit', confirmed })
}

// Return confirms, wherever the keyboard is within the dialog, a section's line included.
quitDialog.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') answerQuit(true)
  else if (event.key === 'Escape') answerQuit(false)
  else return
  event.preventDefault()
})
// Clicks inside keep the keyboard with the dialog; the backdrop takes every other click in the window.
quitDialog.addEventListener('mousedown', (event) => {
  if (event.target === quitDialog) event.preventDefault()
})
quitBackdrop.addEventListener('mousedown', (event) => event.preventDefault())

// A message type with no case fails the typecheck, so every one the window can be sent is handled.
function handleWindowMessage (message: WindowMessage) {
  switch (message.type) {
    case 'sessionView':
      return render(message.view)
    case 'windowSettings':
      return applyWindowSettings(message.settings)
    case 'theme':
      return applyTheme(message.theme)
    case 'palettePosition':
      return movePaletteTo(message.position)
    case 'togglePalette':
      return togglePalette()
    case 'closePalette':
      return dismissPalette()
    case 'askSessionName':
    case 'askTabTitle':
    case 'askWorkflowValue':
    case 'askWorkflowName':
      return openPrompt(message)
    case 'pickSetting':
      return openSettingsList()
    case 'pickTheme':
      return openPicker('theme', theme.name)
    case 'pickMenuBarIcon':
      return openPicker('menuBarIcon', message.icon)
    case 'pickActivitySound':
      return openPicker('activitySound', message.sound)
    case 'pickBuild':
      return openPicker('build')
    case 'pickWorkflow':
      return openPicker(message.edit ? 'workflowToEdit' : 'workflow')
    case 'toggleActivitySidebar':
      return toggleActivitySidebar()
    case 'toggleOverview':
      return toggleOverview()
    case 'showSessionSwitcher':
      return showSessionSwitcher(message.view)
    case 'hideSessionSwitcher':
      return hideSessionSwitcher()
    case 'findInPane':
      return toggleFind(message.paneId)
    case 'clearScreen':
      return clearPaneScreen(message.paneId)
    case 'copy':
      return copySelection()
    case 'showCopyBanner':
      return showBanner('Copied!', { overPalette: true })
    case 'showBanner':
      return showBanner(message.text)
    case 'showThemeImport':
      return openThemeImport(message.themeImport)
    case 'showWorkflowImport':
      return openWorkflowImport(message.workflowImport)
    case 'paneData':
      return writeToTerminal(message.paneId, message.data)
    case 'paste':
      return paste(message.text)
    case 'flushScrollback':
      terminals.forEach((pane, paneId) => reportScrollback(paneId, pane))
      return blind.send({ type: 'scrollbackFlushed' })
    case 'askQuit':
      return openQuitDialog(message.asked)
    case 'showSessionBanner':
      return showBanner(message.label)
    default:
      return message satisfies never
  }
}

applyChromeColours(theme)
blind.listen(handleWindowMessage)
window.addEventListener('resize', () => {
  for (const pane of terminals.values()) pane.fit.fit()
  placePalette()
})
