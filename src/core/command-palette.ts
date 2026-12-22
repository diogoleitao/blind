import { type PaletteAction as PaletteAppAction, paletteActionLabels } from './app-actions'
import type { ActivitySound, MenuBarIcon } from './config'
import { invalidMark } from './editable-settings'
import type { PaneId, SessionId, TabId } from './state'
import { type ThemeImport, themeImportRefusalMessage } from './theme-import'
import type { Theme } from './themes'
import {
  type Step,
  type WorkflowImport,
  workflowImportRefusalMessage,
  type Placeholder as WorkflowPlaceholder,
} from './workflows'

// How deep a result sits in the Command Palette's nested view: 0 at the top, 1 under a Session, 2 under a Tab.
export type PaletteLevel = 0 | 1 | 2

// The mark the Command Palette shows before a Session's, Tab's, Pane's or Workflow's name, by its kind.
export const kindMarkers = { session: 'Ⓢ', tab: 'Ⓣ', pane: 'Ⓟ', workflow: 'Ⓦ' } as const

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
  | { type: 'action'; action: PaletteAppAction; label: string; level?: PaletteLevel }
  // A Theme, labelled with its name.
  | { type: 'theme'; name: string; label: string; inEffect: boolean }
  | { type: 'menuBarIcon'; icon: MenuBarIcon; label: string; inEffect: boolean }
  // An Activity sound, labelled with its name.
  | { type: 'activitySound'; sound: ActivitySound; label: string; inEffect: boolean }
  // A part of a Build, e.g. `Commit: 45e9d74`, with what choosing it copies.
  | { type: 'build'; label: string; copies: string }
  // A Workflow, labelled with its name, which choosing starts, or, with `edit`, opens its Workflow file for editing.
  | { type: 'workflow'; name: string; label: string; marker?: KindMarker; edit?: true }
  // A setting, labelled with its name, e.g. `pane.scrollBar`, with its value as shown and its description. `invalid`
  // marks one the settings file gets wrong, whose value is its default.
  | { type: 'setting'; name: string; label: string; value: string; description: string; invalid: boolean }
  // Why nothing can be chosen, e.g. why the settings can't be changed, which the Command Palette lists but never
  // chooses. `inEffect` marks one showing the value in effect.
  | { type: 'settingNotice'; label: string; inEffect?: boolean }
  // A value for the setting, which choosing sets in the settings file, labelled as the settings list shows it.
  | { type: 'settingValue'; setting: string; value: unknown; label: string; inEffect: boolean }

// What the Command Palette lists: everything it offers, the Themes, the menu bar icons, the Activity sounds, the Build,
// the Workflows to start or, with `edit`, to edit, the settings, or the values of one setting, as the settings list
// names it.
export type PaletteSearch =
  | { type: 'everything' }
  | { type: 'themes' }
  | { type: 'menuBarIcons' }
  | { type: 'activitySounds' }
  | { type: 'build' }
  | { type: 'workflows'; edit?: true }
  | { type: 'settings' }
  | { type: 'settingValues'; setting: string }

// Where the Command Palette's rows come from: the results that match the text typed, in the order they're offered.
export interface PaletteSource {
  search(search: PaletteSearch, text: string): PaletteResult[];
}

// What the palette lists while it's open, narrowed by what's typed. `setting` names the setting whose values it lists,
// chosen from the settings list, which choosing a value or Escape goes back to.
interface Listing {
  type: 'listing';
  search: PaletteSearch;
  setting?: string;
}

// The settings whose values the Theme, menu bar icon and Activity sound pickers list, previewing them as they do.
const settingPickers: Record<string, PaletteSearch> = {
  theme: { type: 'themes' },
  menuBarIcon: { type: 'menuBarIcons' },
  'activity.sound': { type: 'activitySounds' },
}

const settingsList: Listing = { type: 'listing', search: { type: 'settings' } }

// What the palette asks for in place of a search, which lists nothing: the name of the palette's Session, the Tab's
// title, the name of a new Workflow in the palette's Session, or the value of the first of a starting Workflow's
// placeholders, in order, without one among the values given so far.
type Asked = { type: 'sessionName' } | { type: 'tabTitle'; tabId: TabId } | { type: 'workflowName' } | WorkflowValue

