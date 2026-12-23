import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BlindSpotFailureBox, createBlindSpotFailureReport } from './blind-spot-failure-report'

const commit = '45e9d74c0ffee0ddba11fa1afe1e55c0de5eed5a'

beforeEach(() => {
  vi.stubEnv('TZ', 'UTC')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

// A report whose boxes wait until the test answers them, on an app with 2 Sessions, at 11:49:14.212 UTC on 23 Dec 2026.
// Every box, notification and page opened is logged in order.
function fakedReport () {
  const log: string[] = []
  const boxes: BlindSpotFailureBox[] = []
  const answers: ((response: number) => void)[] = []
  const world = {
    log,
    boxes,
    blindSpotLog: '2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42\n',
    // Answers the oldest box still open with the button at `response`.
    answer: async (response: number) => {
      answers.shift()!(response)
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
    report: createBlindSpotFailureReport({
      ask: (box) => {
        log.push(`asked ${box.message}`)
        boxes.push(box)
        return new Promise((resolve) => answers.push(resolve))
      },
      openExternal: async (url) => {
        log.push(`opened ${url}`)
      },
      notify: (title) => log.push(`notified ${title}`),
      running: { build: { version: '1.4.0', commit }, os: '27.2' },
      blindSpotBuild: () => ({ version: '1.4.0', commit }),
      sessions: () => 2,
      readLog: (): string => world.blindSpotLog,
      logPath: '/Users/me/Library/Application Support/Blind/blind-spot.log',
      homeDirectory: '/Users/me',
      now: () => new Date('2026-12-23T11:49:14.212Z'),
    }),
  }
  return world
}

// The issue a page opened was filled in with.
function issueOpened (entry: string) {
  const url = new URL(entry.replace(/^opened /, ''))
  return { title: url.searchParams.get('title'), body: url.searchParams.get('body')! }
}

describe('Blind Spot ending without being asked', () => {
  it('shows a box saying so, whose Report… opens the issue filled in', async () => {
    const world = fakedReport()

    world.report.ended(3)

    expect(world.boxes).toEqual([
      {
        type: 'warning',
        message: 'Blind Spot ended unexpectedly',
        detail: 'Your Shells were restarted; what they printed is kept.',
        buttons: ['Report…', 'Not now'],
        defaultId: 0,
        cancelId: 1,
      },
    ])
    await world.answer(0)
    expect(world.log).toHaveLength(2)
    const { title, body } = issueOpened(world.log[1])
    expect(title).toBe('Blind Spot ended unexpectedly on 1.4.0')
    expect(body).toContain('Blind Spot ended unexpectedly at 2026-12-23T11:49:14.212+00:00.')
    expect(body).toContain('- Sessions: 2\n- Shells: 3\n')
    expect(body).toContain('```\n2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42\n```')
  })

  it('opens nothing on Not now', async () => {
    const world = fakedReport()

    world.report.ended(3)
    await world.answer(1)

    expect(world.log).toEqual(['asked Blind Spot ended unexpectedly'])
  })

  it('shows no box a second time in the same launch, only the notification that the Shells ended', async () => {
    const world = fakedReport()
    world.report.ended(3)
    await world.answer(1)

    world.report.ended(3)

    expect(world.log).toEqual(['asked Blind Spot ended unexpectedly', 'notified The Shells ended unexpectedly'])
  })

  it('shows no second box while the first is still open', () => {
    const world = fakedReport()

    world.report.ended(3)
    world.report.ended(3)

    expect(world.log).toEqual(['asked Blind Spot ended unexpectedly', 'notified The Shells ended unexpectedly'])
  })

  // The Blind Spot started in its place writes its own start line, which would otherwise cut away the failed one's log.
  it('reports the log as it was at the failure, whenever Report… is chosen', async () => {
    const world = fakedReport()
    world.report.ended(3)
    world.blindSpotLog += '2026-12-23T11:49:15.000+00:00 Blind Spot started: pid=43\n'

    await world.answer(0)

    expect(issueOpened(world.log[1]).body).toContain('```\n2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42\n```')
  })
})

// Blind Spot's recovery goes on beside the box, and the app goes once Blind Spot not being reached is answered, so the
// report throws nothing at either, now or later. Vitest fails a run that leaves a rejection unhandled.
describe("the report's own failures", () => {
  const failed = () => {
    throw new Error('failed')
  }

  // A report whose box is answered Report… at once, and which reads the Sessions and opens the page as given.
  function reportWith ({ sessions = () => 2, openExternal = async () => {} }: {
    sessions?: () => number;
    openExternal?: (url: string) => Promise<void>;
  }) {
    return createBlindSpotFailureReport({
      ask: async () => 0,
      openExternal,
      notify: () => {},
      running: { build: { version: '1.4.0', commit }, os: '27.2' },
      blindSpotBuild: () => undefined,
      sessions,
      readLog: () => '',
      logPath: '/Users/me/Library/Application Support/Blind/blind-spot.log',
      homeDirectory: '/Users/me',
      now: () => new Date('2026-12-23T11:49:14.212Z'),
    })
  }

  it("throws nothing at Blind Spot's recovery when the report can't be made", () => {
    expect(() => reportWith({ sessions: failed }).ended(3)).not.toThrow()
  })

  it('leaves nothing rejected when the page fails to open', async () => {
    reportWith({ openExternal: async () => failed() }).ended(3)

    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  it("settles, so the app can go, when Blind Spot wasn't reached and the report can't be made or opened", async () => {
    await expect(reportWith({ sessions: failed }).notReached('unreached')).resolves.toBeUndefined()
    await expect(reportWith({ openExternal: async () => failed() }).notReached('unreached')).resolves.toBeUndefined()
  })
})

describe('Blind Spot not reached when the app starts', () => {
  const error = "Blind Spot couldn't be reached at /Users/me/Library/Application Support/Blind/blind-spot.sock"

  it("shows a box saying Blind couldn't start its Shells, with the error and the log's path, whose Report… opens the issue filled in", async () => {
    const world = fakedReport()

    const answered = world.report.notReached(error)

    expect(world.boxes).toEqual([
      {
        type: 'error',
        message: "Blind couldn't start its Shells",
        detail: `${error}. Its log is /Users/me/Library/Application Support/Blind/blind-spot.log.`,
        buttons: ['Report…', 'Not now'],
        defaultId: 0,
        cancelId: 1,
      },
    ])
    await world.answer(0)
    await answered
    const { title, body } = issueOpened(world.log[1])
    expect(title).toBe("Blind couldn't reach Blind Spot on 1.4.0")
    expect(body).toContain("Blind couldn't reach Blind Spot at 2026-12-23T11:49:14.212+00:00.")
    expect(body).toContain('- Sessions: 2\n- Shells: 0\n')
  })

  it('settles once Not now is chosen, opening nothing, so the app can go', async () => {
    const world = fakedReport()
    let settled = false

    world.report.notReached(error).then(() => {
      settled = true
    })
    await world.answer(1)

    expect(settled).toBe(true)
    expect(world.log).toEqual(["asked Blind couldn't start its Shells"])
  })

  it("is the launch's one box", async () => {
    const world = fakedReport()
    world.report.notReached(error)
    await world.answer(1)

    world.report.ended(3)

    expect(world.log).toEqual(["asked Blind couldn't start its Shells", 'notified The Shells ended unexpectedly'])
  })
})
