import type { AppMessage, BlindSpotMessage, protocolVersion } from './protocol'

// Frozen copies of Blind Spot's protocol, which `npm run typecheck` holds the live messages to, so a change to their
// shape can't go without the bump it owes. Every type is spelled out in full, importing nothing, so a change to a type
// the messages use from `src/core` shows too. See "Blind Spot's protocol version" in CONTRIBUTING.md.

// The current version's copy: every message as of the version next to it, keeping any optional field removed since,
// marked as removed. A bump rewrites both in place, dropping those.

type CurrentVersion = 4

type CurrentVersionPaneReport =
  | { type: 'workingDirectoryChanged'; paneId: string; workingDirectory: string }
  | { type: 'runningProgramChanged'; paneId: string; runningProgram: string | undefined }
  | { type: 'titleChanged'; paneId: string; title: string }
  | { type: 'notification'; paneId: string }
  | {
    type: 'programStatus';
    paneId: string;
    report: { id: string; state: 'idle' | 'working' | 'blocked' | 'done' | 'error' | 'clear' };
  }

type CurrentVersionMessages =
  | { type: 'hello'; version: number; onQuit: 'keepRunning' | 'end' }
  | { type: 'shutdown' }
  | { type: 'onQuit'; onQuit: 'keepRunning' | 'end' }
  | {
    type: 'start';
    paneId: string;
    workingDirectory: string;
    shell: string;
    scrollbackLines: number;
    restoredOutput?: string;
  }
  | { type: 'stop'; paneId: string }
  | { type: 'write'; paneId: string; data: string }
  | { type: 'resize'; paneId: string; cols: number; rows: number }
  | { type: 'attach'; paneId: string }
  | { type: 'windowClosed'; paneId: string }
  | { type: 'reportTitle'; paneId: string; title: string }
  | { type: 'clearScreen'; paneId: string }
  | { type: 'setScrollbackLines'; lines: number }
  | { type: 'reportWindowlessScrollback'; requestId: number }
  | {
    type: 'welcome';
    version: number;
    build?: { version: string; commit: string; dev?: true };
    shells?: { paneId: string; missed: CurrentVersionPaneReport[]; exited?: true }[];
    scrollback?: Record<string, { text: string; savedAt: number }>;
  }
  | { type: 'data'; paneId: string; data: string }
  | {
    type: 'report';
    report:
      | CurrentVersionPaneReport
      | { type: 'shellExited'; paneId: string }
      | { type: 'shellFailedToStart'; paneId: string; reason: string };
  }
  | { type: 'scrollback'; paneId: string; scrollback: string }
  | { type: 'attached'; paneId: string }
  | { type: 'windowlessScrollbackReported'; requestId: number }
  | { type: 'ending'; reason: 'SIGTERM' | 'SIGINT' | 'SIGHUP' }

// The cross-version copy, never replaced: what any app and any Blind Spot exchange whatever their versions, so the app
// can tell a Blind Spot's version and end it. `welcome`'s Shells and scrollback stay out, as they only travel between
// matching versions. It keeps for good any optional field removed from these, marked as removed.

type CrossVersionHello = { type: 'hello'; version: number; onQuit: 'keepRunning' | 'end' }

type CrossVersionShutdown = { type: 'shutdown' }

type CrossVersionWelcome = { type: 'welcome'; version: number; build?: { version: string; commit: string; dev?: true } }

// Fails to typecheck unless `From` is assignable to `To`. Checked both ways, it fails on a new message, a new required
// field, a field's type changed, or a required field made optional. It lets a message gain or lose an optional field on
// purpose, as neither owes a bump by its shape alone. A removed optional field stays in the copies, so re-adding it
// with another type fails. Each pair is spelled out because one parameter constrained by the other both ways is a
// circular constraint.
type Assignable<From extends To, To> = From

type LiveMessages = AppMessage | BlindSpotMessage

type LiveHello = Extract<AppMessage, { type: 'hello' }>

type LiveShutdown = Extract<AppMessage, { type: 'shutdown' }>

type LiveWelcome = Pick<Extract<BlindSpotMessage, { type: 'welcome' }>, 'type' | 'version' | 'build'>

export type ProtocolCopiesHold = [
  Assignable<CurrentVersion, typeof protocolVersion>,
  Assignable<typeof protocolVersion, CurrentVersion>,
  Assignable<CurrentVersionMessages, LiveMessages>,
  Assignable<LiveMessages, CurrentVersionMessages>,
  Assignable<CrossVersionHello, LiveHello>,
  Assignable<LiveHello, CrossVersionHello>,
  Assignable<CrossVersionShutdown, LiveShutdown>,
  Assignable<LiveShutdown, CrossVersionShutdown>,
  Assignable<CrossVersionWelcome, LiveWelcome>,
  Assignable<LiveWelcome, CrossVersionWelcome>
]