// A starting Workflow's placeholder value asked for, by the Workflow's name, with its placeholders in order and the
// values given so far.
interface WorkflowValue {
  type: 'workflowValue';
  workflow: string;
  placeholders: WorkflowPlaceholder[];
  values: Record<string, string>;
}

// A prompt, answered with the text typed.
interface Prompt {
  type: 'prompt';
  asked: Asked;
}

// A Step as an Import shows it: numbered from 1, its kind, and its text, or its action's label with any text after `›`,
// placeholders as written.
export interface ShownStep {
  number: number;
  kind: 'Type' | 'Action';
  text: string;
}

// The Theme file or the Workflow file a picked file makes, to be saved, or why its Import was refused.
export type ShownImport = { of: 'theme'; shown: ThemeImport } | { of: 'workflow'; shown: WorkflowImport }

// The App Action that Imports each kind of file, which names the Import and which Enter runs again after a refusal.
const importActions: Record<ShownImport['of'], PaletteAppAction> = { theme: 'importTheme', workflow: 'importWorkflow' }

// An Import shown, which lists nothing. Enter saves a ready one, or picks another file after a refusal.
interface ImportMode {
  type: 'import';
  shown: ShownImport;
}

type PaletteMode = Listing | Prompt | ImportMode

// The open palette: what it lists, the text typed, the results it lists, the one selected, and whether its results are
// due to be built from the source, with what to select once they are: the choice in effect, a given choice, or else
// the first row. `previewed` is the choice the selection last previewed, and `preview` the Theme and menu bar icon in
// effect while it's open.
interface OpenPalette {
  mode: PaletteMode;
  text: string;
  results: PaletteResult[];
  selected: number;
  due: boolean;
  select?: 'inEffect' | { choice: string };
  previewed?: string;
  preview: { theme?: string; menuBarIcon?: MenuBarIcon };
}

// The Command Palette, closed or open in one Session's window. `entry` counts the modes it has entered, so a window
// can tell a new one from a view of the one it shows. `sessionId` is the Session whose window shows it, or last did.
export interface CommandPalette {
  entry: number;
  sessionId?: SessionId;
  open?: OpenPalette;
}

// What changes the palette: what its window sends, and what core opens and closes it with. The opening App Action
// toggles it in the Session's window.
export type PaletteInput =
  | { type: 'toggle'; sessionId: SessionId }
  // Lists what the search offers in the Session's window.
  | { type: 'pick'; sessionId: SessionId; search: PaletteSearch }
  // Closes it from any mode, as Escape does from all but a setting's values.
  | { type: 'close' }
  // Asks for the Session's name in its window, offering the suggestion.
  | { type: 'askSessionName'; sessionId: SessionId; suggestion: string }
  // Asks for the title of the Tab, in the Session, in its window, offering the suggestion.
  | { type: 'askTabTitle'; sessionId: SessionId; tabId: TabId; suggestion: string }
  // Asks for a new Workflow's name in the Session's window.
  | { type: 'askWorkflowName'; sessionId: SessionId }
  // Asks for a value for each of the Workflow's placeholders in turn in the Session's window, then runs it.
  | { type: 'askWorkflowValues'; sessionId: SessionId; workflow: string; placeholders: WorkflowPlaceholder[] }
  // Shows the Import in the Session's window.
  | ({ type: 'showImport'; sessionId: SessionId } & ShownImport)
  | PaletteWindowInput

// What the palette's window sends, from the Session whose window it is: the text typed, on every input event; the
// selection moved by a step, +1 down and -1 up; Enter; Escape; the palette closed by the window, e.g. as it lost the
// keyboard; and a row pressed, by its position.
export type PaletteWindowInput =
  | { type: 'paletteTyped'; sessionId: SessionId; text: string }
  | { type: 'paletteMoved'; sessionId: SessionId; step: number }
  | { type: 'paletteEntered'; sessionId: SessionId }
  | { type: 'paletteEscaped'; sessionId: SessionId }
  | { type: 'paletteClosed'; sessionId: SessionId }
  | { type: 'paletteRowClicked'; sessionId: SessionId; row: number }

// Every type of input the palette's window sends; one missing fails the typecheck.
const paletteWindowInputTypes: Record<PaletteWindowInput['type'], true> = {
  paletteTyped: true,
  paletteMoved: true,
  paletteEntered: true,
  paletteEscaped: true,
  paletteClosed: true,
  paletteRowClicked: true,
}

