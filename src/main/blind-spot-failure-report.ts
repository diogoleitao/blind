import { type BlindSpotFailure, blindSpotIssueUrl } from '../core/blind-spot-failure'
import type { Running } from '../core/blur-warning'
import type { Build } from '../core/ports'

// A message box offering to report a Blind Spot failure, as Electron's dialog takes it.
export interface BlindSpotFailureBox {
  type: 'warning' | 'error';
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

export interface BlindSpotFailureReportOptions {
  // Shows the box, answering with the index of the button chosen.
  ask(box: BlindSpotFailureBox): Promise<number>;
  openExternal(url: string): Promise<void>;
  // A system notification, seen even while Blind is hidden.
  notify(title: string, body: string): void;
  running: Running;
  // The Build of the Blind Spot last reached, if any reported one.
  blindSpotBuild(): Build | undefined;
  sessions(): number;
  // All of `blind-spot.log`, at `logPath`.
  readLog(): string;
  logPath: string;
  homeDirectory: string;
  now(): Date;
}

export interface BlindSpotFailureReport {
  // Blind Spot ended without being asked, with the Shells it ran then.
  ended(shells: number): void;
  // Blind Spot wasn't reached as the app started, for the error given. Settles once the user has chosen, so the app,
  // which can't run without it, can go.
  notReached(error: string): Promise<void>;
}

// Offers, in a box, to report the first Blind Spot failure of a launch as a new issue on Blind's repository, filled in
// with what's needed to diagnose it, which the user reads and submits in the browser. Nothing is kept: a report not
// made goes. A later Blind Spot ending without being asked is only told in a notification.
export function createBlindSpotFailureReport (options: BlindSpotFailureReportOptions): BlindSpotFailureReport {
  let offeredThisLaunch = false

  // The issue's URL, from what holds at the failure: the log is read now, before the Blind Spot started in its place
  // writes to it.
  function issueUrl (failure: BlindSpotFailure, shells: number) {
    return blindSpotIssueUrl({
      running: options.running,
      failure,
      at: options.now(),
      blindSpotBuild: options.blindSpotBuild(),
      sessions: options.sessions(),
      shells,
      log: options.readLog(),
      homeDirectory: options.homeDirectory,
    })
  }

  // Shows the box, opening the issue on Report…. Settles once the user has chosen, and never rejects: what goes wrong is
  // logged, and the box still shows should the issue's URL fail to be made. The URL is made before the first await, so
  // at the failure.
  async function offer (
    box: Omit<BlindSpotFailureBox, 'buttons' | 'defaultId' | 'cancelId'>,
    failure: BlindSpotFailure,
    shells: number
  ) {
    offeredThisLaunch = true
    let url: string | undefined
    try {
      url = issueUrl(failure, shells)
    } catch (error) {
      console.error("Couldn't make the issue reporting a Blind Spot failure", error)
    }
    try {
      const response = await options.ask({ ...box, buttons: ['Report…', 'Not now'], defaultId: 0, cancelId: 1 })
      if (response === 0 && url !== undefined) await options.openExternal(url)
    } catch (error) {
      console.error("Couldn't offer to report a Blind Spot failure", error)
    }
  }

  return {
    ended (shells) {
      if (offeredThisLaunch) {
        options.notify('The Shells ended unexpectedly', 'Every Pane keeps its output, and the Open Sessions have fresh Shells.')
        return
      }
      offer(
        {
          type: 'warning',
          message: 'Blind Spot ended unexpectedly',
          detail: 'Your Shells were restarted; what they printed is kept.',
        },
        'ended',
        shells
      )
    },
    notReached (error) {
      return offer(
        {
          type: 'error',
          message: "Blind couldn't start its Shells",
          detail: `${error}. Its log is ${options.logPath}.`,
        },
        'notReached',
        0
      )
    },
  }
}
