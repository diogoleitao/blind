import { describe, expect, it } from 'vitest'
import { createUpdateCheck, type UpdateBox } from './update-check'

const running = '45e9d74c0ffee0ddba11fa1afe1e55c0de5eed5a'
const main = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d'

const compareUrl = `https://api.github.com/repos/diogoleitao/blind/compare/main...${running}`
const protocolUrl = `https://api.github.com/repos/diogoleitao/blind/contents/src/blind-spot/protocol.ts?ref=${main}`

// GitHub comparing the running Build's commit with `main`'s head, as its API answers.
function comparison (status: string, behindBy = 0) {
  return Response.json({ status, behind_by: behindBy, ahead_by: 0, base_commit: { sha: main } })
}

// Blind Spot's protocol module on `main`, as GitHub's API serves a file's raw text.
function protocolModule (version: number) {
  return new Response(`// How the app and Blind Spot talk.\nexport const protocolVersion = ${version}\n`)
}

// A check by a running app at protocol version 4, whose GitHub answers each URL with what `answers` gives for it, or
// fails as a request does offline when it gives an Error, at 12:00 UTC on 30 Dec 2026. Every request, box, Banner and
// install is logged in order, and each box is answered with the button at `response`.
function fakedCheck (answers: Record<string, () => Response | Error>, response = 1) {
  const log: string[] = []
  const boxes: UpdateBox[] = []
  const requests: { url: string; headers: Record<string, string> }[] = []
  const check = createUpdateCheck({
    fetch: async (url, init) => {
      requests.push({ url, headers: init.headers })
      log.push(`fetched ${url}`)
      const answer = answers[url]?.() ?? new Response('Not Found', { status: 404 })
      if (answer instanceof Error) throw answer
      return answer
    },
    build: { version: '1.4.0', commit: running },
    protocolVersion: 4,
    ask: async (box) => {
      log.push(`asked ${box.message}`)
      boxes.push(box)
      return response
    },
    upToDate: () => log.push('up to date'),
    installUpdate: () => log.push('installing'),
    now: () => new Date('2026-12-30T12:00:00Z'),
  })
  return { check, log, boxes, requests }
}

