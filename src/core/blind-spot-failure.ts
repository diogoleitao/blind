import type { Running } from './blur-warning'
import { commitOf, newIssueUrl } from './issue'
import type { Build } from './ports'
import { timestampOf } from './timestamp'

// A Blind Spot failure: Blind Spot ending without being asked, or not being reached when the app starts.
export type BlindSpotFailure = 'ended' | 'notReached'

// What's needed to diagnose a Blind Spot failure.
export interface BlindSpotFailureDetails {
  running: Running;
  failure: BlindSpotFailure;
  // When the failure happened.
  at: Date;
  // The Build of the Blind Spot last reached, or undefined when none was, or it reported none.
  blindSpotBuild: Build | undefined;
  sessions: number;
  // The Shells live at the failure.
  shells: number;
  // All of `blind-spot.log`.
  log: string;
  homeDirectory: string;
}

// What happened, for the issue's title and its first line.
const whatHappened = { ended: 'Blind Spot ended unexpectedly', notReached: "Blind couldn't reach Blind Spot" }

// A line of the log saying Blind Spot started, after the time it was written.
const startLine = /^\S+ Blind Spot started: /

// The log's lines from the last saying Blind Spot started, or all of them when none does.
function sinceLastStart (log: string) {
  const lines = log.split('\n').filter((line) => line !== '')
  const start = lines.findLastIndex((line) => startLine.test(line))
  return { started: start !== -1, lines: lines.slice(Math.max(start, 0)) }
}

// The longest URL the issue is opened with, short enough for browsers and GitHub to take whole.
const longestUrl = 8000

// A new issue on Blind's repository, filled in with which Blind Spot failure it was and when, the Builds of the app and
// of Blind Spot, the version of macOS, how many Sessions and Shells there were, and Blind Spot's log since it last
// started, as many of its newest lines as fit in a URL of 8000 characters. The issue is public, so it shows nothing of
// the user's home folder.
export function blindSpotIssueUrl (details: BlindSpotFailureDetails) {
  const { running, failure, at, blindSpotBuild, sessions, shells, log, homeDirectory } = details
  const title = `${whatHappened[failure]} on ${running.build.version}`.replaceAll(homeDirectory, '~')
  const { started, lines } = sinceLastStart(log)
  const summary = [
    `${whatHappened[failure]} at ${timestampOf(at)}.`,
    '',
    `- Blind: ${running.build.version}`,
    `- Commit: ${commitOf(running.build)}`,
    ...(blindSpotBuild
      ? [`- Blind Spot: ${blindSpotBuild.version}`, `- Blind Spot commit: ${commitOf(blindSpotBuild)}`]
      : ['- Blind Spot: unknown']),
    `- macOS: ${running.os}`,
    `- Sessions: ${sessions}`,
    `- Shells: ${shells}`,
  ]

  // The URL with the oldest `leftOut` log lines left out.
  function urlLeavingOut (leftOut: number) {
    const heading = started ? "Blind Spot's log since it last started" : "Blind Spot's log"
    const leaving = leftOut > 0 ? `, leaving out its oldest ${leftOut} lines` : ''
    const body = [...summary, '', `${heading}${leaving}:`, '', '```', ...lines.slice(leftOut), '```', '']
      .join('\n')
      .replaceAll(homeDirectory, '~')
    return newIssueUrl(title, body)
  }

  // The fewest lines left out that fit, found by halving, as leaving out more never makes the URL longer.
  let fewest = 0
  let most = lines.length
  while (fewest < most) {
    const middle = Math.floor((fewest + most) / 2)
    if (urlLeavingOut(middle).length <= longestUrl) most = middle
    else fewest = middle + 1
  }
  return urlLeavingOut(fewest)
}
