import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type BlindSpotFailureDetails, blindSpotIssueUrl } from './blind-spot-failure'

const commit = '45e9d74c0ffee0ddba11fa1afe1e55c0de5eed5a'
const otherCommit = '0123456789abcdef0123456789abcdef01234567'

beforeEach(() => {
  vi.stubEnv('TZ', 'UTC')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

// Blind Spot ended unexpectedly at 11:49:14.212 UTC on 23 Dec 2026, on the same Build as the app, with an empty log.
function details (changes: Partial<BlindSpotFailureDetails> = {}): BlindSpotFailureDetails {
  return {
    running: { build: { version: '1.4.0', commit }, os: '27.2' },
    failure: 'ended',
    at: new Date('2026-12-23T11:49:14.212Z'),
    blindSpotBuild: { version: '1.4.0', commit },
    sessions: 3,
    shells: 5,
    log: '',
    homeDirectory: '/Users/me',
    ...changes,
  }
}

function issueOf (changes: Partial<BlindSpotFailureDetails> = {}) {
  const url = new URL(blindSpotIssueUrl(details(changes)))
  return { page: `${url.origin}${url.pathname}`, title: url.searchParams.get('title'), body: url.searchParams.get('body')! }
}

describe('the issue reporting a Blind Spot failure', () => {
  it("opens a new issue on blind's repository saying Blind Spot ended, when, on which Builds and macOS, with how many Sessions and Shells", () => {
    const { page, title, body } = issueOf({ log: '2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42\n' })

    expect(page).toBe('https://github.com/diogoleitao/blind/issues/new')
    expect(title).toBe('Blind Spot ended unexpectedly on 1.4.0')
    expect(body).toBe(
      [
        'Blind Spot ended unexpectedly at 2026-12-23T11:49:14.212+00:00.',
        '',
        '- Blind: 1.4.0',
        `- Commit: ${commit}`,
        '- Blind Spot: 1.4.0',
        `- Blind Spot commit: ${commit}`,
        '- macOS: 27.2',
        '- Sessions: 3',
        '- Shells: 5',
        '',
        "Blind Spot's log since it last started:",
        '',
        '```',
        '2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42',
        '```',
        '',
      ].join('\n')
    )
  })

  it('marks the commit of each dev Build', () => {
    const { body } = issueOf({
      running: { build: { version: '1.4.0', commit, dev: true }, os: '27.2' },
      blindSpotBuild: { version: '1.3.9', commit: otherCommit, dev: true },
    })

    expect(body).toContain(
      `- Blind: 1.4.0\n- Commit: ${commit} (dev)\n- Blind Spot: 1.3.9\n- Blind Spot commit: ${otherCommit} (dev)\n`
    )
  })

  it("says Blind Spot's Build is unknown when no Blind Spot reported one", () => {
    const { body } = issueOf({ blindSpotBuild: undefined })

    expect(body).toContain(`- Commit: ${commit}\n- Blind Spot: unknown\n- macOS: 27.2\n`)
  })

  it("says when Blind couldn't reach Blind Spot", () => {
    const { title, body } = issueOf({ failure: 'notReached', blindSpotBuild: undefined, sessions: 0, shells: 0 })

    expect(title).toBe("Blind couldn't reach Blind Spot on 1.4.0")
    expect(body).toMatch(/^Blind couldn't reach Blind Spot at 2026-12-23T11:49:14\.212\+00:00\.\n/)
    expect(body).toContain('- Sessions: 0\n- Shells: 0\n')
  })

  it('holds the log from the last line saying Blind Spot started', () => {
    const log = [
      '2026-12-23T09:00:00.000+00:00 Blind Spot started: pid=41 build=1.4.0 45e9d74 protocol=7',
      '2026-12-23T10:00:00.000+00:00 Blind Spot ended: idle',
      '2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42 build=1.4.0 45e9d74 protocol=7',
      '2026-12-23T11:49:14.100+00:00 Unhandled pty write error Error: EIO',
      '',
    ].join('\n')

    const { body } = issueOf({ log })

    expect(body).toContain(
      [
        "Blind Spot's log since it last started:",
        '',
        '```',
        '2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42 build=1.4.0 45e9d74 protocol=7',
        '2026-12-23T11:49:14.100+00:00 Unhandled pty write error Error: EIO',
        '```',
        '',
      ].join('\n')
    )
  })

  it('holds the whole log when no line says Blind Spot started, e.g. one from before the log had such lines', () => {
    const { body } = issueOf({ log: 'Unhandled pty write error Error: EIO\nError: EIO\n' })

    expect(body).toContain(
      ["Blind Spot's log:", '', '```', 'Unhandled pty write error Error: EIO', 'Error: EIO', '```', ''].join('\n')
    )
  })

  // The issue is public, so it shows neither the user's name nor how their folders are laid out.
  it('writes the home folder as ~ in the log', () => {
    const log =
      "Error: ENOENT: no such file or directory, open '/Users/me/Library/Application Support/Blind/blind-spot-kept.json'\n"

    const { body } = issueOf({ log })

    expect(body).toContain(
      "```\nError: ENOENT: no such file or directory, open '~/Library/Application Support/Blind/blind-spot-kept.json'\n```"
    )
    expect(body).not.toContain('/Users/me')
  })

  it('leaves out the oldest log lines when the URL would be longer than 8000 characters, saying how many', () => {
    const lines = [
      '2026-12-23T11:00:00.000+00:00 Blind Spot started: pid=42 build=1.4.0 45e9d74 protocol=7',
      ...Array.from({ length: 300 }, (_, line) => `2026-12-23T11:49:14.100+00:00 Unhandled pty write error ${line}`),
    ]

    const url = blindSpotIssueUrl(details({ log: `${lines.join('\n')}\n` }))
    const body = new URL(url).searchParams.get('body')!
    const leftOut = Number(body.match(/Blind Spot's log since it last started, leaving out its oldest (\d+) lines:/)![1])
    const logged = body.slice(body.indexOf('```\n') + 4, body.lastIndexOf('\n```')).split('\n')

    expect(url.length).toBeLessThanOrEqual(8000)
    expect(url.length).toBeGreaterThan(7800)
    expect(logged).toEqual(lines.slice(leftOut))
    expect(logged.at(-1)).toBe('2026-12-23T11:49:14.100+00:00 Unhandled pty write error 299')
  })

  it('keeps every log line while the URL is 8000 characters or shorter', () => {
    const lines = Array.from({ length: 3 }, (_, line) => `2026-12-23T11:49:14.100+00:00 Unhandled pty write error ${line}`)

    const { body } = issueOf({ log: lines.join('\n') })

    expect(body).toContain(`Blind Spot's log:\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`)
  })
})
