// What an App Action is, as plain data: its name, as the keyboard shortcuts file keys it; its title in the Command
// Palette, which offers exactly the App Actions with one; its default shortcut, null when it's unbound, and none for an
// App Action no key can be bound to; whether the Menu Bar Icon's menu offers it; whether an Action Step can run it;
// whether it takes text, which it asks for unless it's given some; and whether it needs a Tab to run on.
interface AppActionDefinition {
  readonly name: string;
  readonly label?: string;
  readonly shortcut?: string | null;
  readonly menuBar?: true;
  readonly actionStep?: true;
  readonly takesText?: true;
  readonly needs: 'nothing' | 'tab';
}

// The positions of the Tabs a key alone focuses, counting from 1.
export const tabNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const

export type TabNumber = (typeof tabNumbers)[number]

// Focusing the Tab at one of the first nine positions, by key alone.
function focusTabAction<Position extends TabNumber> (number: Position) {
  return { name: `focusTab${number}`, shortcut: `Cmd+${number}`, needs: 'tab' } as const
}

// Every App Action, in the order the Command Palette offers them, the keyboard shortcuts file lists them and the Menu
// Bar Icon's menu offers them after the Open Sessions.
//
// The default shortcuts are iTerm2's, plus Cmd+K for the Command Palette, Cmd+H for hiding a Tab and Cmd+Shift+K for
// clearing the screen. Cmd+Right and Cmd+Left move to the next and previous Tab, leaving Cmd+Shift+] and Cmd+Shift+[
// unbound. Next Session and Previous Session can't be bound: the Session Switcher's fixed shortcut has their keys.
// Toggle Activity Sidebar and Toggle Overview can't be bound either: their fixed shortcuts are Cmd+B and Cmd+O.
//
// An Action Step runs only the App Actions acting within the Workflow's own Session and Tab, each marked one by one, so
// that a new App Action isn't a Step until someone decides it should be.
export const appActions = [
  { name: 'openCommandPalette', shortcut: 'Cmd+K', needs: 'tab' },
  { name: 'newSession', label: 'New Session', shortcut: 'Cmd+N', menuBar: true, needs: 'nothing' },
  { name: 'renameSession', label: 'Rename Session', shortcut: null, actionStep: true, takesText: true, needs: 'tab' },
  { name: 'setSessionRoot', label: 'Set Session Root', shortcut: null, actionStep: true, needs: 'tab' },
  { name: 'clearSessionRoot', label: 'Clear Session Root', shortcut: null, actionStep: true, needs: 'tab' },
  { name: 'closeSession', label: 'Close Session', shortcut: null, needs: 'tab' },
  { name: 'deleteSession', label: 'Delete Session', shortcut: null, needs: 'tab' },
  { name: 'newTab', label: 'New Tab', shortcut: 'Cmd+T', needs: 'tab' },
  { name: 'renameTab', label: 'Rename Tab', shortcut: null, actionStep: true, takesText: true, needs: 'tab' },
  { name: 'clearTabTitle', label: 'Clear Tab Title', shortcut: null, actionStep: true, needs: 'tab' },
  { name: 'hideTab', label: 'Hide Tab', shortcut: 'Cmd+H', actionStep: true, needs: 'tab' },
  { name: 'splitPaneVertically', label: 'Split Pane Vertically', shortcut: 'Cmd+D', actionStep: true, needs: 'tab' },
  {
    name: 'splitPaneHorizontally',
    label: 'Split Pane Horizontally',
    shortcut: 'Cmd+Shift+D',
    actionStep: true,
    needs: 'tab',
  },
  { name: 'closePane', label: 'Close Pane', shortcut: 'Cmd+W', actionStep: true, needs: 'tab' },
  { name: 'nextSession', label: 'Next Session', needs: 'nothing' },
  { name: 'previousSession', label: 'Previous Session', needs: 'nothing' },
  { name: 'nextTab', label: 'Next Tab', shortcut: 'Cmd+Right', needs: 'tab' },
  { name: 'previousTab', label: 'Previous Tab', shortcut: 'Cmd+Left', needs: 'tab' },
  { name: 'nextPane', label: 'Next Pane', shortcut: 'Cmd+]', actionStep: true, needs: 'tab' },
  { name: 'previousPane', label: 'Previous Pane', shortcut: 'Cmd+[', actionStep: true, needs: 'tab' },
  { name: 'focusPaneLeft', label: 'Focus Pane Left', shortcut: 'Cmd+Alt+Left', actionStep: true, needs: 'tab' },
  { name: 'focusPaneRight', label: 'Focus Pane Right', shortcut: 'Cmd+Alt+Right', actionStep: true, needs: 'tab' },
  { name: 'focusPaneUp', label: 'Focus Pane Above', shortcut: 'Cmd+Alt+Up', actionStep: true, needs: 'tab' },
  { name: 'focusPaneDown', label: 'Focus Pane Below', shortcut: 'Cmd+Alt+Down', actionStep: true, needs: 'tab' },
  { name: 'toggleActivitySidebar', label: 'Toggle Activity Sidebar', needs: 'tab' },
  { name: 'toggleOverview', label: 'Toggle Overview', needs: 'tab' },
  { name: 'findInPane', label: 'Find in Pane', shortcut: 'Cmd+F', needs: 'tab' },
  { name: 'clearScreen', label: 'Clear Screen', shortcut: 'Cmd+Shift+K', actionStep: true, needs: 'tab' },
  { name: 'runWorkflow', label: 'Run Workflow', shortcut: null, needs: 'tab' },
  { name: 'editWorkflow', label: 'Edit Workflow', shortcut: null, needs: 'tab' },
  { name: 'newWorkflow', label: 'New Workflow', shortcut: null, needs: 'tab' },
  { name: 'importWorkflow', label: 'Import Workflow', shortcut: null, needs: 'tab' },
  { name: 'copy', shortcut: 'Cmd+C', needs: 'tab' },
  { name: 'paste', shortcut: 'Cmd+V', needs: 'tab' },
  ...tabNumbers.map(focusTabAction),
  { name: 'changeTheme', label: 'Change Theme', shortcut: null, needs: 'tab' },
  { name: 'importTheme', label: 'Import Theme', shortcut: null, needs: 'tab' },
  { name: 'changeMenuBarIcon', label: 'Change Menu Bar Icon', shortcut: null, needs: 'tab' },
  { name: 'changeActivitySound', label: 'Change Activity Sound', shortcut: null, needs: 'tab' },
  { name: 'resetCommandPalettePosition', label: 'Reset Command Palette Position', shortcut: null, needs: 'nothing' },
  { name: 'openSettings', label: 'Open Settings', shortcut: 'Cmd+,', needs: 'tab' },
  { name: 'openSettingsJson', label: 'Open Settings (JSON)', shortcut: null, menuBar: true, needs: 'nothing' },
  {
    name: 'openKeyboardShortcutsJson',
    label: 'Open Keyboard Shortcuts (JSON)',
    shortcut: null,
    menuBar: true,
    needs: 'nothing',
  },
  { name: 'showBuild', label: 'Show Build', shortcut: null, needs: 'tab' },
  { name: 'checkForUpdates', label: 'Check for Updates', shortcut: null, menuBar: true, needs: 'nothing' },
  { name: 'quit', label: 'Quit Blind', shortcut: null, menuBar: true, needs: 'nothing' },
  { name: 'quitAndEndShells', label: 'Quit and End Shells', shortcut: null, menuBar: true, needs: 'nothing' },
] as const satisfies readonly AppActionDefinition[]