describe('checking for updates', () => {
  it("shows the up to date Banner, and nothing else, when the running Build is main's head", async () => {
    const { check, log } = fakedCheck({ [compareUrl]: () => comparison('identical') })

    await check.check()

    expect(log).toEqual([`fetched ${compareUrl}`, 'up to date'])
  })

  describe('with main ahead of the running Build', () => {
    const behind = (protocolVersion: number) => ({
      [compareUrl]: () => comparison('behind', 3),
      [protocolUrl]: () => protocolModule(protocolVersion),
    })

    it("offers the Update in a box naming both short commits and how far apart they are, reading main's Blind Spot protocol version", async () => {
      const { check, log, boxes } = fakedCheck(behind(4))

      await check.check()

      expect(log).toEqual([`fetched ${compareUrl}`, `fetched ${protocolUrl}`, 'asked An Update is available'])
      expect(boxes).toEqual([
        {
          type: 'info',
          message: 'An Update is available',
          detail: 'Blind is running 45e9d74, and main is 3 commits ahead, at 1a2b3c4.',
          buttons: ['Install…', 'Not now'],
          defaultId: 0,
          cancelId: 1,
        },
      ])
    })

    it('installs the Update on Install…', async () => {
      const { check, log } = fakedCheck(behind(4), 0)

      await check.check()

      expect(log.at(-1)).toBe('installing')
    })

    it('counts one commit apart as one commit', async () => {
      const { check, boxes } = fakedCheck({ ...behind(4), [compareUrl]: () => comparison('behind', 1) })

      await check.check()

      expect(boxes[0].detail).toBe('Blind is running 45e9d74, and main is 1 commit ahead, at 1a2b3c4.')
    })

    it('warns that installing ends every Shell, naming the programs it ends, when the protocol versions differ', async () => {
      const { check, boxes } = fakedCheck(behind(5))

      await check.check([
        { label: 'api', programs: [{ program: 'vim', count: 2 }, { program: 'claude', count: 1 }] },
        { label: 'web', programs: [{ program: 'npm', count: 1 }] },
      ])

      expect(boxes[0]).toMatchObject({
        type: 'warning',
        detail:
          'Blind is running 45e9d74, and main is 3 commits ahead, at 1a2b3c4.\n\n' +
          'Installing it ends every Shell, as Blind Spot changes with it. Sessions come back with fresh Shells as Blind restarts.\n\n' +
          '• api: vim (2) and claude\n• web: npm',
      })
    })

    it('warns that installing ends every Shell when the protocol versions differ, even with no program running', async () => {
      const { check, boxes } = fakedCheck(behind(5))

      await check.check()

      expect(boxes[0].detail).toBe(
        'Blind is running 45e9d74, and main is 3 commits ahead, at 1a2b3c4.\n\n' +
          'Installing it ends every Shell, as Blind Spot changes with it. Sessions come back with fresh Shells as Blind restarts.'
      )
    })
  })

  describe('failing', () => {
    // The box saying the check failed, for the reason given.
    const failed = (reason: string): UpdateBox => ({
      type: 'error',
      message: "Couldn't check for updates",
      detail: reason,
      buttons: ['OK'],
      defaultId: 0,
      cancelId: 0,
    })

    // GitHub refusing a request past its limit for requests made without signing in, which comes back at 12:25 UTC.
    const rateLimited = (status: number) => () =>
      Response.json(
        { message: 'API rate limit exceeded' },
        { status, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': `${Date.parse('2026-12-30T12:25:00Z') / 1000}` } }
      )

    it.each([
      ['unreachable', { [compareUrl]: () => new TypeError('fetch failed') }, "Couldn't reach GitHub: fetch failed."],
      [
        'past its rate limit',
        { [compareUrl]: rateLimited(403) },
        "GitHub's limit on checks from this network was reached. Try again in 25 minutes.",
      ],
      [
        'past its secondary rate limit',
        { [compareUrl]: rateLimited(429) },
        "GitHub's limit on checks from this network was reached. Try again in 25 minutes.",
      ],
      [
        'answering with another status',
        { [compareUrl]: () => new Response('Server Error', { status: 500 }) },
        'GitHub answered with status 500.',
      ],
      [
        'saying the running commit is ahead of main',
        { [compareUrl]: () => comparison('ahead') },
        "GitHub says this Build's commit, 45e9d74, is ahead of main, where only a Build behind main can be updated.",
      ],
      [
        'saying the running commit has diverged from main',
        { [compareUrl]: () => comparison('diverged') },
        "GitHub says this Build's commit, 45e9d74, has diverged from main, where only a Build behind main can be updated.",
      ],
      [
        'answering unreadably',
        { [compareUrl]: () => new Response('<html>') },
        "GitHub's answer couldn't be read.",
      ],
      [
        "answering unreadably for main's protocol version",
        { [compareUrl]: () => comparison('behind', 3), [protocolUrl]: () => new Response('export {}') },
        "GitHub's answer couldn't be read.",
      ],
      [
        "past its rate limit for main's protocol version",
        { [compareUrl]: () => comparison('behind', 3), [protocolUrl]: rateLimited(403) },
        "GitHub's limit on checks from this network was reached. Try again in 25 minutes.",
      ],
    ])('shows a box saying why, with OK, with GitHub %s', async (_case, answers, reason) => {
      const { check, log, boxes } = fakedCheck(answers, 0)

      await check.check()

      expect(boxes).toEqual([failed(reason)])
      expect(log).not.toContain('installing')
      expect(log).not.toContain('up to date')
    })

    it('settles without rejecting when the box itself fails', async () => {
      const check = createUpdateCheck({
        fetch: async () => {
          throw new TypeError('fetch failed')
        },
        build: { version: '1.4.0', commit: running },
        protocolVersion: 4,
        ask: async () => {
          throw new Error('No window')
        },
        upToDate: () => {},
        installUpdate: () => {},
        now: () => new Date('2026-12-30T12:00:00Z'),
      })

      await expect(check.check()).resolves.toBeUndefined()
    })
  })

  it('asks GitHub once at a time: a check started while one is under way does nothing', async () => {
    const { check, log } = fakedCheck({ [compareUrl]: () => comparison('identical') })

    await Promise.all([check.check(), check.check()])
    await check.check()

    expect(log).toEqual([`fetched ${compareUrl}`, 'up to date', `fetched ${compareUrl}`, 'up to date'])
  })

  it('sends the API version and a User-Agent, as GitHub asks of unauthenticated requests', async () => {
    const { check, requests } = fakedCheck({ [compareUrl]: () => comparison('identical') })

    await check.check()

    expect(requests[0].headers).toEqual({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Blind',
    })
  })
})
