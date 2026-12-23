import type { ProgramStatusReport } from './attention'
import type { CoreState, PaneId } from './state'

export type ShellEvent =
  | { type: 'shellExited'; paneId: PaneId }
  // The Pane's Shell couldn't be started, for the reason given, e.g. node-pty's error naming the step that failed and
  // its errno. Only ever in answer to the app starting one, so always heard at once.
  | { type: 'shellFailedToStart'; paneId: PaneId; reason: string }
  | { type: 'workingDirectoryChanged'; paneId: PaneId; workingDirectory: string }
  // `runningProgram` is undefined while the Shell is idle at a prompt.
  | { type: 'runningProgramChanged'; paneId: PaneId; runningProgram: string | undefined }
  // A title set in the Pane with OSC 0 or 2, by its program or by the Shell itself, empty to clear it. Reported after the
  // running program as it stood once the title arrived, so a title the idle Shell sets comes with no running program.
  | { type: 'titleChanged'; paneId: PaneId; title: string }
  // Every Shell ended at once, as whatever held them is gone; no `shellExited` follows for any of them.
  | { type: 'shellsLost' }
  // The Pane's Shell printed something a window shows. A Pane no window shows reports none.
  | { type: 'output'; paneId: PaneId }
  // A program in the Pane sent a desktop notification, as the terminal showing the Pane read it: its window's, or its
  // headless terminal's while no window shows it.
  | { type: 'notification'; paneId: PaneId }
  // A program in the Pane reported one of its status records, read as a notification is.
  | { type: 'programStatus'; paneId: PaneId; report: ProgramStatusReport }
  // The Pane's terminal serialized, for Restore, from the terminal showing the Pane, as a notification is read.
  | { type: 'scrollback'; paneId: PaneId; scrollback: string }

// What a Pane whose Shell runs on reports besides its output and its scrollback: how its Shell changed, and what of its
// program's asks for the user's attention. A Shell can miss these while no app is there, for the next to take.
export type PaneReport = Exclude<
  ShellEvent,
  { type: 'shellExited' | 'shellFailedToStart' | 'shellsLost' | 'output' | 'scrollback' }
>

// A Shell the app started before it last quit that ran on once it was gone, with what its Pane reported meanwhile, in
// order. One that has exited since leaves its Pane for a fresh Shell, which follows what it reported, such as its last
// working directory.
export interface ShellFromBefore {
  paneId: PaneId;
  missed: PaneReport[];
  exited?: true;
}

export interface ShellHost {
  // Runs `shell`, or the user's login shell without one.
  start(paneId: PaneId, options: { workingDirectory: string; shell?: string }): void;
  stop(paneId: PaneId): void;
  // Writes the text into the Pane's Shell, as typing it would.
  write(paneId: PaneId, data: string): void;
  // Moves the screen of the Pane's headless terminal into its scrollback, up to the cursor's line, as its window's
  // terminal does, so a window shown the Pane later shows it so.
  clearScreen(paneId: PaneId): void;
  subscribe(listener: (event: ShellEvent) => void): void;
  // The Shells from before the app last quit that ran on once it was gone, those still running and those exited since.
  shellsFromBefore(): ShellFromBefore[];
  // Scrollback saved for Panes while the app was gone, e.g. a Shell's last before it exited, or before the OS
  // restarted.
  savedScrollback(): Record<PaneId, SavedScrollback>;
  // The Build of whatever holds the Shells now, or undefined when it reported none, e.g. a Blind Spot from before
  // Builds were reported.
  blindSpotBuild(): Build | undefined;
}

// The version of Blind and the full SHA of the commit a running copy was made from. `dev` marks a dev run, which may
// hold changes not yet committed.
export interface Build {
  version: string;
  commit: string;
  dev?: true;
}

// A Pane's serialized terminal and the clock's time when it was reported.
export interface SavedScrollback {
  text: string;
  savedAt: number;
}

// What Restore brings back: the state and each Pane's scrollback.
export interface Snapshot {
  state: CoreState;
  scrollback: Record<PaneId, SavedScrollback>;
}

export interface StateStore {
  load(): Snapshot | undefined;
  // May write later, e.g. to batch a burst of changes.
  save(snapshot: Snapshot): void;
  // Writes whatever `save` left pending.
  flush(): void;
}

export interface Clock {
  now(): number;
  // Calls `callback` once `milliseconds` have passed, unless the function it answers with is called first.
  after(milliseconds: number, callback: () => void): () => void;
}
