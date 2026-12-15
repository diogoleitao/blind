import type { ActivitySidebarRow } from './activity-sidebar'
import type { ActivitySound, MenuBarIcon, Settings } from './config'
import { type PaneRect, paneRects } from './layout'
import type { PaneId, Session, SessionId, Tab, TabId } from './state'
import type { ThemeImport } from './theme-import'
import type { Theme } from './themes'
import type { RefusedWorkflowImport } from './workflows'

// What a Session's window draws: the Session's label, marked while the Session has Activity, followed by the chips
// naming the other Sessions with Activity, its Tabs, in order, each with where its Panes sit and whether it has
// Activity, and what its Activity Sidebar lists.
export interface SessionView {
  sessionLabel: string;
  sessionActivity: boolean;
  activityChips: string[];
  // Every Tab, Hidden Tabs included, so their terminals stay open; the Tab bar shows only the others.
  tabs: { id: TabId; title: string; panes: PaneRect[]; focusedPaneId: PaneId; activity: boolean; hidden: boolean }[];
  focusedTabId?: TabId;
  hiddenTabsWithActivity: number;
  activitySidebar: ActivitySidebarRow[];
}

// The settings a window follows: its terminals' scrollback, whether its Panes are padded and show a scroll bar, how
// transparent its background is, and which side its Activity Sidebar slides over.
export interface WindowSettings {
  pane: Pick<Settings['pane'], 'scrollbackLines' | 'padding' | 'scrollBar'>;
  background: Pick<Settings['background'], 'transparency'>;
  activitySidebar: Settings['activitySidebar'];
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

// What the Command Palette asks for in place of a search: a Session's name, offering `suggestion`, answered with
// `renameSession`; the title of a Tab in the Session, offering `suggestion`, answered with `renameTab`; the value of one
// of the placeholders of the Workflow starting, answered with `workflowValueAnswered`; or a new Workflow's name,
// answered with `newWorkflowNamed`.
export type PalettePrompt =
  | { type: 'askSessionName'; sessionId: SessionId; suggestion: string }
  | { type: 'askTabTitle'; sessionId: SessionId; tabId: TabId; suggestion: string }
  | { type: 'askWorkflowValue'; sessionId: SessionId; workflow: string; placeholder: string; optional: boolean }
  | { type: 'askWorkflowName'; sessionId: SessionId }

// What the core tells one Session's window: what it draws, the settings it follows, the Theme in effect, and where the
// Command Palette sits; and what to do or show over it.
export type CoreWindowMessage =
  | { type: 'sessionView'; view: SessionView }
  | { type: 'windowSettings'; settings: WindowSettings }
  | { type: 'theme'; theme: Theme }
  | { type: 'palettePosition'; position: number }
  // Opens the Command Palette.
  | { type: 'openPalette' }
  // Closes the Command Palette, if it's open, as closing it without a choice does.
  | { type: 'closePalette' }
  | PalettePrompt
  // Has the Command Palette list the settings instead of searching.
  | { type: 'pickSetting' }
  // Has the Command Palette list the Themes instead of searching, like `pickSetting`.
  | { type: 'pickTheme' }
  // Has the Command Palette list the menu bar icons, like `pickTheme`, starting at the icon in effect.
  | { type: 'pickMenuBarIcon'; icon: MenuBarIcon }
  // Has the Command Palette list the Activity sounds, like `pickTheme`, starting at the sound the activity.sound
  // setting names.
  | { type: 'pickActivitySound'; sound: ActivitySound }
  // Has the Command Palette list the Build, like `pickTheme`.
  | { type: 'pickBuild' }
  // Has the Command Palette list the Workflows, like `pickTheme`.
  | { type: 'pickWorkflow' }
  // Opens the Activity Sidebar, or closes it.
  | { type: 'toggleActivitySidebar' }
  // Draws the Session Switcher, or redraws it.
  | { type: 'showSessionSwitcher'; view: SessionSwitcherView }
  // Takes the Session Switcher away.
  | { type: 'hideSessionSwitcher' }
  // Opens a search over the Pane's scrollback.
  | { type: 'findInPane'; paneId: PaneId }
  // Moves the screen of the Pane's terminal into its scrollback, up to the cursor's line.
  | { type: 'clearScreen'; paneId: PaneId }
  // Copies what is selected: in the focused Pane's terminal, or in a text field the window has open.
  | { type: 'copy' }
  // Shows the Copy Banner, for something the Command Palette has copied.
  | { type: 'showCopyBanner' }
  // Shows a Banner with the text, e.g. naming a Workflow that stopped.
  | { type: 'showBanner'; text: string }
  // Has the Command Palette show the Theme file a picked file makes, to be saved, or why the Import was refused.
  | { type: 'showThemeImport'; themeImport: ThemeImport }
  // Has the Command Palette show the Workflow a picked file makes, to be saved, or why the Import was refused.
  | { type: 'showWorkflowImport'; workflowImport: ShownWorkflowImport }

// How many other Sessions a Session's Tab bar names by their Activity before it only says there are more.
const maximumActivityChips = 3

// What the core knows that a Session view is built from: every Session in cycle order, how it labels a Session in the
// Tab bar and titles a Tab, which Tabs and Sessions show Activity, and what the Activity Sidebar lists.
export interface SessionViewSource {
  sessionsInCycleOrder: Session[];
  shortLabelOf(session: Session): string;
  titleOf(tab: Tab): string;
  tabHasActivity(tab: Tab): boolean;
  sessionShowsActivity(session: Session): boolean;
  activitySidebar: ActivitySidebarRow[];
}

// The Session's Tab bar names the other Sessions with Activity in cycle order, by their Tab bar labels, up to three of
// them; past three, a single `3+`. The Tab bar counts the Hidden Tabs with Activity after its shown Tabs.
export function sessionViewOf (session: Session, source: SessionViewSource): SessionView {
  const chips = source.sessionsInCycleOrder
    .filter((other) => other.id !== session.id && source.sessionShowsActivity(other))
    .map(source.shortLabelOf)
  return {
    sessionLabel: source.shortLabelOf(session),
    sessionActivity: source.sessionShowsActivity(session),
    activityChips: chips.length > maximumActivityChips ? [`${maximumActivityChips}+`] : chips,
    tabs: session.tabs.map((tab) => ({
      id: tab.id,
      title: source.titleOf(tab),
      panes: paneRects(tab.layout),
      focusedPaneId: tab.focusedPaneId,
      activity: source.tabHasActivity(tab),
      hidden: tab.hidden === true,
    })),
    focusedTabId: session.focusedTabId,
    hiddenTabsWithActivity: session.tabs.filter((tab) => tab.hidden && source.tabHasActivity(tab)).length,
    activitySidebar: source.activitySidebar,
  }
}

// The settings' fields a window follows, and no others.
export function windowSettingsOf ({ pane, background, activitySidebar }: Settings): WindowSettings {
  return {
    pane: { scrollbackLines: pane.scrollbackLines, padding: pane.padding, scrollBar: pane.scrollBar },
    background: { transparency: background.transparency },
    activitySidebar,
  }
}