// One App Action's entry in the table.
type Definition = (typeof appActions)[number]

// The entries that have `key`: a label, a shortcut, or a mark saying where they're offered or that they take text.
type With<Key extends keyof AppActionDefinition> = Extract<Definition, Record<Key, unknown>>

// Whether the entry has `key`, as `With` picks them.
function has<Key extends keyof AppActionDefinition> (key: Key) {
  return (definition: Definition): definition is With<Key> => key in definition
}

export type AppAction = Definition['name']

// The App Actions the Command Palette offers.
export type PaletteAction = With<'label'>['name']

// The App Actions a key can be bound to, in the keyboard shortcuts file.
export type BoundAction = With<'shortcut'>['name']

// The App Actions the Menu Bar Icon's menu offers after the Open Sessions. The Closed Sessions submenu follows New
// Session.
export type MenuBarAction = With<'menuBar'>['name']

// The App Actions an Action Step can run.
export type ActionStepAction = With<'actionStep'>['name']

// The App Actions that take text, asking for it unless they're given some.
export type TextAction = With<'takesText'>['name']

// The App Actions that run on a Tab, and so don't run without one.
export type TabAction = Extract<Definition, { needs: 'tab' }>['name']

// Each App Action's entry, by its name.
const definitions = new Map<AppAction, Definition>(appActions.map((definition) => [definition.name, definition]))

// Whether the App Action needs a Tab to run on.
export function needsTab (action: AppAction): action is TabAction {
  return definitions.get(action)!.needs === 'tab'
}

// Whether the App Action takes text.
export function takesText (action: AppAction): action is TextAction {
  return 'takesText' in definitions.get(action)!
}

// Each App Action the Command Palette offers, by its title there, in order.
export const paletteActionLabels = Object.fromEntries(
  appActions.filter(has('label')).map((definition) => [definition.name, definition.label])
) as Record<PaletteAction, string>

// Each App Action a key can be bound to, with its default shortcut, or null when it's unbound, in order.
export const defaultKeyBindings = Object.fromEntries(
  appActions.filter(has('shortcut')).map((definition) => [definition.name, definition.shortcut])
) as Record<BoundAction, string | null>

// The App Actions the Menu Bar Icon's menu offers, in order.
export const menuBarActions: readonly MenuBarAction[] = appActions.filter(has('menuBar')).map(({ name }) => name)

// The App Actions an Action Step can run, in order.
export const actionStepActions: readonly ActionStepAction[] = appActions.filter(has('actionStep')).map(({ name }) => name)