// Whether the input is one the palette's window sent.
export function isPaletteWindowInput (input: PaletteInput): input is PaletteWindowInput {
  return Object.hasOwn(paletteWindowInputTypes, input.type)
}

// What core carries out for the palette: what choosing a row does, and copying a part of the Build.
export type CommandPaletteAction =
  | { type: 'jumpToSession'; sessionId: SessionId }
  | { type: 'jumpToTab'; tabId: TabId }
  | { type: 'jumpToPane'; paneId: PaneId }
  | { type: 'runAppAction'; action: PaletteAppAction }
  | { type: 'chooseTheme'; name: string }
  | { type: 'chooseMenuBarIcon'; icon: MenuBarIcon }
  | { type: 'chooseActivitySound'; sound: ActivitySound }
  // Sets the setting, as the settings list names it, to the value.
  | { type: 'setSetting'; setting: string; value: unknown }
  // Previews the sound the selection moved to.
  | { type: 'playActivitySound'; sound: ActivitySound }
  | { type: 'startWorkflow'; name: string }
  | { type: 'editWorkflow'; name: string }
  | { type: 'copy'; text: string }
  | { type: 'renameSession'; sessionId: SessionId; name: string }
  | { type: 'renameTab'; tabId: TabId; title: string }
  // Makes a Workflow file for a new Workflow of the name, telling the Session's window when it can't.
  | { type: 'newWorkflow'; sessionId: SessionId; name: string }
  // Runs the Workflow with a value for each of its placeholders, by name.
  | { type: 'runWorkflow'; name: string; values: Record<string, string> }
  // Saves an imported Theme file to the themes folder, or Workflow file to the workflows folder.
  | { type: 'saveFile'; of: ShownImport['of']; fileName: string; text: string }

// The palette and what core must carry out for it.
interface PaletteChange {
  palette: CommandPalette;
  actions: CommandPaletteAction[];
}

// One row as the window draws it: its label; what places it, e.g. a Tab's Session; its kind, e.g. `Current Tab`; its
// kind's marker; whether it has Activity, is the choice in effect, is where the user already is, is a notice or is of a
// Hidden Tab; its level in the nested view and whether deeper rows follow it there; and the description of the setting
// it is while it's selected.
export interface PaletteRow {
  label: string;
  detail: string;
  kind: string;
  marker?: KindMarker;
  activity: boolean;
  inEffect: boolean;
  current: boolean;
  notice: boolean;
  hiddenTab: boolean;
  level?: PaletteLevel;
  parent: boolean;
  description?: string;
}

// What the palette's input starts each entry with: its text, what it shows while empty, and whether it takes typing.
export interface PaletteInputField {
  text: string;
  placeholder: string;
  readOnly: boolean;
}

// What the panel under the palette's input draws for an Import: a ready Theme, in its own colours, or a ready
// Workflow's Steps, each with the name of the file it will be saved as; or why the Import was refused.
export type PalettePanel =
  | { type: 'theme'; theme: Theme; fileName: string }
  | { type: 'workflow'; steps: ShownStep[]; fileName: string }
  | { type: 'refused'; title: string; detail: string }

