import { type QuitSession, shortSha } from '../core/core'
import type { Build } from '../core/ports'
import { quitSessionLine } from '../shared/quit-prompt'

// A message box the check shows, as Electron's dialog takes it.
export interface UpdateBox {
  type: 'info' | 'warning' | 'error';
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

// What the check needs from the app and from core.
export interface UpdateCheckOptions {
  // Requests the URL with the headers given, as the global fetch does.
  fetch(url: string, init: { headers: Record<string, string> }): Promise<Response>;
  // The running Build, which GitHub compares with `main`.
  build: Build;
  // The running app's Blind Spot protocol version.
  protocolVersion: number;
  // Shows the box, answering with the index of the button chosen.
  ask(box: UpdateBox): Promise<number>;
  // Shows the Banner saying Blind is up to date.
  upToDate(): void;
  // Opens the update Tab, which installs the Update.
  installUpdate(): void;
  // The time now, against which GitHub's rate limit says when it lifts.
  now(): Date;
}

export interface UpdateCheck {
  // Asks GitHub whether an Update is available, and tells the user what it found. `running` names the Sessions running
  // programs that an Update with another Blind Spot protocol version ends. Settles once the user has answered, and
  // never rejects.
  check(running?: QuitSession[]): Promise<void>;
}

// Blind's repository on GitHub, through its API, which answers anyone for a public repository.
const repositoryApi = 'https://api.github.com/repos/diogoleitao/blind'

// What every request to GitHub's API sends: the version of its API the answers are read as, and who asks.
const apiHeaders = { 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Blind' }

// The Blind Spot protocol version as its module declares it.
const protocolVersionDeclaration = /^export const protocolVersion = (\d+)$/m

// A check that failed, for the reason the box gives.
class CheckFailed extends Error {}

// What GitHub's API answers comparing the running Build's commit, as head, with `main`, as base: `main`'s head is the
// base commit.
interface Comparison {
  status: string;
  behind_by: number;
  base_commit: { sha: string };
}

// Whether GitHub's answer holds every field of a comparison the check reads, each of its type.
function isComparison (answer: unknown): answer is Comparison {
  const { status, behind_by: behindBy, base_commit: base } = (answer ?? {}) as Partial<Record<keyof Comparison, unknown>>
  return typeof status === 'string' && typeof behindBy === 'number' && typeof (base as { sha?: unknown })?.sha === 'string'
}

// Why the check failed when GitHub's answer isn't what its API documents.
const unreadable = "GitHub's answer couldn't be read."

// Checks for an Update when asked, and only then: it compares the running Build's commit with `main`'s head on GitHub,
// then shows the up to date Banner, offers the Update, or says why the check failed.
export function createUpdateCheck (options: UpdateCheckOptions): UpdateCheck {
  const { build } = options
  // Set while a check is under way, so a second one asks GitHub nothing.
  let checking = false

  // GitHub's answer to the request, once it says it succeeded. Past GitHub's limit for requests made without signing
  // in, it says when the limit lifts, which the failure gives in minutes from now.
  async function request (path: string, accept: string) {
    let answer: Response
    try {
      answer = await options.fetch(`${repositoryApi}/${path}`, { headers: { Accept: accept, ...apiHeaders } })
    } catch (error) {
      throw new CheckFailed(`Couldn't reach GitHub: ${error instanceof Error ? error.message : String(error)}.`)
    }
    if (answer.ok) return answer
    const reset = Number(answer.headers.get('x-ratelimit-reset'))
    if ((answer.status === 403 || answer.status === 429) && answer.headers.get('x-ratelimit-remaining') === '0') {
      const minutes = Math.max(1, Math.ceil((reset * 1000 - options.now().getTime()) / 60_000))
      throw new CheckFailed(
        `GitHub's limit on checks from this network was reached. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
      )
    }
    throw new CheckFailed(`GitHub answered with status ${answer.status}.`)
  }

  // How the running Build's commit compares with `main`'s head.
  async function compare () {
    const answer = await request(`compare/main...${build.commit}`, 'application/vnd.github+json')
    const comparison: unknown = await answer.json().catch(() => undefined)
    if (!isComparison(comparison)) throw new CheckFailed(unreadable)
    return comparison
  }

  // The Blind Spot protocol version of the commit given, read from its protocol module.
  async function protocolVersionAt (commit: string) {
    const answer = await request(`contents/src/blind-spot/protocol.ts?ref=${commit}`, 'application/vnd.github.raw')
    const declared = protocolVersionDeclaration.exec(await answer.text())
    if (!declared) throw new CheckFailed(unreadable)
    return Number(declared[1])
  }

  // Up to date, or an Update to offer; anything else fails the check, as a Build that isn't an older commit on `main`
  // can't be updated.
  async function checkAndTell (running: QuitSession[]) {
    const comparison = await compare()
    if (comparison.status === 'identical') return options.upToDate()
    if (comparison.status !== 'behind') {
      const where = comparison.status === 'diverged' ? 'has diverged from' : `is ${comparison.status} of`
      throw new CheckFailed(
        `GitHub says this Build's commit, ${shortSha(build.commit)}, ${where} main, where only a Build behind main can be updated.`
      )
    }
    const mainHead = comparison.base_commit.sha
    await offer(mainHead, comparison.behind_by, await protocolVersionAt(mainHead), running)
  }

  // The Update offered in a box, with a warning naming the programs it ends when its Blind Spot protocol version
  // differs from the running app's, as Blind Spot, and every Shell with it, then ends as Blind restarts.
  async function offer (mainHead: string, behindBy: number, mainProtocolVersion: number, running: QuitSession[]) {
    const endsShells = mainProtocolVersion !== options.protocolVersion
    const apart = `${behindBy} ${behindBy === 1 ? 'commit' : 'commits'}`
    const paragraphs = [`Blind is running ${shortSha(build.commit)}, and main is ${apart} ahead, at ${shortSha(mainHead)}.`]
    if (endsShells) {
      paragraphs.push(
        'Installing it ends every Shell, as Blind Spot changes with it. Sessions come back with fresh Shells as Blind restarts.'
      )
      if (running.length > 0) paragraphs.push(running.map((session) => `• ${quitSessionLine(session)}`).join('\n'))
    }
    const response = await options.ask({
      type: endsShells ? 'warning' : 'info',
      message: 'An Update is available',
      detail: paragraphs.join('\n\n'),
      buttons: ['Install…', 'Not now'],
      defaultId: 0,
      cancelId: 1,
    })
    if (response === 0) options.installUpdate()
  }

  // The box saying the check failed, and why. Anything else going wrong, the box included, is logged.
  async function tellFailure (error: unknown) {
    if (!(error instanceof CheckFailed)) return console.error("Couldn't check for updates", error)
    try {
      await options.ask({
        type: 'error',
        message: "Couldn't check for updates",
        detail: error.message,
        buttons: ['OK'],
        defaultId: 0,
        cancelId: 0,
      })
    } catch (failure) {
      console.error("Couldn't tell the check for updates failed", failure)
    }
  }

  return {
    async check (running = []) {
      if (checking) return
      checking = true
      try {
        await checkAndTell(running)
      } catch (error) {
        await tellFailure(error)
      } finally {
        checking = false
      }
    },
  }
}
