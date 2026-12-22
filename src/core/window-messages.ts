import type { ActivitySidebarRow } from './activity-sidebar'
import type { ProgramStatusReport } from './attention'
import type { ActivitySound, MenuBarIcon, Settings } from './config'
import type { PaletteResult } from './core'
import { type PaneRect, paneRects } from './layout'
import type { OverviewRow } from './overview'
import type { PaneId, Session, Tab, TabId } from './state'
import type { ThemeImport } from './theme-import'
import type { Theme } from './themes'
import type { RefusedWorkflowImport } from './workflows'

// What a Session's window draws: the Session's label, marked while the Session has Activity, followed by the chips
// naming the other Sessions with Activity, its Tabs, in order, each with where its Panes sit and whether it has
// Activity, and what its Activity Sidebar and its Overview list.
export interface SessionView {
  sessionLabel: string;
  sessionActivity: boolean;
  activityChips: string[];
  // Every Tab, Hidden Tabs included, so their terminals stay open; the Tab bar shows only the others.
  tabs: { id: TabId; title: string; panes: PaneRect[]; focusedPaneId: PaneId; activity: boolean; hidden: boolean }[];
  focusedTabId?: TabId;
  hiddenTabsWithActivity: number;
  activitySidebar: ActivitySidebarRow[];
  overview: OverviewRow[];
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

// What the Command Palette asks for in place of a search, each answered with `answerPalettePrompt`, which echoes it: the
// Session's name, offering `suggestion`; the title of a Tab in the Session, offering `suggestion`; the value of one of
// the placeholders of the Workflow starting; or a new Workflow's name.
export type PalettePrompt =
  | { type: 'askSessionName'; suggestion: string }
  | { type: 'askTabTitle'; tabId: TabId; suggestion: string }
  | { type: 'askWorkflowValue'; workflow: string; placeholder: string; optional: boolean }
  | { type: 'askWorkflowName' }

// What the core tells one Session's window: what it draws, the settings it follows, the Theme in effect, and where the
// Command Palette sits; and what to do or show over it.
export type CoreWindowMessage =
  | { type: 'sessionView'; view: SessionView }
  | { type: 'windowSettings'; settings: WindowSettings }
  | { type: 'theme'; theme: Theme }
  | { type: 'palettePosition'; position: number }
  // Opens the Command Palette, or closes it as `closePalette` does.
  | { type: 'togglePalette' }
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
  // Has the Command Palette list the Workflows, like `pickTheme`: to start one, or with `edit`, to open one's file for
  // editing.
  | { type: 'pickWorkflow'; edit?: true }
  // Opens the Activity Sidebar, or closes it.
  | { type: 'toggleActivitySidebar' }
  // Opens the Overview, or closes it.
  | { type: 'toggleOverview' }
  // Draws the Session Switcher, or redraws it.
  | { type: 'showSessionSwitcher'; view: SessionSwitcherView }
  // Takes the Session Switcher away.
  | { type: 'hideSessionSwitcher' }
  // Opens a search over the Pane's scrollback, or closes it while it has the keyboard.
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

// What a Session's window asks of the core, always for its own Session, which the core is given beside the request.
export type CoreWindowRequest =
  // A Pane was clicked, which focuses it within its Tab.
  | { type: 'focusPane'; paneId: PaneId }
  // The mouse moved without Cmd held while the Session Switcher showed, so Cmd was let go unseen.
  | { type: 'cmdReleased' }
  // The Command Palette closed without a choice, ending any preview and cancelling any Import it showed.
  | { type: 'dismissPalette' }
  | { type: 'choosePaletteResult'; result: PaletteResult }
  // The text typed for the prompt the Command Palette showed, echoing the prompt.
  | { type: 'answerPalettePrompt'; prompt: PalettePrompt; answer: string }
  // The Theme the Command Palette's selection moved to.
  | { type: 'previewTheme'; name: string }
  // The menu bar icon the Command Palette's selection moved to.
  | { type: 'previewMenuBarIcon'; icon: MenuBarIcon }
  // The Activity sound the Command Palette's selection moved to.
  | { type: 'previewActivitySound'; sound: ActivitySound }
  // Saves the Theme file the Command Palette showed.
  | { type: 'saveThemeImport' }
  // Saves the Workflow file the Command Palette showed.
  | { type: 'saveWorkflowImport' }
  // A row of the Activity Sidebar was chosen, standing for the Pane.
  | { type: 'chooseActivitySidebarPane'; paneId: PaneId }
  // The Pane's terminal serialized, for Restore.
  | { type: 'reportScrollback'; paneId: PaneId; scrollback: string }
  // A program in the Pane sent a desktop notification.
  | { type: 'reportNotification'; paneId: PaneId }
  // A program in the Pane reported one of its status records.
  | { type: 'reportProgramStatus'; paneId: PaneId; report: ProgramStatusReport }
  // The user dragged the Command Palette to the position.
  | { type: 'movePalette'; position: number }

// What a Session's window asks of the core and waits for, always for its own Session: what the Command Palette lists for
// what was typed in it.
export type CoreWindowQuery =
  // What the Command Palette offers: every Session, Open and Closed, the Tabs and Panes of Open Sessions, and every App
  // Action it offers. `ss `, `tt ` and `pp ` narrow it to Sessions, Tabs or Panes.
  | { type: 'searchPalette'; search: string }
  // The Themes: the built-in ones, the Default Theme first, then the Theme files' by name.
  | { type: 'searchThemes'; search: string }
  // The Menu Bar Icons, monochrome first.
  | { type: 'searchMenuBarIcons'; search: string }
  // The Activity Sounds, by name.
  | { type: 'searchActivitySounds'; search: string }
  // The Build: the app's version and commit, then Blind Spot's when its commit differs. A Blind Spot that reports no
  // Build adds nothing, as there would be nothing to copy.
  | { type: 'searchBuild'; search: string }
  // The Workflows, by name: to start one, or with `edit`, to open one's file for editing.
  | { type: 'searchWorkflows'; search: string; edit?: true }
  // The settings, by name, in the schema's order.
  | { type: 'searchSettings'; search: string }
  // The values offered for the setting, as it's named in the settings list: those it's picked from, in the schema's
  // order, the one in effect marked.
  | { type: 'searchSettingValues'; setting: string; search: string }

// What the core answers each of a window's queries with.
export type CoreWindowAnswers = { [Type in CoreWindowQuery['type']]: PaletteResult[] }

// How many other Sessions a Session's Tab bar names by their Activity before it only says there are more.
const maximumActivityChips = 3

// What the core knows that a Session view is built from: every Session in cycle order, how it labels a Session in the
// Tab bar and titles a Tab, which Tabs and Sessions show Activity, and what the Activity Sidebar and the Overview list.
export interface SessionViewSource {
  sessionsInCycleOrder: Session[];
  shortLabelOf(session: Session): string;
  titleOf(tab: Tab): string;
  tabHasActivity(tab: Tab): boolean;
  sessionShowsActivity(session: Session): boolean;
  activitySidebar: ActivitySidebarRow[];
  overview: OverviewRow[];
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
    overview: source.overview,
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