// What the palette's window shows: whether the palette shows; its entry, which goes up with each new mode, and the
// input for that entry; its rows with the one selected; and the panel an Import draws.
export interface PaletteView {
  shown: boolean;
  entry: number;
  input?: PaletteInputField;
  rows: PaletteRow[];
  selected: number;
  panel?: PalettePanel;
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

// What the input shows while empty, for what's listed.
const searchPlaceholders: Record<PaletteSearch['type'], string> = {
  everything: '',
  themes: 'Theme',
  menuBarIcons: 'Menu bar icon',
  activitySounds: 'Activity sound',
  build: 'Build',
  workflows: 'Workflow',
  settings: 'Setting',
  settingValues: 'Value',
}

// The palette after the input, with what core must carry out for it.
export function paletteAfter (palette: CommandPalette, input: PaletteInput): PaletteChange {
  switch (input.type) {
    case 'toggle':
      if (palette.open && palette.sessionId === input.sessionId) return change(closedPalette(palette))
      return change(inMode(palette, input.sessionId, { type: 'listing', search: { type: 'everything' } }))
    case 'pick':
      return change(inMode(palette, input.sessionId, { type: 'listing', search: input.search }, { select: 'inEffect' }))
    case 'askSessionName':
      return prompting(palette, input.sessionId, { type: 'sessionName' }, input.suggestion)
    case 'askTabTitle':
      return prompting(palette, input.sessionId, { type: 'tabTitle', tabId: input.tabId }, input.suggestion)
    case 'askWorkflowName':
      return prompting(palette, input.sessionId, { type: 'workflowName' })
    case 'askWorkflowValues': {
      const { sessionId, workflow, placeholders } = input
      return askedForNextValue(palette, sessionId, { type: 'workflowValue', workflow, placeholders, values: {} })
    }
    case 'showImport':
      return change(inMode(palette, input.sessionId, { type: 'import', shown: shownImportOf(input) }))
    case 'close':
      return change(palette.open ? closedPalette(palette) : palette)
    default: {
      const { open } = palette
      if (!open || input.sessionId !== palette.sessionId) return change(palette)
      if (open.mode.type === 'import') return importInputTaken(palette, open.mode.shown, input)
      if (open.mode.type === 'prompt') return promptInputTaken(palette, open, open.mode.asked, input)
      return listingInputTaken(palette, open, open.mode, input)
    }
  }
}

// The prompt in the Session's window, its input starting with the text given.
function prompting (palette: CommandPalette, sessionId: SessionId, asked: Asked, text = ''): PaletteChange {
  return change(inMode(palette, sessionId, { type: 'prompt', asked }, { text }))
}

// Asks for the next placeholder's value, or, with every value in, closes the palette and runs the Workflow.
function askedForNextValue (palette: CommandPalette, sessionId: SessionId, value: WorkflowValue): PaletteChange {
  if (nextPlaceholder(value)) return prompting(palette, sessionId, value)
  const closed = palette.open ? closedPalette(palette) : palette
  return change(closed, [{ type: 'runWorkflow', name: value.workflow, values: value.values }])
}

// The first of the Workflow's placeholders still without a value.
function nextPlaceholder ({ placeholders, values }: WorkflowValue) {
  return placeholders.find(({ name }) => !Object.hasOwn(values, name))
}

// The palette with what core must carry out for it, nothing unless given.
function change (palette: CommandPalette, actions: CommandPaletteAction[] = []): PaletteChange {
  return { palette, actions }
}

// The Import the input shows, without what else the input carries.
function shownImportOf (input: Extract<PaletteInput, { type: 'showImport' }>): ShownImport {
  return input.of === 'theme' ? { of: 'theme', shown: input.shown } : { of: 'workflow', shown: input.shown }
}

// What a window input does while an Import shows: Enter closes it, saving a ready one's file or running Import Theme or
// Import Workflow again after a refusal, and Escape closes it, as the window's closing does, dropping it. It takes no
// typing and lists no rows to move through or click.
function importInputTaken (palette: CommandPalette, { of, shown }: ShownImport, input: PaletteWindowInput): PaletteChange {
  switch (input.type) {
    case 'paletteEntered': {
      const action: CommandPaletteAction =
        shown.type === 'ready'
          ? { type: 'saveFile', of, fileName: shown.fileName, text: shown.text }
          : { type: 'runAppAction', action: importActions[of] }
      return change(closedPalette(palette), [action])
    }
    case 'paletteEscaped':
    case 'paletteClosed':
      return change(closedPalette(palette))
    default:
      return change(palette)
  }
}

// What a window input does while the palette asks: typing changes the answer, Enter gives it, and Escape closes the
// prompt, as the window's closing does. It lists no rows to move through or click.
function promptInputTaken (
  palette: CommandPalette,
  open: OpenPalette,
  asked: Asked,
  input: PaletteWindowInput
): PaletteChange {
  switch (input.type) {
    case 'paletteTyped':
      return change({ ...palette, open: { ...open, text: input.text } })
    case 'paletteEntered':
      return answered(palette, asked, open.text)
    case 'paletteEscaped':
    case 'paletteClosed':
      return change(closedPalette(palette))
    default:
      return change(palette)
  }
}

// What the answer typed does. An empty or blank Workflow name keeps the prompt, as does an empty value for a required
// placeholder.
function answered (palette: CommandPalette, asked: Asked, answer: string): PaletteChange {
  switch (asked.type) {
    case 'sessionName':
      return change(closedPalette(palette), [{ type: 'renameSession', sessionId: palette.sessionId!, name: answer }])
    case 'tabTitle':
      return change(closedPalette(palette), [{ type: 'renameTab', tabId: asked.tabId, title: answer }])
    case 'workflowName':
      if (answer.trim() === '') return change(palette)
      return change(closedPalette(palette), [{ type: 'newWorkflow', sessionId: palette.sessionId!, name: answer }])
    case 'workflowValue': {
      const { name, optional } = nextPlaceholder(asked)!
      if (answer === '' && !optional) return change(palette)
      return askedForNextValue(palette, palette.sessionId!, { ...asked, values: { ...asked.values, [name]: answer } })
    }
  }
}

// What a window input does while the palette lists rows: typing makes rows due, moving the selection previews,
// Enter and a click choose, Escape goes back from a setting's values or else closes, as the window's closing does.
function listingInputTaken (
  palette: CommandPalette,
  open: OpenPalette,
  mode: Listing,
  input: PaletteWindowInput
): PaletteChange {
  switch (input.type) {
    case 'paletteTyped':
      return change({ ...palette, open: { ...open, text: input.text, due: true, select: undefined } })
    case 'paletteMoved': {
      const count = open.results.length
      if (count === 0) return change(palette)
      const { open: previewing, actions } = previewed({ ...open, selected: (((open.selected + input.step) % count) + count) % count })
      return change({ ...palette, open: previewing }, actions)
    }
    case 'paletteEntered':
      return chosen(palette, open, mode, open.selected)
    case 'paletteRowClicked':
      return chosen(palette, open, mode, input.row)
    case 'paletteEscaped':
      if (mode.setting !== undefined) return change(backToSettingsList(palette, mode.setting))
      return change(closedPalette(palette))
    case 'paletteClosed':
      return change(closedPalette(palette))
  }
}

// Choosing where the user already is does nothing, nor does choosing a notice, and leaves the palette open, as copying a
// part of the Build does. Choosing a setting lists its values, and choosing one of those goes back to the settings
// list. Any other row closes the palette. Each returns what choosing it does.
function chosen (palette: CommandPalette, open: OpenPalette, mode: Listing, row: number): PaletteChange {
  const result = open.results.at(row)
  if (row < 0 || !result || isCurrent(result) || result.type === 'settingNotice') return change(palette)
  if (result.type === 'build') return change(palette, [{ type: 'copy', text: result.copies }])
  if (result.type === 'setting') return change(inMode(palette, palette.sessionId!, valuesOf(result.name), { select: 'inEffect' }))
  const action = choosing(result)
  const actions = action ? [action] : []
  if (mode.setting !== undefined) return change(backToSettingsList(palette, mode.setting), actions)
  return change(closedPalette(palette), actions)
}

// The setting's values, listed by their own picker for those that have one.
function valuesOf (setting: string): Listing {
  return { type: 'listing', search: settingPickers[setting] ?? { type: 'settingValues', setting }, setting }
}

// The settings list, the setting selected.
function backToSettingsList (palette: CommandPalette, setting: string) {
  return inMode(palette, palette.sessionId!, settingsList, { select: { choice: setting } })
}

// What choosing the result does.
function choosing (result: PaletteResult): CommandPaletteAction | undefined {
  switch (result.type) {
    case 'session':
      return { type: 'jumpToSession', sessionId: result.sessionId }
    case 'tab':
      return { type: 'jumpToTab', tabId: result.tabId }
    case 'pane':
      return { type: 'jumpToPane', paneId: result.paneId }
    case 'action':
      return { type: 'runAppAction', action: result.action }
    case 'workflow':
      return { type: result.edit ? 'editWorkflow' : 'startWorkflow', name: result.name }
    case 'theme':
      return { type: 'chooseTheme', name: result.name }
    case 'menuBarIcon':
      return { type: 'chooseMenuBarIcon', icon: result.icon }
    case 'activitySound':
      return { type: 'chooseActivitySound', sound: result.sound }
    case 'settingValue':
      return { type: 'setSetting', setting: result.setting, value: result.value }
    default:
      return undefined
  }
}

// The Theme's name, the menu bar icon, the Activity sound, the setting or the setting's value a result is; absent for
// any other result.
function choiceOf (result: PaletteResult | undefined) {
  if (result?.type === 'theme') return result.name
  if (result?.type === 'menuBarIcon') return result.icon
  if (result?.type === 'activitySound') return result.sound
  if (result?.type === 'setting') return result.name
  if (result?.type === 'settingValue') return String(result.value)
  return undefined
}

// Puts the selected Theme or menu bar icon in effect, or plays the selected Activity sound. Only a selection moved to
// another choice previews it.
function previewed (open: OpenPalette): { open: OpenPalette; actions: CommandPaletteAction[] } {
  const result = open.results[open.selected]
  const choice = choiceOf(result)
  if (choice === undefined || choice === open.previewed) return { open, actions: [] }
  const previewing = { ...open, previewed: choice }
  if (result.type === 'theme') return { open: { ...previewing, preview: { ...open.preview, theme: result.name } }, actions: [] }
  if (result.type === 'menuBarIcon') {
    return { open: { ...previewing, preview: { ...open.preview, menuBarIcon: result.icon } }, actions: [] }
  }
  if (result.type === 'activitySound') return { open: previewing, actions: [{ type: 'playActivitySound', sound: result.sound }] }
  return { open: previewing, actions: [] }
}

// The Theme the palette previews; absent while it previews none.
export function previewedTheme (palette: CommandPalette) {
  return palette.open?.preview.theme
}

// The menu bar icon the palette previews; absent while it previews none.
export function previewedMenuBarIcon (palette: CommandPalette) {
  return palette.open?.preview.menuBarIcon
}

// Whether the result is the Current Session, Current Tab or Current Pane, which can be selected but not chosen.
function isCurrent (result: PaletteResult) {
  return 'current' in result && result.current
}

// How a new mode starts: the text its input starts with, nothing unless given, and what to select once its rows are
// built.
interface Entering {
  text?: string;
  select?: OpenPalette['select'];
}

// The palette in a new mode in the Session's window, closed in any other, with no preview, its rows due. The mode
// replaced goes with what it held: a prompt's values given, or an Import.
function inMode (
  palette: CommandPalette,
  sessionId: SessionId,
  mode: PaletteMode,
  { text = '', select }: Entering = {}
): CommandPalette {
  return {
    entry: palette.entry + 1,
    sessionId,
    open: { mode, text, results: [], selected: 0, due: true, select, preview: {} },
  }
}

// The palette closed, in a new entry, its window still known so the closing reaches it.
function closedPalette (palette: CommandPalette): CommandPalette {
  return { entry: palette.entry + 1, sessionId: palette.sessionId }
}

// Builds the palette's due rows from the source, and the view its window is sent, with what core must carry out for
// the selection the rows made: previewing an Activity sound typing selected.
export function paletteShown (palette: CommandPalette, source: PaletteSource) {
  const { open } = palette
  if (!open) return { palette, view: closedView(palette.entry), actions: [] }
  const { open: built, actions } = open.due ? builtFrom(source, open) : { open, actions: [] }
  return { palette: { ...palette, open: built }, view: viewOf(palette.entry, built), actions }
}

// The rows a new mode or typing made due, selected as `select` says. A selection made on entering counts as previewed;
// one made by typing previews the first row.
function builtFrom (source: PaletteSource, open: OpenPalette) {
  const results = open.mode.type === 'listing' ? source.search(open.mode.search, open.text) : []
  const built: OpenPalette = { ...open, results, due: false, select: undefined, selected: 0 }
  if (open.select === undefined) return previewed(built)
  const selected = Math.max(0, results.findIndex((result) => selects(open.select!, result)))
  return { open: { ...built, selected, previewed: choiceOf(results[selected]) }, actions: [] }
}

// Whether the result is the choice to select: one in effect, never a notice, or the choice given.
function selects (select: NonNullable<OpenPalette['select']>, result: PaletteResult) {
  if (select === 'inEffect') return result.type !== 'settingNotice' && 'inEffect' in result && result.inEffect
  return choiceOf(result) === select.choice
}

// What the window of a palette that closed is sent.
export function closedView (entry: number): PaletteView {
  return { shown: false, entry, rows: [], selected: 0 }
}

// What the input shows while empty, for what's asked.
function promptPlaceholder (asked: Asked) {
  switch (asked.type) {
    case 'sessionName':
      return 'Session name'
    case 'tabTitle':
      return 'Tab title, or empty to follow the running program'
    case 'workflowName':
      return 'New Workflow name'
    case 'workflowValue': {
      const { name, optional } = nextPlaceholder(asked)!
      return `${asked.workflow} › ${name}${optional ? ' (optional)' : ''}`
    }
  }
}

// The open palette's view. A setting's values are listed under its name, and a prompt lists no rows under what it asks.
// An Import lists none either: its label fills the input, which takes no typing, and its panel shows what it makes.
function viewOf (entry: number, open: OpenPalette): PaletteView {
  const { mode, text, results, selected } = open
  if (mode.type === 'import') {
    const { label, panel } = importView(mode.shown)
    return { shown: true, entry, input: { text: label, placeholder: '', readOnly: true }, rows: [], selected: 0, panel }
  }
  if (mode.type === 'prompt') {
    return { shown: true, entry, input: { text, placeholder: promptPlaceholder(mode.asked), readOnly: false }, rows: [], selected: 0 }
  }
  const placeholder = mode.setting ?? searchPlaceholders[mode.search.type]
  return {
    shown: true,
    entry,
    input: { text, placeholder, readOnly: false },
    rows: results.map((result, index) => rowOf(result, index === selected, Boolean(levelOf(results[index + 1])))),
    selected,
  }
}

// The Import's label, its App Action's title then the name of the Theme or Workflow it makes, e.g. `Import Theme ›
// name`, or of the file picked for a refused one; and its panel.
function importView (shownImport: ShownImport): { label: string; panel: PalettePanel } {
  const labelled = (name: string) => `${paletteActionLabels[importActions[shownImport.of]]} › ${name}`
  if (shownImport.of === 'theme') {
    const { shown } = shownImport
    if (shown.type === 'refused') {
      return { label: labelled(shown.sourceFileName), panel: { type: 'refused', ...themeImportRefusalMessage(shown) } }
    }
    return { label: labelled(shown.name), panel: { type: 'theme', theme: shown.theme, fileName: shown.fileName } }
  }
  const { shown } = shownImport
  if (shown.type === 'refused') {
    return { label: labelled(shown.sourceFileName), panel: { type: 'refused', ...workflowImportRefusalMessage(shown) } }
  }
  const { workflow, fileName } = shown
  return { label: labelled(workflow.name), panel: { type: 'workflow', steps: workflow.steps.map(shownStep), fileName } }
}

// A Step as an Import shows it, by its number from 1.
function shownStep (step: Step, index: number): ShownStep {
  const number = index + 1
  if ('type' in step) return { number, kind: 'Type', text: step.type }
  const label = paletteActionLabels[step.action]
  return { number, kind: 'Action', text: 'text' in step && step.text !== undefined ? `${label} › ${step.text}` : label }
}

// A nested Tab or Pane shows its title alone under its Session or Tab.
function rowOf (result: PaletteResult, selected: boolean, followedDeeper: boolean): PaletteRow {
  const level = levelOf(result)
  const current = isCurrent(result)
  const description = result.type === 'setting' && selected && result.description ? result.description : undefined
  return {
    label: result.label,
    detail: level === undefined ? detailOf(result) : '',
    kind: current ? `Current ${resultKinds[result.type]}` : resultKinds[result.type],
    ...('marker' in result && result.marker ? { marker: result.marker } : {}),
    activity: 'activity' in result && result.activity,
    inEffect: 'inEffect' in result && result.inEffect === true,
    current,
    notice: result.type === 'settingNotice',
    hiddenTab: 'hiddenTab' in result && result.hiddenTab === true,
    ...(level === undefined ? {} : { level }),
    parent: level === 0 && followedDeeper,
    ...(description === undefined ? {} : { description }),
  }
}

// How deep the result sits in the nested view; undefined outside it.
function levelOf (result: PaletteResult | undefined) {
  return result && 'level' in result ? result.level : undefined
}

// What places a result: a Closed Session's mark, a Tab's Session, a Pane's working directory and Session, or a
// setting's value, marked when the settings file gets it wrong.
function detailOf (result: PaletteResult) {
  if (result.type === 'session') return result.closed ? 'Closed' : ''
  if (result.type === 'tab') return result.sessionLabel
  if (result.type === 'pane') return `${result.workingDirectory} · ${result.sessionLabel}`
  if (result.type === 'setting') return `${result.value}${result.invalid ? invalidMark : ''}`
  return ''
}
