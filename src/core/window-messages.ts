import type { ActivitySidebarRow } from './activity-sidebar'
import type { Settings } from './config'
import { type PaneRect, paneRects } from './layout'
import type { PaneId, Session, Tab, TabId } from './state'
import type { Theme } from './themes'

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

// What the core tells one Session's window: what it draws, the settings it follows, the Theme in effect, and where the
// Command Palette sits.
export type CoreWindowMessage =
  | { type: 'sessionView'; view: SessionView }
  | { type: 'windowSettings'; settings: WindowSettings }
  | { type: 'theme'; theme: Theme }
  | { type: 'palettePosition'; position: number }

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
