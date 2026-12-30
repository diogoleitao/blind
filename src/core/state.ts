export type SessionId = string
export type TabId = string
export type PaneId = string

export interface CoreState {
  sessions: Session[];
  // Absent while there are no Open Sessions.
  currentSessionId?: SessionId;
}

export interface Session {
  id: SessionId;
  // Absent for an Unnamed Session.
  name?: string;
  // The N in an Unnamed Session's `Session N (<dir>)` label, kept until the Session is named.
  labelNumber?: number;
  // Absent until set explicitly.
  rootDirectory?: string;
  status: 'open' | 'closed';
  createdAt: number;
  lastUsedAt: number;
  tabs: Tab[];
  // Absent once the Session has no Tabs.
  focusedTabId?: TabId;
}

export interface Tab {
  id: TabId;
  // Absent unless the Tab was renamed, fixing its title until cleared.
  title?: string;
  // Set while the Tab is a Hidden Tab, left out of the Tab bar until it next becomes the Current Tab.
  hidden?: true;
  // Set on the update Tab, opened to install an Update, for as long as it stays open, across restarts as its Shell runs
  // on.
  update?: true;
  // In layout order: left to right and top to bottom through the splits.
  panes: Pane[];
  layout: Layout;
  focusedPaneId: PaneId;
}

// A vertical split puts its halves side by side with a vertical divider; a horizontal one stacks them.
export type SplitDirection = 'vertical' | 'horizontal'

// A Tab's Panes as a tree of splits, each dividing its space in half.
export type Layout =
  | { type: 'pane'; paneId: PaneId }
  | { type: 'split'; direction: SplitDirection; first: Layout; second: Layout }

export interface Pane {
  id: PaneId;
  workingDirectory: string;
  // Absent while the Shell is idle at a prompt.
  runningProgram?: string;
  // The Program Title, absent until the running program sets one.
  programTitle?: string;
}

// Every Pane, Session by Session and Tab by Tab.
export function panesIn (state: CoreState): Pane[] {
  return state.sessions.flatMap((session) => session.tabs.flatMap((tab) => tab.panes))
}

// The Session, Open or Closed, the Pane is in.
export function sessionWithPane (state: CoreState, paneId: PaneId): Session | undefined {
  return state.sessions.find((session) => session.tabs.some((tab) => tab.panes.some((pane) => pane.id === paneId)))
}

// Every Session, Tab and Pane id.
export function idsIn (state: CoreState): string[] {
  return state.sessions.flatMap((session) => [
    session.id,
    ...session.tabs.flatMap((tab) => [tab.id, ...tab.panes.map((pane) => pane.id)]),
  ])
}
